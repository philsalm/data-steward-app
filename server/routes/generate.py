"""Description generation routes — mirrors notebook logic."""
import asyncio
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor, as_completed
from fastapi import APIRouter, Request, HTTPException
from pydantic import BaseModel
from server.db import db
from server.routes.auth import get_user_email, is_admin
from server.databricks_client import execute_sql

router = APIRouter(prefix="/api/generate", tags=["generate"])

# In-memory job tracker
_jobs: dict[str, dict] = {}


async def _get_config(key: str) -> str:
    row = await db.fetchval("SELECT value FROM app_config WHERE key = $1", key)
    return row or ""


class GenerateRequest(BaseModel):
    catalogs: list[str]


class ApplyRequest(BaseModel):
    catalog: str


@router.post("/start")
async def start_generation(request: Request, body: GenerateRequest):
    """Start description generation as a background job."""
    email = get_user_email(request)
    if not await is_admin(email):
        raise HTTPException(status_code=403, detail="Only admins can generate descriptions")

    model = await _get_config("model_endpoint")
    column_prompt_template = await _get_config("column_prompt")
    table_prompt_template = await _get_config("table_prompt")
    tag = await _get_config("schema_tag") or "nucleus"

    if not model:
        raise HTTPException(status_code=400, detail="Model endpoint not configured")

    job_id = str(uuid.uuid4())
    _jobs[job_id] = {
        "status": "running",
        "job_type": "generate",
        "catalogs": list(body.catalogs),
        "current_catalog": None,
        "current_step": "Starting...",
        "results": {},
    }

    thread = threading.Thread(
        target=_run_generation_job,
        args=(job_id, list(body.catalogs), model, column_prompt_template, table_prompt_template, tag),
        daemon=True,
    )
    thread.start()

    return {"job_id": job_id}


@router.get("/status/{job_id}")
async def get_job_status(request: Request, job_id: str):
    """Poll for job status (generation or apply)."""
    job = _jobs.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return job


@router.get("/schemas/{catalog_name}")
async def get_tagged_schemas(request: Request, catalog_name: str):
    """Return schemas in a catalog that match the configured tag."""
    email = get_user_email(request)
    if not await is_admin(email):
        raise HTTPException(status_code=403, detail="Only admins can view schemas")

    tag = await _get_config("schema_tag") or "nucleus"
    escaped_tag = tag.replace("'", "''")

    loop = asyncio.get_event_loop()
    try:
        rows = await loop.run_in_executor(None, execute_sql, f"""
            SELECT DISTINCT schema_name
            FROM {catalog_name}.information_schema.schema_tags
            WHERE tag_name = '{escaped_tag}'
            ORDER BY schema_name
        """)
    except Exception:
        rows = await loop.run_in_executor(None, execute_sql, f"""
            SELECT DISTINCT schema_name
            FROM system.information_schema.schema_tags
            WHERE catalog_name = '{catalog_name}' AND tag_name = '{escaped_tag}'
            ORDER BY schema_name
        """)

    return {
        "catalog": catalog_name,
        "tag": tag,
        "schemas": [r["schema_name"] for r in rows],
    }


@router.get("/preview/{catalog_name}")
async def preview_descriptions(request: Request, catalog_name: str):
    """Return generated descriptions from data_dict grouped by schema."""
    email = get_user_email(request)
    if not await is_admin(email):
        raise HTTPException(status_code=403, detail="Only admins can view preview")

    loop = asyncio.get_event_loop()
    rows = await loop.run_in_executor(None, execute_sql, f"""
        SELECT name, type, parent, schema_name, description
        FROM `{catalog_name}`.`default`.`data_dict`
        WHERE description IS NOT NULL AND description != ''
        ORDER BY schema_name, type DESC, parent, name
    """)

    # Group by schema -> tables with their columns
    schemas: dict[str, dict] = {}
    for r in rows:
        s = r["schema_name"] or "default"
        if s not in schemas:
            schemas[s] = {"tables": {}}
        if r["type"] == "table":
            if r["name"] not in schemas[s]["tables"]:
                schemas[s]["tables"][r["name"]] = {"description": r["description"], "columns": []}
            else:
                schemas[s]["tables"][r["name"]]["description"] = r["description"]
        elif r["type"] == "column":
            tbl = r["parent"]
            if tbl not in schemas[s]["tables"]:
                schemas[s]["tables"][tbl] = {"description": "", "columns": []}
            schemas[s]["tables"][tbl]["columns"].append({
                "name": r["name"],
                "description": r["description"],
            })

    return {"catalog": catalog_name, "schemas": schemas}


@router.post("/apply")
async def apply_descriptions(request: Request, body: ApplyRequest):
    """Apply data_dict descriptions to UC objects as a background job."""
    email = get_user_email(request)
    if not await is_admin(email):
        raise HTTPException(status_code=403, detail="Only admins can apply descriptions")

    job_id = str(uuid.uuid4())
    _jobs[job_id] = {
        "status": "running",
        "job_type": "apply",
        "current_step": "Starting...",
        "results": {},
    }

    thread = threading.Thread(
        target=_run_apply_job,
        args=(job_id, body.catalog),
        daemon=True,
    )
    thread.start()

    return {"job_id": job_id}


# --- Background job runners ---

def _run_generation_job(
    job_id: str,
    catalogs: list[str],
    model: str,
    column_prompt_template: str,
    table_prompt_template: str,
    tag: str,
):
    job = _jobs[job_id]
    for catalog in catalogs:
        job["current_catalog"] = catalog
        job["current_step"] = f"Processing {catalog}..."
        try:
            result = _generate_for_catalog(
                catalog, model, column_prompt_template, table_prompt_template, tag,
                progress_callback=lambda step: _update_step(job_id, step),
            )
            job["results"][catalog] = result
        except Exception as e:
            job["results"][catalog] = {"status": "error", "error": str(e)}

    job["status"] = "complete"
    job["current_catalog"] = None
    job["current_step"] = "Done"


def _run_apply_job(job_id: str, catalog: str):
    job = _jobs[job_id]
    try:
        job["current_step"] = "Reading descriptions from data_dict..."

        # Group statements by table to avoid concurrent metadata conflicts
        # Key: (schema_name, table_name) -> list of SQL statements
        table_stmts: dict[tuple[str, str], list[str]] = {}

        described_tables = execute_sql(f"""
            SELECT name, schema_name, description
            FROM `{catalog}`.`default`.`data_dict`
            WHERE type = 'table' AND description IS NOT NULL AND description != ''
        """)
        for t in described_tables:
            key = (t["schema_name"], t["name"])
            escaped_desc = t["description"].replace("'", "''")
            if key not in table_stmts:
                table_stmts[key] = []
            table_stmts[key].insert(0,  # table comment first
                f"COMMENT ON TABLE `{catalog}`.`{t['schema_name']}`.`{t['name']}` IS '{escaped_desc}'"
            )

        described_cols = execute_sql(f"""
            SELECT name, parent, schema_name, description
            FROM `{catalog}`.`default`.`data_dict`
            WHERE type = 'column' AND description IS NOT NULL AND description != ''
        """)
        for c in described_cols:
            key = (c["schema_name"], c["parent"])
            escaped_desc = c["description"].replace("'", "''")
            if key not in table_stmts:
                table_stmts[key] = []
            table_stmts[key].append(
                f"ALTER TABLE `{catalog}`.`{c['schema_name']}`.`{c['parent']}` "
                f"ALTER COLUMN `{c['name']}` COMMENT '{escaped_desc}'"
            )

        total = sum(len(stmts) for stmts in table_stmts.values())
        errors = []
        succeeded = 0
        failed = 0
        done = 0
        job["current_step"] = f"Applying 0/{total} comments..."

        def _apply_table_stmts(stmts: list[str]) -> tuple[int, int, list[str]]:
            """Run all statements for one table sequentially."""
            ok, fail, errs = 0, 0, []
            for sql in stmts:
                try:
                    execute_sql(sql)
                    ok += 1
                except Exception as e:
                    fail += 1
                    errs.append(f"{sql[:80]}... -> {e}")
            return ok, fail, errs

        # Parallelize across tables (not within a table)
        with ThreadPoolExecutor(max_workers=10) as pool:
            futures = {
                pool.submit(_apply_table_stmts, stmts): key
                for key, stmts in table_stmts.items()
            }
            for f in as_completed(futures):
                ok, fail, errs = f.result()
                succeeded += ok
                failed += fail
                errors.extend(errs)
                done += ok + fail
                job["current_step"] = f"Applying {done}/{total} comments..."

        job["results"] = {
            "catalog": catalog,
            "total": total,
            "succeeded": succeeded,
            "failed": failed,
            "sample_errors": errors[:5],
        }
        job["status"] = "complete"
        job["current_step"] = "Done"

    except Exception as e:
        job["status"] = "complete"
        job["current_step"] = "Failed"
        job["results"] = {"error": str(e)}


def _update_step(job_id: str, step: str):
    job = _jobs.get(job_id)
    if job:
        job["current_step"] = step


# --- Generation pipeline ---

def _generate_for_catalog(
    catalog: str,
    model: str,
    column_prompt_template: str,
    table_prompt_template: str,
    tag: str,
    progress_callback=None,
) -> dict:
    """Run the generation pipeline for a single catalog (no COMMENT ON)."""
    steps_done = []
    escaped_tag = tag.replace("'", "''")

    def _progress(msg: str):
        if progress_callback:
            progress_callback(msg)

    _progress(f"Finding schemas tagged '{tag}'...")

    # Step 1: Find tagged schemas in this catalog
    try:
        rows = execute_sql(f"""
            SELECT DISTINCT schema_name
            FROM {catalog}.information_schema.schema_tags
            WHERE tag_name = '{escaped_tag}'
        """)
        schemas = [r["schema_name"] for r in rows]
    except Exception:
        rows = execute_sql(f"""
            SELECT DISTINCT schema_name
            FROM system.information_schema.schema_tags
            WHERE catalog_name = '{catalog}' AND tag_name = '{escaped_tag}'
        """)
        schemas = [r["schema_name"] for r in rows]

    if not schemas:
        return {"status": "skipped", "reason": f"No schemas tagged with '{tag}' found"}

    steps_done.append(f"Found schemas: {schemas}")

    _progress(f"Found {len(schemas)} schemas, creating data_dict...")

    # Step 2: Create data_dict table
    execute_sql(f"""
        CREATE TABLE IF NOT EXISTS `{catalog}`.`default`.`data_dict` (
            name STRING,
            type STRING,
            parent STRING,
            schema_name STRING,
            description STRING
        )
    """)
    steps_done.append("Created data_dict table")

    _progress("Cleaning up stale schemas from data_dict...")

    # Step 2b: Remove entries for schemas no longer tagged
    schema_list_sql = ", ".join(f"'{s}'" for s in schemas)
    execute_sql(f"""
        DELETE FROM `{catalog}`.`default`.`data_dict`
        WHERE schema_name NOT IN ({schema_list_sql})
    """)

    _progress("Populating data_dict with tables and columns...")

    # Step 3: Populate with tables and columns from tagged schemas
    for schema in schemas:
        execute_sql(f"""
            MERGE INTO `{catalog}`.`default`.`data_dict` AS target
            USING (
                SELECT table_name AS name, 'table' AS type, '{schema}' AS parent,
                       '{schema}' AS schema_name, CAST(NULL AS STRING) AS description
                FROM {catalog}.information_schema.tables
                WHERE table_schema = '{schema}' AND table_type = 'MANAGED' OR table_type = 'EXTERNAL'
            ) AS source
            ON target.name = source.name AND target.type = 'table' AND target.schema_name = source.schema_name
            WHEN NOT MATCHED THEN INSERT (name, type, parent, schema_name, description)
                VALUES (source.name, source.type, source.parent, source.schema_name, source.description)
        """)
        execute_sql(f"""
            MERGE INTO `{catalog}`.`default`.`data_dict` AS target
            USING (
                SELECT column_name AS name, 'column' AS type, table_name AS parent,
                       '{schema}' AS schema_name, CAST(NULL AS STRING) AS description
                FROM {catalog}.information_schema.columns
                WHERE table_schema = '{schema}'
            ) AS source
            ON target.name = source.name AND target.type = 'column'
               AND target.parent = source.parent AND target.schema_name = source.schema_name
            WHEN NOT MATCHED THEN INSERT (name, type, parent, schema_name, description)
                VALUES (source.name, source.type, source.parent, source.schema_name, source.description)
        """)

    steps_done.append(f"Populated data_dict from {len(schemas)} schemas")

    _progress("Generating table descriptions with AI...")

    # Step 4: Generate table descriptions
    # Include column names as context so the model understands the table's content
    escaped_model = model.replace("'", "''")
    tp = table_prompt_template.replace("'", "''")
    tp_sql = _build_prompt_concat(tp, {
        "name": "t.name",
        "schema_name": "t.schema_name",
        "columns": "col_list",
    })

    execute_sql(f"""
        MERGE INTO `{catalog}`.`default`.`data_dict` AS target
        USING (
            SELECT t.name, t.type, t.parent, t.schema_name,
                ai_query('{escaped_model}', {tp_sql}) AS description
            FROM `{catalog}`.`default`.`data_dict` t
            LEFT JOIN (
                SELECT parent, schema_name,
                    CONCAT_WS(', ', COLLECT_LIST(name)) AS col_list
                FROM `{catalog}`.`default`.`data_dict`
                WHERE type = 'column'
                GROUP BY parent, schema_name
            ) c ON c.parent = t.name AND c.schema_name = t.schema_name
            WHERE t.type = 'table' AND (t.description IS NULL OR t.description = '')
        ) AS source
        ON target.name = source.name AND target.type = source.type AND target.schema_name = source.schema_name
        WHEN MATCHED THEN UPDATE SET target.description = source.description
    """)
    steps_done.append("Generated table descriptions")

    _progress("Generating column descriptions with AI...")

    # Step 5: Generate column descriptions
    # Include table description and sibling columns for context
    cp = column_prompt_template.replace("'", "''")
    cp_sql = _build_prompt_concat(cp, {
        "name": "c.name",
        "parent": "c.parent",
        "table_description": "COALESCE(t.description, '')",
        "sibling_columns": "COALESCE(s.col_list, '')",
    })

    execute_sql(f"""
        MERGE INTO `{catalog}`.`default`.`data_dict` AS target
        USING (
            SELECT c.name, c.type, c.parent, c.schema_name,
                ai_query('{escaped_model}', {cp_sql}) AS description
            FROM `{catalog}`.`default`.`data_dict` c
            LEFT JOIN `{catalog}`.`default`.`data_dict` t
                ON t.name = c.parent AND t.schema_name = c.schema_name AND t.type = 'table'
            LEFT JOIN (
                SELECT parent, schema_name,
                    CONCAT_WS(', ', COLLECT_LIST(name)) AS col_list
                FROM `{catalog}`.`default`.`data_dict`
                WHERE type = 'column'
                GROUP BY parent, schema_name
            ) s ON s.parent = c.parent AND s.schema_name = c.schema_name
            WHERE c.type = 'column' AND (c.description IS NULL OR c.description = '')
        ) AS source
        ON target.name = source.name AND target.type = source.type
           AND target.parent = source.parent AND target.schema_name = source.schema_name
        WHEN MATCHED THEN UPDATE SET target.description = source.description
    """)
    steps_done.append("Generated column descriptions")

    # Count results
    rows = execute_sql(f"""
        SELECT type, COUNT(*) as cnt
        FROM `{catalog}`.`default`.`data_dict`
        WHERE description IS NOT NULL AND description != ''
        GROUP BY type
    """)
    counts = {r["type"]: int(r["cnt"]) for r in rows}

    return {
        "status": "success",
        "steps": steps_done,
        "tables_described": counts.get("table", 0),
        "columns_described": counts.get("column", 0),
    }


def _build_prompt_concat(template: str, placeholders: dict[str, str]) -> str:
    """Convert a prompt template with {placeholder} into a SQL CONCAT expression."""
    import re
    parts = []
    last_end = 0
    for match in re.finditer(r'\{(\w+)\}', template):
        key = match.group(1)
        if key in placeholders:
            literal = template[last_end:match.start()]
            if literal:
                parts.append(f"'{literal}'")
            parts.append(placeholders[key])
            last_end = match.end()
    remaining = template[last_end:]
    if remaining:
        parts.append(f"'{remaining}'")
    if not parts:
        return f"'{template}'"
    return f"CONCAT({', '.join(parts)})"
