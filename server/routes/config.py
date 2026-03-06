"""Configuration routes for prompts and model settings."""
import asyncio
from fastapi import APIRouter, Request, HTTPException
from pydantic import BaseModel
from server.db import db
from server.routes.auth import get_user_email, is_admin
from server.databricks_client import list_serving_endpoints

router = APIRouter(prefix="/api/config", tags=["config"])


@router.get("")
async def get_config(request: Request):
    """Get all config values (admin only)."""
    email = get_user_email(request)
    if not await is_admin(email):
        raise HTTPException(status_code=403, detail="Only admins can view config")
    rows = await db.fetch("SELECT key, value FROM app_config ORDER BY key")
    return {r["key"]: r["value"] for r in rows}


class ConfigUpdate(BaseModel):
    key: str
    value: str


@router.put("")
async def update_config(request: Request, body: ConfigUpdate):
    """Update a config value (admin only)."""
    email = get_user_email(request)
    if not await is_admin(email):
        raise HTTPException(status_code=403, detail="Only admins can update config")
    await db.execute(
        """INSERT INTO app_config (key, value, updated_at) VALUES ($1, $2, NOW())
           ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = NOW()""",
        body.key, body.value,
    )
    return {"success": True}


@router.get("/serving-endpoints")
async def get_serving_endpoints(request: Request):
    """List available model serving endpoints (admin only)."""
    email = get_user_email(request)
    if not await is_admin(email):
        raise HTTPException(status_code=403, detail="Only admins can view endpoints")
    loop = asyncio.get_event_loop()
    endpoints = await loop.run_in_executor(None, list_serving_endpoints)
    return endpoints
