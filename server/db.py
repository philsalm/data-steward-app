"""Async Lakebase (PostgreSQL) connection pool with OAuth token refresh."""
import os
import asyncpg
from typing import Optional, Any
from server.config import get_oauth_token, IS_DATABRICKS_APP


class DatabasePool:
    """Async database pool with OAuth token refresh support."""

    def __init__(self):
        self._pool: Optional[asyncpg.Pool] = None
        self._demo_mode = False

    async def get_pool(self) -> Optional[asyncpg.Pool]:
        if not os.environ.get("PGHOST"):
            print("Lakebase not configured (PGHOST missing) - using demo mode")
            self._demo_mode = True
            return None

        if self._pool is None:
            try:
                token = get_oauth_token()
                self._pool = await asyncpg.create_pool(
                    host=os.environ["PGHOST"],
                    port=int(os.environ.get("PGPORT", "5432")),
                    database=os.environ["PGDATABASE"],
                    user=os.environ.get("PGUSER", ""),
                    password=token,
                    ssl="require",
                    min_size=2,
                    max_size=10,
                )
                print(f"Connected to Lakebase at {os.environ['PGHOST']}")
            except Exception as e:
                print(f"Lakebase connection failed: {e}")
                self._demo_mode = True
                return None
        return self._pool

    async def refresh_token(self):
        """Refresh OAuth token by recreating the pool."""
        if self._pool:
            await self._pool.close()
            self._pool = None
            self._demo_mode = False
        await self.get_pool()

    async def execute(self, sql: str, *args) -> str:
        if self._demo_mode:
            return "DEMO"
        pool = await self.get_pool()
        if not pool:
            return "DEMO"
        async with pool.acquire() as conn:
            return await conn.execute(sql, *args)

    async def fetch(self, sql: str, *args) -> list:
        if self._demo_mode:
            return []
        pool = await self.get_pool()
        if not pool:
            return []
        async with pool.acquire() as conn:
            return await conn.fetch(sql, *args)

    async def fetchrow(self, sql: str, *args) -> Optional[Any]:
        if self._demo_mode:
            return None
        pool = await self.get_pool()
        if not pool:
            return None
        async with pool.acquire() as conn:
            return await conn.fetchrow(sql, *args)

    async def fetchval(self, sql: str, *args) -> Optional[Any]:
        if self._demo_mode:
            return None
        pool = await self.get_pool()
        if not pool:
            return None
        async with pool.acquire() as conn:
            return await conn.fetchval(sql, *args)

    @property
    def is_demo_mode(self) -> bool:
        return self._demo_mode

    async def close(self):
        if self._pool:
            await self._pool.close()
            self._pool = None


db = DatabasePool()


async def init_tables():
    """Create Lakebase tables if they don't exist."""
    if db.is_demo_mode:
        await db.get_pool()
    if db.is_demo_mode:
        print("Running in demo mode - no Lakebase tables created")
        return

    await db.execute("""
        CREATE TABLE IF NOT EXISTS admins (
            email VARCHAR(255) PRIMARY KEY,
            created_at TIMESTAMP DEFAULT NOW()
        )
    """)
    await db.execute("""
        CREATE TABLE IF NOT EXISTS data_stewards (
            email VARCHAR(255) PRIMARY KEY,
            display_name VARCHAR(255),
            created_at TIMESTAMP DEFAULT NOW()
        )
    """)
    await db.execute("""
        CREATE TABLE IF NOT EXISTS catalogs (
            catalog_name VARCHAR(255) PRIMARY KEY,
            discovered_at TIMESTAMP DEFAULT NOW()
        )
    """)
    await db.execute("""
        CREATE TABLE IF NOT EXISTS catalog_assignments (
            id SERIAL PRIMARY KEY,
            steward_email VARCHAR(255) REFERENCES data_stewards(email) ON DELETE CASCADE,
            catalog_name VARCHAR(255) REFERENCES catalogs(catalog_name) ON DELETE CASCADE,
            created_at TIMESTAMP DEFAULT NOW(),
            UNIQUE(steward_email, catalog_name)
        )
    """)
    await db.execute("""
        CREATE TABLE IF NOT EXISTS staged_changes (
            id SERIAL PRIMARY KEY,
            catalog_name VARCHAR(255),
            schema_name VARCHAR(255),
            item_name VARCHAR(255),
            item_type VARCHAR(50),
            parent VARCHAR(255),
            current_description TEXT,
            proposed_description TEXT,
            steward_email VARCHAR(255),
            status VARCHAR(20) DEFAULT 'pending',
            created_at TIMESTAMP DEFAULT NOW(),
            reviewed_at TIMESTAMP,
            reviewed_by VARCHAR(255)
        )
    """)
    await db.execute("""
        CREATE TABLE IF NOT EXISTS app_config (
            key VARCHAR(255) PRIMARY KEY,
            value TEXT,
            updated_at TIMESTAMP DEFAULT NOW()
        )
    """)
    # Seed default config if not present
    await db.execute("""
        INSERT INTO app_config (key, value) VALUES ('schema_tag', 'nucleus')
        ON CONFLICT DO NOTHING
    """)
    await db.execute("""
        INSERT INTO app_config (key, value) VALUES ('model_endpoint', 'databricks-gemma-3-12b')
        ON CONFLICT DO NOTHING
    """)
    await db.execute("""
        INSERT INTO app_config (key, value) VALUES ('column_prompt', $1)
        ON CONFLICT DO NOTHING
    """, """Generate exactly one sentence describing the column '{name}' in the table '{parent}'.

Table description: {table_description}
Other columns in this table: {sibling_columns}

Use the table context and sibling columns to infer what this column contains. Be specific to the domain (e.g. healthcare, financial, etc.).

Naming pattern hints:
- Columns ending in "Key": a unique identifier for an entity
- Columns ending in "DurableKey": a unique identifier associated with a specific ETL source system
- Columns ending in "Code": a categorical or classification code
- Columns ending in "Date": a date related to a specific event or point in time
- Columns ending in "ID": an identifier code for an entity
- Columns ending in "Name": a label or designation used to identify something

Output only the one-sentence description with no preamble, commentary, or markdown.""")
    await db.execute("""
        INSERT INTO app_config (key, value) VALUES ('table_prompt', $1)
        ON CONFLICT DO NOTHING
    """, """Generate exactly one sentence describing the purpose and content of the table '{name}' in schema '{schema_name}'. The table has these columns: {columns}. Be specific about the domain context based on the column names. Output only the description sentence with no preamble, commentary, or markdown.""")
    print("Lakebase tables initialized")
