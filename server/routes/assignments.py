"""Steward-catalog assignment routes."""
from fastapi import APIRouter, Request, HTTPException
from pydantic import BaseModel
from server.db import db
from server.routes.auth import get_user_email, is_admin

router = APIRouter(prefix="/api/assignments", tags=["assignments"])


class AssignmentRequest(BaseModel):
    steward_email: str
    catalog_name: str


@router.get("")
async def list_assignments(request: Request):
    """List all assignments (admin only)."""
    email = get_user_email(request)
    if not await is_admin(email):
        raise HTTPException(status_code=403, detail="Only admins can view assignments")
    rows = await db.fetch(
        """SELECT ca.id, ca.steward_email, ds.display_name, ca.catalog_name, ca.created_at
           FROM catalog_assignments ca
           JOIN data_stewards ds ON ca.steward_email = ds.email
           ORDER BY ca.steward_email, ca.catalog_name"""
    )
    return [
        {
            "id": r["id"],
            "steward_email": r["steward_email"],
            "display_name": r["display_name"],
            "catalog_name": r["catalog_name"],
            "created_at": str(r["created_at"]),
        }
        for r in rows
    ]


@router.post("")
async def create_assignment(request: Request, body: AssignmentRequest):
    """Assign a steward to a catalog (admin only)."""
    email = get_user_email(request)
    if not await is_admin(email):
        raise HTTPException(status_code=403, detail="Only admins can create assignments")

    steward_email = body.steward_email.lower().strip()
    # Verify steward exists
    steward = await db.fetchrow("SELECT email FROM data_stewards WHERE email = $1", steward_email)
    if not steward:
        raise HTTPException(status_code=404, detail="Steward not found")

    # Verify catalog exists
    catalog = await db.fetchrow("SELECT catalog_name FROM catalogs WHERE catalog_name = $1", body.catalog_name)
    if not catalog:
        raise HTTPException(status_code=404, detail="Catalog not found")

    await db.execute(
        "INSERT INTO catalog_assignments (steward_email, catalog_name) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        steward_email, body.catalog_name,
    )
    return {"success": True}


@router.delete("/{assignment_id}")
async def delete_assignment(request: Request, assignment_id: int):
    """Remove an assignment (admin only)."""
    email = get_user_email(request)
    if not await is_admin(email):
        raise HTTPException(status_code=403, detail="Only admins can delete assignments")
    await db.execute("DELETE FROM catalog_assignments WHERE id = $1", assignment_id)
    return {"success": True}
