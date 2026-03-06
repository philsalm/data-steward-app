import { useState } from 'react';
import { Catalog } from '../types';
import { useApi, apiPost, apiDelete } from '../hooks/useApi';

export default function CatalogManagement() {
  const { data: catalogs, loading, refetch } = useApi<Catalog[]>('/api/catalogs');
  const { data: config } = useApi<Record<string, string>>('/api/config');
  const [scanning, setScanning] = useState(false);
  const [newCatalog, setNewCatalog] = useState('');
  const [message, setMessage] = useState<{ type: string; text: string } | null>(null);
  const tagName = config?.schema_tag || 'nucleus';

  async function scanCatalogs() {
    setScanning(true);
    setMessage(null);
    try {
      const result = await apiPost('/api/catalogs/scan', {});
      setMessage({
        type: 'success',
        text: `Scan complete. Found ${result.scanned} catalogs with "${result.tag}"-tagged schemas. ${result.new_catalogs.length} new catalogs added.`,
      });
      refetch();
    } catch (err: any) {
      setMessage({ type: 'error', text: `Scan failed: ${err.message}` });
    } finally {
      setScanning(false);
    }
  }

  async function addCatalog(e: React.FormEvent) {
    e.preventDefault();
    if (!newCatalog.trim()) return;
    try {
      await apiPost('/api/catalogs', { catalog_name: newCatalog.trim() });
      setNewCatalog('');
      refetch();
      setMessage({ type: 'success', text: `Catalog "${newCatalog.trim()}" added` });
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message });
    }
  }

  async function removeCatalog(name: string) {
    if (!confirm(`Remove catalog "${name}"? This will also remove all assignments.`)) return;
    try {
      await apiDelete(`/api/catalogs/${encodeURIComponent(name)}`);
      refetch();
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message });
    }
  }

  return (
    <div>
      {message && (
        <div className={`alert alert-${message.type}`}>
          {message.text}
          <button style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer' }} onClick={() => setMessage(null)}>x</button>
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <h3 className="card-title">Catalog Management</h3>
          <button className="btn btn-accent" onClick={scanCatalogs} disabled={scanning}>
            {scanning ? (
              <>
                <div className="spinner" style={{ width: 16, height: 16, borderWidth: 2 }} />
                Scanning...
              </>
            ) : (
              <>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M21 12a9 9 0 11-6.219-8.56"/>
                  <polyline points="21 3 21 9 15 9"/>
                </svg>
                Scan for Catalogs
              </>
            )}
          </button>
        </div>

        <p style={{ color: '#666', fontSize: 14, marginBottom: 16 }}>
          Scanning finds catalogs with schemas tagged <code style={{ background: 'rgba(255,54,33,0.08)', padding: '2px 6px', borderRadius: 4 }}>{tagName}</code> in Unity Catalog.
          You can also add catalogs manually.
        </p>

        <form onSubmit={addCatalog} className="form-row" style={{ marginBottom: 16 }}>
          <div className="form-group">
            <input
              className="form-input"
              placeholder="catalog_name"
              value={newCatalog}
              onChange={e => setNewCatalog(e.target.value)}
            />
          </div>
          <button className="btn btn-primary" type="submit">Add Manually</button>
        </form>

        {loading ? (
          <div className="loading"><div className="spinner" /></div>
        ) : (
          <table className="data-table">
            <thead>
              <tr><th>Catalog Name</th><th>Discovered</th><th></th></tr>
            </thead>
            <tbody>
              {catalogs?.length === 0 && (
                <tr>
                  <td colSpan={3} style={{ textAlign: 'center', color: '#999', padding: 24 }}>
                    No catalogs yet. Click "Scan for Catalogs" or add one manually.
                  </td>
                </tr>
              )}
              {catalogs?.map(c => (
                <tr key={c.catalog_name}>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" strokeWidth="2">
                        <path d="M4 20h16a2 2 0 002-2V8a2 2 0 00-2-2h-7.93a2 2 0 01-1.66-.9l-.82-1.2A2 2 0 007.93 3H4a2 2 0 00-2 2v13c0 1.1.9 2 2 2z"/>
                      </svg>
                      <strong>{c.catalog_name}</strong>
                    </div>
                  </td>
                  <td style={{ color: '#999', fontSize: 13 }}>{new Date(c.discovered_at).toLocaleDateString()}</td>
                  <td>
                    <button className="btn btn-danger btn-sm" onClick={() => removeCatalog(c.catalog_name)}>Remove</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
