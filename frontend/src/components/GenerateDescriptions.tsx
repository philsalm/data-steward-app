import { useState } from 'react';
import { useApi, apiPost } from '../hooks/useApi';
import { Catalog } from '../types';

interface CatalogResult {
  status: string;
  steps?: string[];
  tables_described?: number;
  columns_described?: number;
  error?: string;
  reason?: string;
}

interface PreviewColumn {
  name: string;
  description: string;
}

interface PreviewTable {
  description: string;
  columns: PreviewColumn[];
}

interface PreviewData {
  catalog: string;
  schemas: Record<string, { tables: Record<string, PreviewTable> }>;
}

export default function GenerateDescriptions() {
  const { data: catalogList, loading: catsLoading } = useApi<Catalog[]>('/api/catalogs');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [generating, setGenerating] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [results, setResults] = useState<Record<string, CatalogResult> | null>(null);
  const [message, setMessage] = useState<{ type: string; text: string } | null>(null);

  // Preview / Apply state
  const [previewCatalog, setPreviewCatalog] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [expandedSchemas, setExpandedSchemas] = useState<Set<string>>(new Set());
  const [expandedTables, setExpandedTables] = useState<Set<string>>(new Set());
  const [applying, setApplying] = useState(false);
  const [applyProgress, setApplyProgress] = useState('');

  // Schema listing per catalog
  const [catalogSchemas, setCatalogSchemas] = useState<Record<string, string[]>>({});
  const [schemasLoading, setSchemasLoading] = useState<Set<string>>(new Set());

  const catalogs = catalogList || [];

  async function toggleCatalog(name: string) {
    const wasSelected = selected.has(name);
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

    // Fetch schemas when selecting (not when deselecting)
    if (!wasSelected && !catalogSchemas[name]) {
      setSchemasLoading(prev => { const n = new Set(prev); n.add(name); return n; });
      try {
        const res = await fetch(`/api/generate/schemas/${name}`);
        if (res.ok) {
          const data = await res.json();
          setCatalogSchemas(prev => ({ ...prev, [name]: data.schemas }));
        }
      } catch {}
      setSchemasLoading(prev => { const n = new Set(prev); n.delete(name); return n; });
    }
  }

  function toggleAll() {
    if (selected.size === catalogs.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(catalogs.map(c => c.catalog_name)));
    }
  }

  async function startGeneration() {
    if (selected.size === 0) return;
    setGenerating(true);
    setResults(null);
    setMessage(null);
    setProgressText('Starting...');
    setPreview(null);
    setPreviewCatalog(null);
    try {
      const data = await apiPost('/api/generate/start', {
        catalogs: Array.from(selected),
      });
      const jobId = data.job_id;

      while (true) {
        await new Promise(r => setTimeout(r, 3000));
        const res = await fetch(`/api/generate/status/${jobId}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const job = await res.json();
        setProgressText(job.current_step || 'Processing...');
        if (Object.keys(job.results).length > 0) {
          setResults({ ...job.results });
        }
        if (job.status === 'complete') {
          setResults(job.results);
          const successes = Object.values(job.results as Record<string, CatalogResult>).filter(
            (r) => r.status === 'success'
          ).length;
          setMessage({
            type: successes > 0 ? 'success' : 'error',
            text: `Generation complete: ${successes}/${selected.size} catalogs processed. Review descriptions below, then apply to Unity Catalog.`,
          });
          break;
        }
      }
    } catch (err: any) {
      setMessage({ type: 'error', text: `Generation failed: ${err.message}` });
    } finally {
      setGenerating(false);
      setProgressText('');
    }
  }

  async function loadPreview(catalogName: string) {
    if (previewCatalog === catalogName) {
      setPreviewCatalog(null);
      setPreview(null);
      return;
    }
    setPreviewCatalog(catalogName);
    setPreviewLoading(true);
    setExpandedSchemas(new Set());
    setExpandedTables(new Set());
    try {
      const res = await fetch(`/api/generate/preview/${catalogName}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setPreview(await res.json());
    } catch (err: any) {
      setMessage({ type: 'error', text: `Failed to load preview: ${err.message}` });
      setPreviewCatalog(null);
    } finally {
      setPreviewLoading(false);
    }
  }

  async function applyToCatalog(catalogName: string) {
    setApplying(true);
    setApplyProgress('Starting...');
    try {
      const data = await apiPost('/api/generate/apply', { catalog: catalogName });
      const jobId = data.job_id;

      while (true) {
        await new Promise(r => setTimeout(r, 2000));
        const res = await fetch(`/api/generate/status/${jobId}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const job = await res.json();
        setApplyProgress(job.current_step || 'Applying...');
        if (job.status === 'complete') {
          const r = job.results;
          if (r.error) {
            setMessage({ type: 'error', text: `Apply failed: ${r.error}` });
          } else {
            setMessage({
              type: 'success',
              text: `Applied ${r.succeeded} of ${r.total} descriptions to Unity Catalog objects in ${catalogName}.${r.failed > 0 ? ` ${r.failed} failed (objects may have been dropped).` : ''}`,
            });
          }
          break;
        }
      }
    } catch (err: any) {
      setMessage({ type: 'error', text: `Apply failed: ${err.message}` });
    } finally {
      setApplying(false);
      setApplyProgress('');
    }
  }

  function toggleSchema(name: string) {
    setExpandedSchemas(prev => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name); else next.add(name);
      return next;
    });
  }

  function toggleTable(key: string) {
    setExpandedTables(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }

  if (catsLoading) return <div className="loading"><div className="spinner" /></div>;

  const schemaNames = preview ? Object.keys(preview.schemas).sort() : [];

  return (
    <div>
      {message && (
        <div className={`alert alert-${message.type}`}>
          {message.text}
          <button style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer' }} onClick={() => setMessage(null)}>×</button>
        </div>
      )}

      {/* Step 1: Select catalogs and generate */}
      <div className="card fade-in">
        <div className="card-header">
          <h3 className="card-title">Step 1: Generate Descriptions</h3>
        </div>
        <p style={{ color: '#666', fontSize: 14 }}>
          Select catalogs below to generate AI descriptions for all tables and columns
          in schemas matching the configured tag.
        </p>
      </div>

      {catalogs.length === 0 ? (
        <div className="card fade-in" style={{ marginTop: 16 }}>
          <div className="empty-state">
            <p>No catalogs available. Go to the Catalogs tab to scan for or add catalogs first.</p>
          </div>
        </div>
      ) : (
        <div className="card fade-in" style={{ marginTop: 16 }}>
          <div className="card-header">
            <h3 className="card-title">Select Catalogs ({selected.size}/{catalogs.length})</h3>
            <button className="btn btn-outline btn-sm" onClick={toggleAll}>
              {selected.size === catalogs.length ? 'Deselect All' : 'Select All'}
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {catalogs.map(c => {
              const isSelected = selected.has(c.catalog_name);
              const schemas = catalogSchemas[c.catalog_name];
              const isLoadingSchemas = schemasLoading.has(c.catalog_name);
              return (
                <div key={c.catalog_name}>
                  <label
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px',
                      borderRadius: 8, border: `2px solid ${isSelected ? '#FF3621' : '#e0e0e0'}`,
                      background: isSelected ? 'rgba(255,54,33,0.04)' : 'white',
                      cursor: 'pointer', transition: 'all 0.15s',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleCatalog(c.catalog_name)}
                      style={{ accentColor: '#FF3621', width: 18, height: 18 }}
                    />
                    <span style={{ fontWeight: 500 }}>{c.catalog_name}</span>
                    {isSelected && isLoadingSchemas && (
                      <div className="spinner" style={{ width: 14, height: 14, borderWidth: 2, marginLeft: 8 }} />
                    )}
                    {isSelected && schemas && (
                      <span style={{ fontSize: 12, color: '#999', marginLeft: 4 }}>
                        — {schemas.length} schema{schemas.length !== 1 ? 's' : ''} matched
                      </span>
                    )}
                  </label>
                  {isSelected && schemas && schemas.length > 0 && (
                    <div style={{ paddingLeft: 42, paddingTop: 4, paddingBottom: 4, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {schemas.map(s => (
                        <span
                          key={s}
                          style={{
                            display: 'inline-flex', alignItems: 'center', gap: 4,
                            padding: '3px 10px', borderRadius: 12, fontSize: 12, fontWeight: 500,
                            background: 'rgba(27,49,57,0.06)', color: 'var(--primary-dark)',
                          }}
                        >
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" strokeWidth="2">
                            <ellipse cx="12" cy="5" rx="9" ry="3"/>
                            <path d="M3 5v7c0 1.66 4.03 3 9 3s9-1.34 9-3V5"/>
                            <path d="M3 12v7c0 1.66 4.03 3 9 3s9-1.34 9-3v-7"/>
                          </svg>
                          {s}
                        </span>
                      ))}
                    </div>
                  )}
                  {isSelected && schemas && schemas.length === 0 && (
                    <div style={{ paddingLeft: 42, paddingTop: 4, fontSize: 12, color: '#999', fontStyle: 'italic' }}>
                      No schemas match the configured tag
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div style={{ marginTop: 16, display: 'flex', gap: 12, alignItems: 'center' }}>
            <button
              className="btn btn-primary"
              onClick={startGeneration}
              disabled={generating || selected.size === 0}
              style={{ minWidth: 180 }}
            >
              {generating ? (
                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <div className="spinner" style={{ width: 16, height: 16, borderWidth: 2 }} />
                  Generating...
                </span>
              ) : (
                `Generate for ${selected.size} catalog${selected.size !== 1 ? 's' : ''}`
              )}
            </button>
            {generating && (
              <span style={{ color: '#666', fontSize: 13 }}>
                {progressText || 'This may take several minutes...'}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Step 2: Results and Preview */}
      {results && (
        <div className="card fade-in" style={{ marginTop: 16 }}>
          <div className="card-header">
            <h3 className="card-title">Step 2: Review & Apply</h3>
          </div>
          <p style={{ color: '#666', fontSize: 14, marginBottom: 16 }}>
            Descriptions have been generated into the data dictionary. Click a catalog to preview, then apply to Unity Catalog.
          </p>
          <table className="data-table">
            <thead>
              <tr>
                <th>Catalog</th>
                <th>Status</th>
                <th>Tables</th>
                <th>Columns</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(results).map(([catalog, result]) => (
                <>
                  <tr key={catalog}>
                    <td style={{ fontWeight: 600 }}>{catalog}</td>
                    <td>
                      <span style={{
                        padding: '2px 10px', borderRadius: 12, fontSize: 12, fontWeight: 600,
                        background: result.status === 'success' ? '#d4edda' : result.status === 'skipped' ? '#fff3cd' : '#f8d7da',
                        color: result.status === 'success' ? '#155724' : result.status === 'skipped' ? '#856404' : '#721c24',
                      }}>
                        {result.status}
                      </span>
                    </td>
                    <td>{result.tables_described ?? '-'}</td>
                    <td>{result.columns_described ?? '-'}</td>
                    <td>
                      {result.status === 'success' && (
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button
                            className="btn btn-outline btn-sm"
                            onClick={() => loadPreview(catalog)}
                          >
                            {previewCatalog === catalog ? 'Hide Preview' : 'Preview'}
                          </button>
                          <button
                            className="btn btn-accent btn-sm"
                            onClick={() => applyToCatalog(catalog)}
                            disabled={applying}
                          >
                            {applying && previewCatalog === catalog ? (
                              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <div className="spinner" style={{ width: 14, height: 14, borderWidth: 2 }} />
                                Applying...
                              </span>
                            ) : 'Apply to UC'}
                          </button>
                        </div>
                      )}
                      {result.status !== 'success' && (
                        <span style={{ fontSize: 13, color: '#666' }}>
                          {result.error || result.reason || '-'}
                        </span>
                      )}
                    </td>
                  </tr>
                  {/* Accordion preview */}
                  {previewCatalog === catalog && (
                    <tr key={`${catalog}-preview`}>
                      <td colSpan={5} style={{ padding: 0, background: 'rgba(27,49,57,0.02)' }}>
                        {previewLoading ? (
                          <div className="loading"><div className="spinner" style={{ width: 24, height: 24, borderWidth: 2 }} /></div>
                        ) : preview ? (
                          <div style={{ padding: '12px 16px' }} className="fade-in">
                            {applying && applyProgress && (
                              <div style={{ padding: '8px 12px', marginBottom: 12, background: '#fff3cd', borderRadius: 6, fontSize: 13, display: 'flex', alignItems: 'center', gap: 8 }}>
                                <div className="spinner" style={{ width: 14, height: 14, borderWidth: 2 }} />
                                {applyProgress}
                              </div>
                            )}
                            {schemaNames.length === 0 ? (
                              <p style={{ color: '#999', padding: 12 }}>No descriptions found.</p>
                            ) : (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                {schemaNames.map(schemaName => {
                                  const schemaData = preview.schemas[schemaName];
                                  const tableNames = Object.keys(schemaData.tables).sort();
                                  const isSchemaExpanded = expandedSchemas.has(schemaName);
                                  return (
                                    <div key={schemaName}>
                                      <button
                                        onClick={() => toggleSchema(schemaName)}
                                        style={{
                                          display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                                          padding: '10px 14px', border: 'none', borderRadius: 6,
                                          background: isSchemaExpanded ? 'rgba(27,49,57,0.06)' : 'transparent',
                                          cursor: 'pointer', fontFamily: 'inherit', fontSize: 14, fontWeight: 600,
                                          color: 'var(--primary-dark)', transition: 'background 0.15s',
                                        }}
                                      >
                                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                                          style={{ transition: 'transform 0.2s', transform: isSchemaExpanded ? 'rotate(90deg)' : 'rotate(0deg)' }}>
                                          <polyline points="9 18 15 12 9 6"/>
                                        </svg>
                                        {schemaName}
                                        <span style={{ fontSize: 12, fontWeight: 400, color: '#999', marginLeft: 4 }}>
                                          ({tableNames.length} table{tableNames.length !== 1 ? 's' : ''})
                                        </span>
                                      </button>
                                      {isSchemaExpanded && (
                                        <div style={{ paddingLeft: 24, paddingBottom: 8 }} className="fade-in">
                                          {tableNames.map(tableName => {
                                            const tableKey = `${schemaName}.${tableName}`;
                                            const tbl = schemaData.tables[tableName];
                                            const isTableExpanded = expandedTables.has(tableKey);
                                            return (
                                              <div key={tableKey} style={{ marginBottom: 2 }}>
                                                <button
                                                  onClick={() => toggleTable(tableKey)}
                                                  style={{
                                                    display: 'flex', alignItems: 'flex-start', gap: 8, width: '100%',
                                                    padding: '8px 12px', border: 'none', borderRadius: 4,
                                                    background: isTableExpanded ? 'rgba(27,49,57,0.04)' : 'transparent',
                                                    cursor: 'pointer', fontFamily: 'inherit', fontSize: 13,
                                                    color: 'var(--primary-dark)', transition: 'background 0.15s',
                                                    textAlign: 'left',
                                                  }}
                                                >
                                                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                                                    style={{ transition: 'transform 0.2s', transform: isTableExpanded ? 'rotate(90deg)' : 'rotate(0deg)', marginTop: 2, flexShrink: 0 }}>
                                                    <polyline points="9 18 15 12 9 6"/>
                                                  </svg>
                                                  <div style={{ flex: 1 }}>
                                                    <span style={{ fontWeight: 600 }}>{tableName}</span>
                                                    {tbl.description && (
                                                      <span style={{ color: '#666', fontWeight: 400, marginLeft: 8 }}>
                                                        — {tbl.description.length > 100 ? tbl.description.slice(0, 100) + '...' : tbl.description}
                                                      </span>
                                                    )}
                                                    <span style={{ fontSize: 11, color: '#999', marginLeft: 8 }}>
                                                      ({tbl.columns.length} col{tbl.columns.length !== 1 ? 's' : ''})
                                                    </span>
                                                  </div>
                                                </button>
                                                {isTableExpanded && (
                                                  <div style={{ paddingLeft: 24, paddingBottom: 8 }} className="fade-in">
                                                    {tbl.description && (
                                                      <div style={{ padding: '6px 10px', marginBottom: 6, background: 'rgba(0,169,114,0.06)', borderRadius: 4, fontSize: 13, color: 'var(--text)' }}>
                                                        <strong>Table:</strong> {tbl.description}
                                                      </div>
                                                    )}
                                                    {tbl.columns.length > 0 && (
                                                      <table className="data-table" style={{ fontSize: 13 }}>
                                                        <thead>
                                                          <tr>
                                                            <th style={{ width: '25%' }}>Column</th>
                                                            <th>Description</th>
                                                          </tr>
                                                        </thead>
                                                        <tbody>
                                                          {tbl.columns.map(col => (
                                                            <tr key={col.name}>
                                                              <td>
                                                                <code style={{ background: 'rgba(0,169,114,0.08)', padding: '2px 6px', borderRadius: 4, fontSize: 12 }}>
                                                                  {col.name}
                                                                </code>
                                                              </td>
                                                              <td style={{ color: '#444' }}>{col.description}</td>
                                                            </tr>
                                                          ))}
                                                        </tbody>
                                                      </table>
                                                    )}
                                                  </div>
                                                )}
                                              </div>
                                            );
                                          })}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        ) : null}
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
}
