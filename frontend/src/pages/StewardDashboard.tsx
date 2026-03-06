import { useState } from 'react';
import { User, Catalog, DataDictEntry } from '../types';
import { useApi, apiPost } from '../hooks/useApi';

interface Props {
  user: User;
  viewAs?: string;
}

export default function StewardDashboard({ user, viewAs }: Props) {
  const { data: catalogs, loading: catsLoading } = useApi<Catalog[]>(
    viewAs === 'steward' ? '/api/catalogs?view_as=steward' : '/api/catalogs'
  );
  const [selectedCatalog, setSelectedCatalog] = useState<string | null>(null);
  const [tables, setTables] = useState<DataDictEntry[]>([]);
  const [tablesLoading, setTablesLoading] = useState(false);
  const [expandedSchemas, setExpandedSchemas] = useState<Set<string>>(new Set());
  const [expandedTable, setExpandedTable] = useState<string | null>(null);
  const [columns, setColumns] = useState<DataDictEntry[]>([]);
  const [columnsLoading, setColumnsLoading] = useState(false);
  const [editingItem, setEditingItem] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: string; text: string } | null>(null);
  const [pendingEdits, setPendingEdits] = useState<Record<string, string>>({});

  async function loadPendingForCatalog(catalogName: string) {
    try {
      const res = await fetch('/api/changes?status=pending');
      if (!res.ok) return;
      const changes = await res.json();
      const edits: Record<string, string> = {};
      for (const c of changes) {
        if (c.catalog_name === catalogName) {
          const key = `${c.item_type}-${c.item_name}-${c.parent}`;
          edits[key] = c.proposed_description;
        }
      }
      setPendingEdits(prev => ({ ...prev, ...edits }));
    } catch {}
  }

  async function selectCatalog(catalogName: string) {
    setSelectedCatalog(catalogName);
    setExpandedSchemas(new Set());
    setExpandedTable(null);
    setColumns([]);
    setTablesLoading(true);
    try {
      const res = await fetch(`/api/catalogs/${catalogName}/tables`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setTables(data);
      await loadPendingForCatalog(catalogName);
    } catch (err: any) {
      setMessage({ type: 'error', text: `Failed to load tables: ${err.message}` });
    } finally {
      setTablesLoading(false);
    }
  }

  function toggleSchema(schemaName: string) {
    setExpandedSchemas(prev => {
      const next = new Set(prev);
      if (next.has(schemaName)) next.delete(schemaName);
      else next.add(schemaName);
      return next;
    });
  }

  async function toggleTable(catalogName: string, tableName: string) {
    if (expandedTable === tableName) {
      setExpandedTable(null);
      setColumns([]);
      return;
    }
    setExpandedTable(tableName);
    setColumnsLoading(true);
    try {
      const res = await fetch(`/api/catalogs/${catalogName}/tables/${tableName}/columns`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setColumns(await res.json());
    } catch (err: any) {
      setMessage({ type: 'error', text: `Failed to load columns: ${err.message}` });
    } finally {
      setColumnsLoading(false);
    }
  }

  function startEditing(item: DataDictEntry) {
    const key = `${item.type}-${item.name}-${item.parent}`;
    setEditingItem(key);
    setEditValue(pendingEdits[key] !== undefined ? pendingEdits[key] : (item.description || ''));
  }

  async function saveChange(item: DataDictEntry) {
    if (editValue === (item.description || '')) {
      setEditingItem(null);
      return;
    }
    setSaving(true);
    try {
      await apiPost('/api/changes', {
        catalog_name: selectedCatalog,
        schema_name: item.schema_name,
        item_name: item.name,
        item_type: item.type,
        parent: item.parent,
        current_description: item.description || '',
        proposed_description: editValue,
      });
      const key = `${item.type}-${item.name}-${item.parent}`;
      setPendingEdits(prev => ({ ...prev, [key]: editValue }));
      setMessage({ type: 'success', text: `Change staged for "${item.name}" - pending admin review` });
      setEditingItem(null);
    } catch (err: any) {
      setMessage({ type: 'error', text: `Failed to stage change: ${err.message}` });
    } finally {
      setSaving(false);
    }
  }

  function renderEditableDescription(item: DataDictEntry) {
    const key = `${item.type}-${item.name}-${item.parent}`;
    const pendingValue = pendingEdits[key];

    if (editingItem === key) {
      return (
        <div className="inline-edit">
          <textarea
            className="form-input"
            value={editValue}
            onChange={e => setEditValue(e.target.value)}
            rows={3}
            autoFocus
          />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <button className="btn btn-success btn-sm" onClick={() => saveChange(item)} disabled={saving}>
              {saving ? '...' : 'Save'}
            </button>
            <button className="btn btn-outline btn-sm" onClick={() => setEditingItem(null)}>Cancel</button>
          </div>
        </div>
      );
    }

    if (pendingValue !== undefined) {
      return (
        <div
          style={{ cursor: 'pointer', minHeight: 24, padding: '4px 8px', borderRadius: 4, border: '1px dashed transparent' }}
          onMouseEnter={e => (e.currentTarget.style.borderColor = '#ccc')}
          onMouseLeave={e => (e.currentTarget.style.borderColor = 'transparent')}
          onClick={() => startEditing(item)}
          title="Click to edit — pending approval"
        >
          <span style={{ fontStyle: 'italic', color: '#FF3621' }}>{pendingValue}</span>
          <span style={{ fontSize: 11, color: '#999', marginLeft: 8 }}>(pending approval)</span>
        </div>
      );
    }

    return (
      <div
        style={{ cursor: 'pointer', minHeight: 24, padding: '4px 8px', borderRadius: 4, border: '1px dashed transparent' }}
        onMouseEnter={e => (e.currentTarget.style.borderColor = '#ccc')}
        onMouseLeave={e => (e.currentTarget.style.borderColor = 'transparent')}
        onClick={() => startEditing(item)}
        title="Click to edit"
      >
        {item.description || <span style={{ color: '#999', fontStyle: 'italic' }}>No description - click to add</span>}
      </div>
    );
  }

  // Group tables by schema_name
  const schemaMap: Record<string, DataDictEntry[]> = {};
  for (const t of tables) {
    const s = t.schema_name || 'default';
    if (!schemaMap[s]) schemaMap[s] = [];
    schemaMap[s].push(t);
  }
  const schemaNames = Object.keys(schemaMap).sort();

  if (catsLoading) {
    return <div className="loading"><div className="spinner" /></div>;
  }

  return (
    <div>
      {message && (
        <div className={`alert alert-${message.type}`}>
          {message.text}
          <button style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', fontSize: 16 }} onClick={() => setMessage(null)}>×</button>
        </div>
      )}

      {/* Breadcrumb */}
      <div className="breadcrumb">
        <button onClick={() => { setSelectedCatalog(null); setTables([]); setExpandedSchemas(new Set()); setExpandedTable(null); setColumns([]); }}>
          My Catalogs
        </button>
        {selectedCatalog && (
          <>
            <span className="sep">/</span>
            <span className="current">{selectedCatalog}</span>
          </>
        )}
      </div>

      {/* Catalog list */}
      {!selectedCatalog && (
        <div className="card fade-in">
          <div className="card-header">
            <h3 className="card-title">Your Assigned Catalogs</h3>
          </div>
          {(!catalogs || catalogs.length === 0) ? (
            <div className="empty-state">
              <p>No catalogs assigned to you yet. Contact an administrator.</p>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>
              {catalogs.map(c => (
                <div
                  key={c.catalog_name}
                  className="card"
                  style={{ cursor: 'pointer', margin: 0, transition: 'box-shadow 0.2s, transform 0.2s' }}
                  onClick={() => selectCatalog(c.catalog_name)}
                  onMouseEnter={e => { e.currentTarget.style.boxShadow = '0 4px 16px rgba(27,49,57,0.15)'; e.currentTarget.style.transform = 'translateY(-2px)'; }}
                  onMouseLeave={e => { e.currentTarget.style.boxShadow = ''; e.currentTarget.style.transform = ''; }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <div style={{ width: 40, height: 40, borderRadius: 8, background: 'linear-gradient(135deg, #FF3621, #1B3139)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2">
                        <path d="M4 20h16a2 2 0 002-2V8a2 2 0 00-2-2h-7.93a2 2 0 01-1.66-.9l-.82-1.2A2 2 0 007.93 3H4a2 2 0 00-2 2v13c0 1.1.9 2 2 2z"/>
                      </svg>
                    </div>
                    <div>
                      <div style={{ fontWeight: 600, color: 'var(--primary-dark)' }}>{c.catalog_name}</div>
                      <div style={{ fontSize: 12, color: '#999' }}>Click to browse schemas</div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Schema / Table / Column accordion view */}
      {selectedCatalog && (
        <div className="card fade-in">
          <div className="card-header">
            <h3 className="card-title">Schemas in {selectedCatalog}</h3>
          </div>
          {tablesLoading ? (
            <div className="loading"><div className="spinner" /></div>
          ) : schemaNames.length === 0 ? (
            <div className="empty-state"><p>No tables found in data_dict for this catalog</p></div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {schemaNames.map(schemaName => {
                const isExpanded = expandedSchemas.has(schemaName);
                const schemaTables = schemaMap[schemaName];
                return (
                  <div key={schemaName}>
                    {/* Schema row */}
                    <button
                      onClick={() => toggleSchema(schemaName)}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                        padding: '12px 16px', border: 'none', borderRadius: 8,
                        background: isExpanded ? 'rgba(27,49,57,0.06)' : 'transparent',
                        cursor: 'pointer', fontFamily: 'inherit', fontSize: 15, fontWeight: 600,
                        color: 'var(--primary-dark)', transition: 'background 0.15s',
                      }}
                      onMouseEnter={e => { if (!isExpanded) e.currentTarget.style.background = 'rgba(27,49,57,0.03)'; }}
                      onMouseLeave={e => { if (!isExpanded) e.currentTarget.style.background = 'transparent'; }}
                    >
                      <svg
                        width="16" height="16" viewBox="0 0 24 24" fill="none"
                        stroke="currentColor" strokeWidth="2"
                        style={{ transition: 'transform 0.2s', transform: isExpanded ? 'rotate(90deg)' : 'rotate(0deg)' }}
                      >
                        <polyline points="9 18 15 12 9 6"/>
                      </svg>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" strokeWidth="2">
                        <ellipse cx="12" cy="5" rx="9" ry="3"/>
                        <path d="M3 5v7c0 1.66 4.03 3 9 3s9-1.34 9-3V5"/>
                        <path d="M3 12v7c0 1.66 4.03 3 9 3s9-1.34 9-3v-7"/>
                      </svg>
                      {schemaName}
                      <span style={{ fontSize: 12, fontWeight: 400, color: '#999', marginLeft: 4 }}>
                        ({schemaTables.length} table{schemaTables.length !== 1 ? 's' : ''})
                      </span>
                    </button>

                    {/* Expanded schema: table list */}
                    {isExpanded && (
                      <div style={{ paddingLeft: 28, paddingBottom: 8 }} className="fade-in">
                        <table className="data-table" style={{ marginTop: 4 }}>
                          <thead>
                            <tr>
                              <th style={{ width: '30%' }}>Table Name</th>
                              <th>Description</th>
                            </tr>
                          </thead>
                          <tbody>
                            {schemaTables.map(t => (
                              <>
                                <tr key={`${t.schema_name}.${t.name}`}>
                                  <td>
                                    <button
                                      onClick={() => toggleTable(selectedCatalog!, t.name)}
                                      style={{
                                        background: 'none', border: 'none', color: 'var(--primary)',
                                        fontWeight: 600, cursor: 'pointer', fontSize: 14, fontFamily: 'inherit',
                                        display: 'flex', alignItems: 'center', gap: 6,
                                      }}
                                    >
                                      <svg
                                        width="12" height="12" viewBox="0 0 24 24" fill="none"
                                        stroke="currentColor" strokeWidth="2"
                                        style={{ transition: 'transform 0.2s', transform: expandedTable === t.name ? 'rotate(90deg)' : 'rotate(0deg)' }}
                                      >
                                        <polyline points="9 18 15 12 9 6"/>
                                      </svg>
                                      {t.name}
                                    </button>
                                  </td>
                                  <td>{renderEditableDescription(t)}</td>
                                </tr>
                                {/* Expanded table: column list */}
                                {expandedTable === t.name && (
                                  <tr key={`${t.schema_name}.${t.name}-columns`}>
                                    <td colSpan={2} style={{ padding: '0 0 0 32px', background: 'rgba(27,49,57,0.02)' }}>
                                      {columnsLoading ? (
                                        <div style={{ padding: 16, textAlign: 'center' }}><div className="spinner" style={{ width: 20, height: 20, borderWidth: 2 }} /></div>
                                      ) : columns.length === 0 ? (
                                        <p style={{ padding: 12, color: '#999', fontSize: 13 }}>No columns found</p>
                                      ) : (
                                        <table className="data-table" style={{ margin: '8px 0' }}>
                                          <thead>
                                            <tr>
                                              <th style={{ width: '30%' }}>Column</th>
                                              <th>Description</th>
                                            </tr>
                                          </thead>
                                          <tbody>
                                            {columns.map(col => (
                                              <tr key={col.name}>
                                                <td>
                                                  <code style={{ background: 'rgba(0,169,114,0.08)', padding: '2px 8px', borderRadius: 4, color: 'var(--accent-dark)' }}>
                                                    {col.name}
                                                  </code>
                                                </td>
                                                <td>{renderEditableDescription(col)}</td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                      )}
                                    </td>
                                  </tr>
                                )}
                              </>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
