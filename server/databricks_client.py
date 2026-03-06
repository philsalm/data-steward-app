"""Databricks SDK client for catalog scanning and SQL execution."""
import os
import time
from typing import Optional
from databricks.sdk import WorkspaceClient
from server.config import get_workspace_client, get_workspace_host, IS_DATABRICKS_APP


def _get_client(user_token: Optional[str] = None) -> WorkspaceClient:
    """Get a WorkspaceClient, optionally using a user's forwarded token."""
    if user_token and IS_DATABRICKS_APP:
        host = get_workspace_host()
        # Explicitly set auth_type to pat to prevent conflict with SP OAuth env vars
        return WorkspaceClient(
            host=host,
            token=user_token,
            client_id=None,
            client_secret=None,
            auth_type="pat",
        )
    return get_workspace_client()


def get_sql_warehouse_id() -> str:
    """Get SQL warehouse ID from environment."""
    wh_id = os.environ.get("DATABRICKS_WAREHOUSE_ID", "")
    if not wh_id:
        w = get_workspace_client()
        warehouses = list(w.warehouses.list())
        if warehouses:
            wh_id = warehouses[0].id
    return wh_id


def execute_sql(sql: str, warehouse_id: Optional[str] = None, user_token: Optional[str] = None) -> list[dict]:
    """Execute SQL via Databricks Statement Execution API and return results."""
    w = _get_client(user_token)
    wh_id = warehouse_id or get_sql_warehouse_id()
    if not wh_id:
        raise RuntimeError("No SQL warehouse ID configured")

    from databricks.sdk.service.sql import StatementState

    response = w.statement_execution.execute_statement(
        warehouse_id=wh_id,
        statement=sql,
        wait_timeout="50s",
    )

    # Wait for completion
    while response.status and response.status.state in (
        StatementState.PENDING,
        StatementState.RUNNING,
    ):
        time.sleep(1)
        response = w.statement_execution.get_statement(response.id)

    if response.status and response.status.state == StatementState.FAILED:
        error_msg = response.status.error.message if response.status.error else "Unknown error"
        raise RuntimeError(f"SQL execution failed: {error_msg}")

    if not response.manifest or not response.result:
        return []

    columns = [col.name for col in response.manifest.schema.columns]
    rows = []
    if response.result.data_array:
        for row_data in response.result.data_array:
            rows.append(dict(zip(columns, row_data)))
    return rows


def scan_catalogs_with_tag_sql(tag_name: str = "nucleus", user_token: Optional[str] = None) -> list[str]:
    """Scan using SQL for schemas tagged with the given tag."""
    escaped_tag = tag_name.replace("'", "''")
    rows = execute_sql(f"""
        SELECT DISTINCT catalog_name
        FROM system.information_schema.schema_tags
        WHERE tag_name = '{escaped_tag}'
    """, user_token=user_token)
    return sorted(set(r["catalog_name"] for r in rows))


def get_data_dict_tables(catalog_name: str, user_token: Optional[str] = None) -> list[dict]:
    """Get tables from data_dict for a catalog."""
    sql = f"""
        SELECT name, type, parent, schema_name, description
        FROM `{catalog_name}`.`default`.`data_dict`
        WHERE type = 'table'
        ORDER BY schema_name, name
    """
    return execute_sql(sql, user_token=user_token)


def get_data_dict_columns(catalog_name: str, table_name: str, user_token: Optional[str] = None) -> list[dict]:
    """Get columns from data_dict for a specific table."""
    sql = f"""
        SELECT name, type, parent, schema_name, description
        FROM `{catalog_name}`.`default`.`data_dict`
        WHERE type = 'column' AND parent = '{table_name}'
        ORDER BY name
    """
    return execute_sql(sql, user_token=user_token)


def list_serving_endpoints() -> list[dict]:
    """List available model serving endpoints."""
    w = get_workspace_client()
    endpoints = list(w.serving_endpoints.list())
    return [
        {"name": ep.name, "state": ep.state.ready if ep.state else "UNKNOWN"}
        for ep in endpoints
        if ep.name  # filter out any unnamed
    ]


def update_data_dict_description(
    catalog_name: str,
    item_name: str,
    item_type: str,
    parent: str,
    new_description: str,
    user_token: Optional[str] = None,
    schema_name: Optional[str] = None,
) -> bool:
    """Update a description in data_dict and apply it to the UC object."""
    escaped_desc = new_description.replace("'", "''")
    sql = f"""
        UPDATE `{catalog_name}`.`default`.`data_dict`
        SET description = '{escaped_desc}'
        WHERE name = '{item_name}' AND type = '{item_type}' AND parent = '{parent}'
    """
    try:
        execute_sql(sql, user_token=user_token)
    except Exception as e:
        print(f"Failed to update data_dict: {e}")
        return False

    # Also apply to the actual Unity Catalog object
    schema = schema_name or parent  # for tables, parent is the schema; for columns, schema_name is needed
    try:
        if item_type == "table":
            execute_sql(
                f"COMMENT ON TABLE `{catalog_name}`.`{parent}`.`{item_name}` IS '{escaped_desc}'",
                user_token=user_token,
            )
        elif item_type == "column":
            if schema_name:
                execute_sql(
                    f"ALTER TABLE `{catalog_name}`.`{schema_name}`.`{parent}` "
                    f"ALTER COLUMN `{item_name}` COMMENT '{escaped_desc}'",
                    user_token=user_token,
                )
    except Exception as e:
        print(f"Warning: data_dict updated but failed to apply COMMENT to UC object: {e}")
        # Still return True — data_dict was updated successfully

    return True
