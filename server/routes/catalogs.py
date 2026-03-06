"""Catalog management routes."""
import asyncio
from fastapi import APIRouter, Request, HTTPException
from pydantic import BaseModel
from server.db import db
from server.routes.auth import get_user_email, is_admin, is_steward
from server.databricks_client import (
    scan_catalogs_with_tag_sql,
    get_data_dict_tables,
    get_data_dict_columns,
    execute_sql,
)

router = APIRouter(prefix="/api/catalogs", tags=["catalogs"])


def get_user_token(request: Request) -> str:
    """Extract user's forwarded access token."""
    return (
        request.headers.get("X-Forwarded-Access-Token", "")
        or request.headers.get("x-forwarded-access-token", "")
    )


@router.get("")
async def list_catalogs(request: Request, view_as: str = ""):
    """List catalogs. Admins see all; stewards see only assigned. view_as=steward forces steward view."""
    email = get_user_email(request)

    if await is_admin(email) and view_as != "steward":
        rows = await db.fetch("SELECT catalog_name, discovered_at FROM catalogs ORDER BY catalog_name")
        return [{"catalog_name": r["catalog_name"], "discovered_at": str(r["discovered_at"])} for r in rows]

    if await is_steward(email) or (await is_admin(email) and view_as == "steward"):
        rows = await db.fetch(
            """SELECT c.catalog_name, c.discovered_at
               FROM catalogs c
               JOIN catalog_assignments ca ON c.catalog_name = ca.catalog_name
               WHERE ca.steward_email = $1
               ORDER BY c.catalog_name""",
            email,
        )
        return [{"catalog_name": r["catalog_name"], "discovered_at": str(r["discovered_at"])} for r in rows]

    raise HTTPException(status_code=403, detail="Not authorized")


@router.post("/scan")
async def scan_catalogs(request: Request):
    """Scan workspace for catalogs with nucleus-tagged schemas (admin only)."""
    email = get_user_email(request)
    if not await is_admin(email):
        raise HTTPException(status_code=403, detail="Only admins can scan catalogs")

    # Read configured tag
    tag = await db.fetchval("SELECT value FROM app_config WHERE key = 'schema_tag'") or "nucleus"

    loop = asyncio.get_event_loop()
    # Use SP credentials for catalog scan (user token lacks unity-catalog scope)
    catalog_names = await loop.run_in_executor(
        None, scan_catalogs_with_tag_sql, tag, None
    )

    for name in catalog_names:
        await db.execute(
            "INSERT INTO catalogs (catalog_name) VALUES ($1) ON CONFLICT DO NOTHING",
            name,
        )

    rows = await db.fetch("SELECT catalog_name, discovered_at FROM catalogs ORDER BY catalog_name")
    return {
        "scanned": len(catalog_names),
        "tag": tag,
        "new_catalogs": catalog_names,
        "all_catalogs": [
            {"catalog_name": r["catalog_name"], "discovered_at": str(r["discovered_at"])}
            for r in rows
        ],
    }


class AddCatalogRequest(BaseModel):
    catalog_name: str


@router.post("")
async def add_catalog_manual(request: Request, body: AddCatalogRequest):
    """Manually add a catalog (admin only)."""
    email = get_user_email(request)
    if not await is_admin(email):
        raise HTTPException(status_code=403, detail="Only admins can add catalogs")

    # Verify catalog exists in Unity Catalog
    loop = asyncio.get_event_loop()
    try:
        rows = await loop.run_in_executor(
            None, execute_sql,
            f"SELECT catalog_name FROM system.information_schema.catalogs WHERE catalog_name = '{body.catalog_name.replace(chr(39), chr(39)+chr(39))}'",
            None, None,
        )
        if not rows:
            raise HTTPException(status_code=404, detail=f"Catalog '{body.catalog_name}' not found in Unity Catalog")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Could not verify catalog: {e}")

    await db.execute(
        "INSERT INTO catalogs (catalog_name) VALUES ($1) ON CONFLICT DO NOTHING",
        body.catalog_name,
    )
    return {"success": True, "catalog_name": body.catalog_name}


@router.delete("/{catalog_name}")
async def remove_catalog(request: Request, catalog_name: str):
    """Remove a catalog (admin only)."""
    email = get_user_email(request)
    if not await is_admin(email):
        raise HTTPException(status_code=403, detail="Only admins can remove catalogs")
    await db.execute("DELETE FROM catalog_assignments WHERE catalog_name = $1", catalog_name)
    await db.execute("DELETE FROM catalogs WHERE catalog_name = $1", catalog_name)
    return {"success": True}


@router.get("/{catalog_name}/tables")
async def get_tables(request: Request, catalog_name: str):
    """Get tables from data_dict for a catalog."""
    email = get_user_email(request)
    if not await is_admin(email) and not await is_steward(email):
        raise HTTPException(status_code=403, detail="Not authorized")

    if await is_steward(email) and not await is_admin(email):
        row = await db.fetchrow(
            "SELECT 1 FROM catalog_assignments WHERE steward_email = $1 AND catalog_name = $2",
            email, catalog_name,
        )
        if not row:
            raise HTTPException(status_code=403, detail="Not assigned to this catalog")

    loop = asyncio.get_event_loop()
    # Use SP credentials for Unity Catalog reads
    tables = await loop.run_in_executor(None, get_data_dict_tables, catalog_name, None)
    return tables


@router.get("/{catalog_name}/tables/{table_name}/columns")
async def get_columns(request: Request, catalog_name: str, table_name: str):
    """Get columns from data_dict for a table."""
    email = get_user_email(request)
    if not await is_admin(email) and not await is_steward(email):
        raise HTTPException(status_code=403, detail="Not authorized")

    if await is_steward(email) and not await is_admin(email):
        row = await db.fetchrow(
            "SELECT 1 FROM catalog_assignments WHERE steward_email = $1 AND catalog_name = $2",
            email, catalog_name,
        )
        if not row:
            raise HTTPException(status_code=403, detail="Not assigned to this catalog")

    loop = asyncio.get_event_loop()
    # Use SP credentials for Unity Catalog reads
    columns = await loop.run_in_executor(
        None, get_data_dict_columns, catalog_name, table_name, None
    )
    return columns
