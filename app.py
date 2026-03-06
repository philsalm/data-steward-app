"""Data Steward App - FastAPI entry point."""
import os
import asyncio
from pathlib import Path
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse

from server.db import db, init_tables
from server.routes.auth import router as auth_router
from server.routes.catalogs import router as catalogs_router
from server.routes.assignments import router as assignments_router
from server.routes.changes import router as changes_router
from server.routes.config import router as config_router
from server.routes.generate import router as generate_router


async def token_refresh_loop():
    """Refresh Lakebase OAuth token every 45 minutes."""
    while True:
        await asyncio.sleep(45 * 60)
        try:
            await db.refresh_token()
            print("Lakebase token refreshed")
        except Exception as e:
            print(f"Token refresh failed: {e}")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup
    await db.get_pool()
    await init_tables()
    # Start token refresh task
    refresh_task = asyncio.create_task(token_refresh_loop())
    yield
    # Shutdown
    refresh_task.cancel()
    await db.close()


app = FastAPI(title="Data Steward App", lifespan=lifespan)

# Register API routers
app.include_router(auth_router)
app.include_router(catalogs_router)
app.include_router(assignments_router)
app.include_router(changes_router)
app.include_router(config_router)
app.include_router(generate_router)


# Health check
@app.get("/api/health")
async def health():
    return {"status": "healthy", "demo_mode": db.is_demo_mode}


# Serve React frontend
frontend_dist = Path(__file__).parent / "frontend" / "dist"

if frontend_dist.exists():
    # Serve static assets
    assets_dir = frontend_dist / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    # Serve favicon and other root static files
    @app.get("/favicon.ico")
    async def favicon():
        fav = frontend_dist / "favicon.ico"
        if fav.exists():
            return FileResponse(str(fav))
        return FileResponse(str(frontend_dist / "index.html"))

    # SPA fallback - must be last
    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        # Don't catch API routes
        if full_path.startswith("api/"):
            return {"error": "Not found"}, 404
        # Check for actual file
        file_path = frontend_dist / full_path
        if file_path.is_file():
            return FileResponse(str(file_path))
        return FileResponse(str(frontend_dist / "index.html"))


if __name__ == "__main__":
    import uvicorn
    port = int(os.environ.get("PORT", 8000))
    uvicorn.run(app, host="0.0.0.0", port=port)
