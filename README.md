# Data Dictionary Steward

A Databricks App for managing AI-generated data dictionary descriptions across Unity Catalog. Admins generate descriptions using Foundation Model APIs, data stewards review and edit them, and changes flow through an approval workflow before being applied to Unity Catalog objects.

## Features

- **AI-Powered Description Generation** — Uses `ai_query()` with configurable model endpoints and prompts to generate table and column descriptions
- **Role-Based Access** — Admin and Data Steward roles with different capabilities
- **Catalog Discovery** — Automatically discovers catalogs containing schemas with a configurable Unity Catalog tag
- **Staged Change Workflow** — Stewards propose description edits; admins review, approve, or reject them
- **Unity Catalog Integration** — Applies descriptions directly to UC tables and columns via `COMMENT ON`
- **Lakebase Persistence** — All app state (users, assignments, changes, config) stored in Lakebase (managed PostgreSQL)

## Architecture

```
┌─────────────────────────────────────────────────┐
│              Databricks App                      │
│  ┌──────────────┐    ┌────────────────────────┐ │
│  │  React SPA   │───▶│   FastAPI Backend       │ │
│  │  (Vite/TS)   │    │                        │ │
│  └──────────────┘    │  /api/auth/*           │ │
│                      │  /api/catalogs/*       │ │
│                      │  /api/assignments/*    │ │
│                      │  /api/changes/*        │ │
│                      │  /api/config/*         │ │
│                      │  /api/generate/*       │ │
│                      └───────┬────────┬───────┘ │
│                              │        │         │
└──────────────────────────────┼────────┼─────────┘
                               │        │
                    ┌──────────▼──┐  ┌──▼──────────┐
                    │  Lakebase   │  │ Unity       │
                    │ (PostgreSQL)│  │ Catalog     │
                    │             │  │ + SQL       │
                    │ users       │  │ Warehouse   │
                    │ assignments │  │             │
                    │ changes     │  │ ai_query()  │
                    │ config      │  │ COMMENT ON  │
                    └─────────────┘  └─────────────┘
```

## Roles

### Admin
- Manage users (add/remove admins and stewards)
- Discover and manage catalogs
- Assign stewards to catalogs
- Configure AI model, prompts, and schema tag
- Generate descriptions for selected catalogs
- Review and apply descriptions to Unity Catalog
- Review and approve/reject steward-proposed changes

### Data Steward
- Browse assigned catalogs (schemas → tables → columns)
- Edit table and column descriptions
- Proposed changes are staged for admin approval

### Dual Role
Users with both admin and steward roles can switch between views using the role dropdown in the navbar.

## Prerequisites

- A Databricks workspace with Unity Catalog enabled
- Databricks CLI configured with a profile for the target workspace
- A SQL Warehouse (Serverless recommended)
- A Lakebase instance
- A Foundation Model API serving endpoint (e.g., `databricks-gemma-3-12b`)
- Node.js 18+ (for building the frontend)
- Schemas tagged with a Unity Catalog tag (default: `nucleus`)

## Deployment Guide

### 1. Create the Lakebase Instance

```bash
databricks api post /api/2.0/database/instances --json '{
  "name": "data-steward-lb",
  "capacity": "CU_1"
}' --profile <PROFILE>
```

Wait for the instance to be ready:

```bash
databricks api get /api/2.0/database/instances/<INSTANCE_UID> --profile <PROFILE>
```

Create credentials for the app's service principal:

```bash
databricks api post /api/2.0/database/credentials --json '{
  "instance_uid": "<INSTANCE_UID>",
  "credential_type": "ServicePrincipal"
}' --profile <PROFILE>
```

### 2. Tag Your Schemas

Tag the schemas you want to include in description generation. The default tag is `nucleus`, but this is configurable in the app settings.

```sql
ALTER SCHEMA my_catalog.my_schema SET TAGS ('nucleus');
```

### 3. Build the Frontend

```bash
cd frontend
npm install
npm run build
cd ..
```

### 4. Create the Databricks App

```bash
databricks apps create data-steward-app --profile <PROFILE>
```

### 5. Add App Resources

The app needs two resources: a SQL Warehouse and the Lakebase instance.

```bash
# Add SQL Warehouse resource
databricks apps add-resource data-steward-app \
  --resource-type sql-warehouse \
  --resource-key sql-warehouse \
  --resource-id <SQL_WAREHOUSE_ID> \
  --profile <PROFILE>

# Add Lakebase resource
databricks apps add-resource data-steward-app \
  --resource-type database \
  --resource-key lakebase \
  --resource-id <LAKEBASE_INSTANCE_UID> \
  --profile <PROFILE>
```

### 6. Sync and Deploy

```bash
# Sync source code to workspace
databricks sync . /Workspace/Users/<YOUR_EMAIL>/data-steward-app --profile <PROFILE>

# Deploy the app
databricks apps deploy data-steward-app \
  --source-code-path /Workspace/Users/<YOUR_EMAIL>/data-steward-app \
  --profile <PROFILE>
```

### 7. Grant Service Principal Permissions

After the first deploy, the app creates a service principal (SP). You need to grant it permissions on the catalogs you want to manage.

Find the SP application ID in the app details:

```bash
databricks apps get data-steward-app --profile <PROFILE>
```

Look for `service_principal_id` in the output. Then grant permissions:

```sql
-- Required for reading schema tags and data_dict
GRANT USE CATALOG ON CATALOG <catalog_name> TO `<SP_APPLICATION_ID>`;
GRANT USE SCHEMA ON CATALOG <catalog_name> TO `<SP_APPLICATION_ID>`;
GRANT SELECT ON CATALOG <catalog_name> TO `<SP_APPLICATION_ID>`;
GRANT BROWSE ON CATALOG <catalog_name> TO `<SP_APPLICATION_ID>`;

-- Required for COMMENT ON TABLE and ALTER COLUMN COMMENT
GRANT MODIFY ON CATALOG <catalog_name> TO `<SP_APPLICATION_ID>`;

-- Required for scanning schema tags across catalogs
GRANT USE CATALOG ON CATALOG system TO `<SP_APPLICATION_ID>`;
GRANT USE SCHEMA ON SCHEMA system.information_schema TO `<SP_APPLICATION_ID>`;
GRANT SELECT ON TABLE system.information_schema.schema_tags TO `<SP_APPLICATION_ID>`;
```

Repeat the `GRANT` statements for each catalog you want to manage.

### 8. Access the App

Navigate to the app URL shown in the deployment output, or find it with:

```bash
databricks apps get data-steward-app --profile <PROFILE>
```

The first user to log in is automatically registered as an admin.

## Usage Guide

### Initial Setup (Admin)

1. **Open the app** — The first user is auto-registered as admin
2. **Go to Settings tab** — Configure:
   - **Schema Tag**: The Unity Catalog tag used to discover schemas (default: `nucleus`)
   - **Model Endpoint**: Select a Foundation Model API serving endpoint
   - **Table Prompt**: Template for generating table descriptions (supports `{name}`, `{schema_name}`, `{columns}`)
   - **Column Prompt**: Template for generating column descriptions (supports `{name}`, `{parent}`, `{table_description}`, `{sibling_columns}`)
3. **Go to Catalogs tab** — Click "Scan for Catalogs" to discover catalogs with tagged schemas, or manually add a catalog name
4. **Go to Users tab** — Add data stewards by email
5. **Go to Assignments tab** — Assign stewards to specific catalogs

### Generating Descriptions (Admin)

1. Go to the **Generate Descriptions** tab
2. Select one or more catalogs — matching tagged schemas are displayed underneath
3. Click **Generate** — this runs as a background job with progress updates:
   - Discovers tagged schemas
   - Creates/updates `data_dict` table in `<catalog>.default.data_dict`
   - Generates table descriptions using AI (with column names as context)
   - Generates column descriptions using AI (with table description and sibling columns as context)
4. After generation completes, click **Preview** to review descriptions in an accordion view
5. Click **Apply to UC** to write descriptions to Unity Catalog via `COMMENT ON TABLE` and `ALTER COLUMN COMMENT`

### Editing Descriptions (Data Steward)

1. Log in as a user who has been added as a steward
2. Browse your assigned catalogs → schemas → tables → columns
3. Click any description to edit it
4. Click **Save** — the change is staged as "pending approval"
5. Pending changes appear in red italic with "(pending approval)" label
6. You can click a pending description to modify it before approval

### Reviewing Changes (Admin)

1. Go to the **Review Changes** tab
2. Pending changes show a diff (current vs. proposed)
3. Click **Accept** to apply the change to both `data_dict` and the UC object
4. Click **Reject** to discard the proposed change

## Configuration

### app.yaml

```yaml
command: ['python', 'app.py']
env:
  - name: 'DATABRICKS_WAREHOUSE_ID'
    valueFrom: 'sql-warehouse'
```

### Configurable Settings (in-app)

| Setting | Description | Default |
|---------|-------------|---------|
| Schema Tag | UC tag used to discover schemas | `nucleus` |
| Model Endpoint | Foundation Model API endpoint | `databricks-gemma-3-12b` |
| Table Prompt | AI prompt template for table descriptions | Includes `{name}`, `{schema_name}`, `{columns}` |
| Column Prompt | AI prompt template for column descriptions | Includes `{name}`, `{parent}`, `{table_description}`, `{sibling_columns}` |

### Prompt Template Placeholders

**Table prompt:**
- `{name}` — Table name
- `{schema_name}` — Schema name
- `{columns}` — Comma-separated list of column names in the table

**Column prompt:**
- `{name}` — Column name
- `{parent}` — Parent table name
- `{table_description}` — The AI-generated description of the parent table
- `{sibling_columns}` — Comma-separated list of other column names in the same table

## Project Structure

```
data-steward-app/
├── app.py                     # FastAPI entry point, serves React SPA
├── app.yaml                   # Databricks App manifest
├── requirements.txt           # Python dependencies
├── server/
│   ├── config.py              # Auth helpers, workspace client factory
│   ├── databricks_client.py   # SQL execution, UC operations
│   ├── db.py                  # Lakebase pool, schema initialization
│   └── routes/
│       ├── auth.py            # User identity and role management
│       ├── catalogs.py        # Catalog discovery and management
│       ├── assignments.py     # Steward-to-catalog assignments
│       ├── changes.py         # Staged change workflow
│       ├── config.py          # App configuration CRUD
│       └── generate.py        # Description generation and UC apply
└── frontend/
    ├── package.json
    ├── vite.config.ts
    ├── index.html
    └── src/
        ├── App.tsx            # Main app with role routing
        ├── main.tsx           # Entry point
        ├── index.css          # Databricks-branded styles
        ├── types.ts           # TypeScript interfaces
        ├── hooks/
        │   └── useApi.ts      # Fetch helpers
        ├── components/
        │   ├── Navbar.tsx     # Header with role switcher
        │   ├── CatalogManagement.tsx
        │   ├── UserManagement.tsx
        │   ├── AssignmentManagement.tsx
        │   ├── GenerateDescriptions.tsx
        │   ├── ReviewChanges.tsx
        │   └── SettingsPanel.tsx
        └── pages/
            ├── AdminDashboard.tsx
            └── StewardDashboard.tsx
```

## Lakebase Schema

| Table | Purpose |
|-------|---------|
| `admins` | Admin user emails |
| `data_stewards` | Steward emails and display names |
| `catalogs` | Tracked catalog names |
| `catalog_assignments` | Steward-to-catalog mappings |
| `staged_changes` | Proposed description changes with approval status |
| `app_config` | Key-value settings (tag, model, prompts) |

## Troubleshooting

### "No catalogs assigned to you yet"
The steward hasn't been assigned to any catalogs. An admin needs to go to the Assignments tab and assign catalogs.

### Generation times out or is slow
- AI description generation runs as a background job — the UI polls for progress
- Large catalogs with many tables/columns will take several minutes
- The SQL Warehouse must be running (Serverless warehouses auto-start)

### "DELTA_METADATA_CHANGED" errors during Apply
This happened in earlier versions when column comments were applied concurrently to the same table. The current version groups statements by table and runs them sequentially within each table.

### Service principal permission errors
The SP needs `USE CATALOG`, `USE SCHEMA`, `SELECT`, `BROWSE`, and `MODIFY` on each managed catalog. See Step 7 in the deployment guide.

### Views fail during Apply
`ALTER COLUMN COMMENT` doesn't work on views — these failures are expected and logged. Table and column comments on actual tables will still succeed.
