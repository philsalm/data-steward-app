"""Authentication and role management routes."""
from fastapi import APIRouter, Request, HTTPException
from pydantic import BaseModel
from server.db import db

router = APIRouter(prefix="/api/auth", tags=["auth"])


def get_user_email(request: Request) -> str:
    """Extract user email from Databricks Apps forwarded headers."""
    email = request.headers.get("X-Forwarded-Email", "")
    if not email:
        email = request.headers.get("x-forwarded-email", "")
    if not email:
        # Fallback: try preferred_username or other headers
        email = request.headers.get("X-Forwarded-Preferred-Username", "")
    if not email:
        email = request.headers.get("x-forwarded-preferred-username", "")
    return email.lower().strip() if email else ""


async def is_admin(email: str) -> bool:
    """Check if user is admin."""
    if not email:
        return False
    row = await db.fetchrow("SELECT email FROM admins WHERE email = $1", email)
    return row is not None


async def is_steward(email: str) -> bool:
    """Check if user is a data steward."""
    if not email:
        return False
    row = await db.fetchrow("SELECT email FROM data_stewards WHERE email = $1", email)
    return row is not None


@router.get("/me")
async def get_current_user(request: Request):
    """Get current user info and role. Auto-creates first admin."""
    email = get_user_email(request)
    if not email:
        return {"email": "", "role": "unknown", "error": "No user email found in headers"}

    # Check if any admins exist
    admin_count = await db.fetchval("SELECT COUNT(*) FROM admins")
    if admin_count is None or admin_count == 0:
        # First user becomes admin
        await db.execute("INSERT INTO admins (email) VALUES ($1) ON CONFLICT DO NOTHING", email)
        return {"email": email, "role": "admin", "first_login": True}

    admin = await is_admin(email)
    steward = await is_steward(email)

    if admin:
        pending = await db.fetchval(
            "SELECT COUNT(*) FROM staged_changes WHERE status = 'pending'"
        )
        return {
            "email": email,
            "role": "admin",
            "roles": ["admin"] + (["steward"] if steward else []),
            "pending_changes": pending or 0,
        }

    if steward:
        return {"email": email, "role": "steward", "roles": ["steward"]}

    return {"email": email, "role": "none"}


class AddAdminRequest(BaseModel):
    email: str


@router.post("/admins")
async def add_admin(request: Request, body: AddAdminRequest):
    """Add a new admin (admin only)."""
    caller = get_user_email(request)
    if not await is_admin(caller):
        raise HTTPException(status_code=403, detail="Only admins can add admins")
    email = body.email.lower().strip()
    await db.execute("INSERT INTO admins (email) VALUES ($1) ON CONFLICT DO NOTHING", email)
    return {"success": True, "email": email}


@router.get("/admins")
async def list_admins(request: Request):
    """List all admins."""
    caller = get_user_email(request)
    if not await is_admin(caller):
        raise HTTPException(status_code=403, detail="Only admins can list admins")
    rows = await db.fetch("SELECT email, created_at FROM admins ORDER BY created_at")
    return [{"email": r["email"], "created_at": str(r["created_at"])} for r in rows]


@router.delete("/admins/{email}")
async def remove_admin(request: Request, email: str):
    """Remove an admin (admin only, can't remove self if last admin)."""
    caller = get_user_email(request)
    if not await is_admin(caller):
        raise HTTPException(status_code=403, detail="Only admins can remove admins")
    count = await db.fetchval("SELECT COUNT(*) FROM admins")
    if count <= 1:
        raise HTTPException(status_code=400, detail="Cannot remove the last admin")
    await db.execute("DELETE FROM admins WHERE email = $1", email.lower().strip())
    return {"success": True}


class AddStewardRequest(BaseModel):
    email: str
    display_name: str = ""


@router.post("/stewards")
async def add_steward(request: Request, body: AddStewardRequest):
    """Add a data steward (admin only)."""
    caller = get_user_email(request)
    if not await is_admin(caller):
        raise HTTPException(status_code=403, detail="Only admins can add stewards")
    email = body.email.lower().strip()
    await db.execute(
        "INSERT INTO data_stewards (email, display_name) VALUES ($1, $2) ON CONFLICT (email) DO UPDATE SET display_name = $2",
        email, body.display_name or email,
    )
    return {"success": True, "email": email}


@router.get("/stewards")
async def list_stewards(request: Request):
    """List all data stewards."""
    caller = get_user_email(request)
    if not await is_admin(caller):
        raise HTTPException(status_code=403, detail="Only admins can list stewards")
    rows = await db.fetch(
        "SELECT email, display_name, created_at FROM data_stewards ORDER BY created_at"
    )
    return [
        {"email": r["email"], "display_name": r["display_name"], "created_at": str(r["created_at"])}
        for r in rows
    ]


@router.delete("/stewards/{email}")
async def remove_steward(request: Request, email: str):
    """Remove a data steward (admin only)."""
    caller = get_user_email(request)
    if not await is_admin(caller):
        raise HTTPException(status_code=403, detail="Only admins can remove stewards")
    await db.execute("DELETE FROM data_stewards WHERE email = $1", email.lower().strip())
    return {"success": True}
