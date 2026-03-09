"""Staged changes and review workflow routes."""
import asyncio
from fastapi import APIRouter, Request, HTTPException
from pydantic import BaseModel
from server.db import db
from server.routes.auth import get_user_email, is_admin, is_steward
from server.databricks_client import update_data_dict_description

router = APIRouter(prefix="/api/changes", tags=["changes"])


def get_user_token(request: Request) -> str:
    """Extract user's forwarded access token."""
    return (
        request.headers.get("X-Forwarded-Access-Token", "")
        or request.headers.get("x-forwarded-access-token", "")
    )


class StageChangeRequest(BaseModel):
    catalog_name: str
    schema_name: str
    item_name: str
    item_type: str
    parent: str
    current_description: str
    proposed_description: str


@router.post("")
async def stage_change(request: Request, body: StageChangeRequest):
    """Stage a description change (steward or admin)."""
    email = get_user_email(request)
    if not await is_admin(email) and not await is_steward(email):
        raise HTTPException(status_code=403, detail="Not authorized")

    existing = await db.fetchrow(
        """SELECT id FROM staged_changes
           WHERE catalog_name = $1 AND item_name = $2 AND item_type = $3
                 AND parent = $4 AND status = 'pending'""",
        body.catalog_name, body.item_name, body.item_type, body.parent,
    )
    if existing:
        await db.execute(
            """UPDATE staged_changes
               SET proposed_description = $1, steward_email = $2, created_at = NOW()
               WHERE id = $3""",
            body.proposed_description, email, existing["id"],
        )
        return {"success": True, "action": "updated", "id": existing["id"]}
    else:
        await db.execute(
            """INSERT INTO staged_changes
               (catalog_name, schema_name, item_name, item_type, parent,
                current_description, proposed_description, steward_email)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8)""",
            body.catalog_name, body.schema_name, body.item_name, body.item_type,
            body.parent, body.current_description, body.proposed_description, email,
        )
        return {"success": True, "action": "created"}


@router.get("")
async def list_changes(request: Request, status: str = "pending"):
    """List staged changes. Admin sees all; steward sees own."""
    email = get_user_email(request)

    if await is_admin(email):
        rows = await db.fetch(
            """SELECT id, catalog_name, schema_name, item_name, item_type, parent,
                      current_description, proposed_description, steward_email,
                      status, created_at, reviewed_at, reviewed_by
               FROM staged_changes
               WHERE status = $1
               ORDER BY created_at DESC""",
            status,
        )
    elif await is_steward(email):
        rows = await db.fetch(
            """SELECT id, catalog_name, schema_name, item_name, item_type, parent,
                      current_description, proposed_description, steward_email,
                      status, created_at, reviewed_at, reviewed_by
               FROM staged_changes
               WHERE steward_email = $1 AND status = $2
               ORDER BY created_at DESC""",
            email, status,
        )
    else:
        raise HTTPException(status_code=403, detail="Not authorized")

    return [
        {
            "id": r["id"],
            "catalog_name": r["catalog_name"],
            "schema_name": r["schema_name"],
            "item_name": r["item_name"],
            "item_type": r["item_type"],
            "parent": r["parent"],
            "current_description": r["current_description"],
            "proposed_description": r["proposed_description"],
            "steward_email": r["steward_email"],
            "status": r["status"],
            "created_at": str(r["created_at"]),
            "reviewed_at": str(r["reviewed_at"]) if r["reviewed_at"] else None,
            "reviewed_by": r["reviewed_by"],
        }
        for r in rows
    ]


@router.get("/pending-count")
async def pending_count(request: Request):
    """Get count of pending changes (admin only)."""
    email = get_user_email(request)
    if not await is_admin(email):
        return {"count": 0}
    count = await db.fetchval("SELECT COUNT(*) FROM staged_changes WHERE status = 'pending'")
    return {"count": count or 0}


class ReviewRequest(BaseModel):
    action: str


@router.post("/{change_id}/review")
async def review_change(request: Request, change_id: int, body: ReviewRequest):
    """Accept or reject a staged change (admin only)."""
    email = get_user_email(request)
    if not await is_admin(email):
        raise HTTPException(status_code=403, detail="Only admins can review changes")

    if body.action not in ("accept", "reject"):
        raise HTTPException(status_code=400, detail="Action must be 'accept' or 'reject'")

    change = await db.fetchrow(
        "SELECT * FROM staged_changes WHERE id = $1 AND status = 'pending'", change_id
    )
    if not change:
        raise HTTPException(status_code=404, detail="Pending change not found")

    if body.action == "accept":
        loop = asyncio.get_event_loop()
        # Use SP credentials for Unity Catalog writes
        success = await loop.run_in_executor(
            None,
            update_data_dict_description,
            change["catalog_name"],
            change["item_name"],
            change["item_type"],
            change["parent"],
            change["proposed_description"],
            None,
            change["schema_name"],
        )
        if not success:
            raise HTTPException(status_code=500, detail="Failed to update data_dict")

        await db.execute(
            "UPDATE staged_changes SET status = 'accepted', reviewed_at = NOW(), reviewed_by = $2 WHERE id = $1",
            change_id, email,
        )
        return {"success": True, "action": "accepted", "reviewed_by": email}
    else:
        await db.execute(
            "UPDATE staged_changes SET status = 'rejected', reviewed_at = NOW(), reviewed_by = $2 WHERE id = $1",
            change_id, email,
        )
        return {"success": True, "action": "rejected", "reviewed_by": email}
