import { useState } from 'react';
import { Assignment, Steward, Catalog } from '../types';
import { useApi, apiPost, apiDelete } from '../hooks/useApi';

export default function AssignmentManagement() {
  const { data: assignments, loading, refetch } = useApi<Assignment[]>('/api/assignments');
  const { data: stewards } = useApi<Steward[]>('/api/auth/stewards');
  const { data: catalogs } = useApi<Catalog[]>('/api/catalogs');

  const [selSteward, setSelSteward] = useState('');
  const [selCatalog, setSelCatalog] = useState('');
  const [message, setMessage] = useState<{ type: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function createAssignment(e: React.FormEvent) {
    e.preventDefault();
    if (!selSteward || !selCatalog) return;
    setBusy(true);
    try {
      await apiPost('/api/assignments', {
        steward_email: selSteward,
        catalog_name: selCatalog,
      });
      refetch();
      setMessage({ type: 'success', text: 'Assignment created' });
      setSelSteward('');
      setSelCatalog('');
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function removeAssignment(id: number) {
    try {
      await apiDelete(`/api/assignments/${id}`);
      refetch();
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message });
    }
  }

  // Group assignments by steward
  const byStew: Record<string, Assignment[]> = {};
  assignments?.forEach(a => {
    if (!byStew[a.steward_email]) byStew[a.steward_email] = [];
    byStew[a.steward_email].push(a);
  });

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
          <h3 className="card-title">Assign Stewards to Catalogs</h3>
        </div>

        <form onSubmit={createAssignment} className="form-row" style={{ marginBottom: 24 }}>
          <div className="form-group">
            <label className="form-label">Data Steward</label>
            <select className="form-input" value={selSteward} onChange={e => setSelSteward(e.target.value)}>
              <option value="">Select steward...</option>
              {stewards?.map(s => (
                <option key={s.email} value={s.email}>{s.display_name} ({s.email})</option>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Catalog</label>
            <select className="form-input" value={selCatalog} onChange={e => setSelCatalog(e.target.value)}>
              <option value="">Select catalog...</option>
              {catalogs?.map(c => (
                <option key={c.catalog_name} value={c.catalog_name}>{c.catalog_name}</option>
              ))}
            </select>
          </div>
          <button className="btn btn-primary" type="submit" disabled={busy || !selSteward || !selCatalog}>Assign</button>
        </form>

        {loading ? (
          <div className="loading"><div className="spinner" /></div>
        ) : Object.keys(byStew).length === 0 ? (
          <div className="empty-state"><p>No assignments yet. Select a steward and catalog above.</p></div>
        ) : (
          Object.entries(byStew).map(([email, asgs]) => (
            <div key={email} style={{ marginBottom: 16 }}>
              <div style={{ fontWeight: 600, color: 'var(--primary-dark)', marginBottom: 8, fontSize: 15 }}>
                {asgs[0].display_name} <span style={{ fontWeight: 400, color: '#999' }}>({email})</span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, paddingLeft: 8 }}>
                {asgs.map(a => (
                  <div
                    key={a.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      background: 'rgba(255,54,33,0.06)',
                      padding: '6px 12px',
                      borderRadius: 20,
                      fontSize: 14,
                    }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" strokeWidth="2">
                      <path d="M4 20h16a2 2 0 002-2V8a2 2 0 00-2-2h-7.93a2 2 0 01-1.66-.9l-.82-1.2A2 2 0 007.93 3H4a2 2 0 00-2 2v13c0 1.1.9 2 2 2z"/>
                    </svg>
                    {a.catalog_name}
                    <button
                      onClick={() => removeAssignment(a.id)}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#999', fontSize: 16, lineHeight: 1, padding: '0 2px' }}
                      title="Remove assignment"
                    >
                      x
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
