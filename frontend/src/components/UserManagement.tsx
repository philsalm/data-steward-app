import { useState } from 'react';
import { Admin, Steward } from '../types';
import { useApi, apiPost, apiDelete } from '../hooks/useApi';

export default function UserManagement() {
  const { data: admins, loading: adminsLoading, refetch: refetchAdmins } = useApi<Admin[]>('/api/auth/admins');
  const { data: stewards, loading: stewardsLoading, refetch: refetchStewards } = useApi<Steward[]>('/api/auth/stewards');

  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newStewardEmail, setNewStewardEmail] = useState('');
  const [newStewardName, setNewStewardName] = useState('');
  const [message, setMessage] = useState<{ type: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function addAdmin(e: React.FormEvent) {
    e.preventDefault();
    if (!newAdminEmail.trim()) return;
    setBusy(true);
    try {
      await apiPost('/api/auth/admins', { email: newAdminEmail.trim() });
      setNewAdminEmail('');
      refetchAdmins();
      setMessage({ type: 'success', text: 'Admin added' });
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function removeAdmin(email: string) {
    if (!confirm(`Remove admin ${email}?`)) return;
    try {
      await apiDelete(`/api/auth/admins/${encodeURIComponent(email)}`);
      refetchAdmins();
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message });
    }
  }

  async function addSteward(e: React.FormEvent) {
    e.preventDefault();
    if (!newStewardEmail.trim()) return;
    setBusy(true);
    try {
      await apiPost('/api/auth/stewards', {
        email: newStewardEmail.trim(),
        display_name: newStewardName.trim() || newStewardEmail.trim(),
      });
      setNewStewardEmail('');
      setNewStewardName('');
      refetchStewards();
      setMessage({ type: 'success', text: 'Data Steward added' });
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function removeSteward(email: string) {
    if (!confirm(`Remove steward ${email}? This will also remove their catalog assignments.`)) return;
    try {
      await apiDelete(`/api/auth/stewards/${encodeURIComponent(email)}`);
      refetchStewards();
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

      {/* Admins */}
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">Administrators</h3>
        </div>
        <form onSubmit={addAdmin} className="form-row" style={{ marginBottom: 16 }}>
          <div className="form-group">
            <input
              className="form-input"
              placeholder="admin@example.com"
              value={newAdminEmail}
              onChange={e => setNewAdminEmail(e.target.value)}
              type="email"
            />
          </div>
          <button className="btn btn-primary" type="submit" disabled={busy}>Add Admin</button>
        </form>
        {adminsLoading ? (
          <div className="loading"><div className="spinner" /></div>
        ) : (
          <table className="data-table">
            <thead>
              <tr><th>Email</th><th>Added</th><th></th></tr>
            </thead>
            <tbody>
              {admins?.map(a => (
                <tr key={a.email}>
                  <td>{a.email}</td>
                  <td style={{ color: '#999', fontSize: 13 }}>{new Date(a.created_at).toLocaleDateString()}</td>
                  <td>
                    <button className="btn btn-danger btn-sm" onClick={() => removeAdmin(a.email)}>Remove</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Stewards */}
      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-header">
          <h3 className="card-title">Data Stewards</h3>
        </div>
        <form onSubmit={addSteward} style={{ marginBottom: 16 }}>
          <div className="form-row">
            <div className="form-group">
              <input
                className="form-input"
                placeholder="steward@example.com"
                value={newStewardEmail}
                onChange={e => setNewStewardEmail(e.target.value)}
                type="email"
              />
            </div>
            <div className="form-group">
              <input
                className="form-input"
                placeholder="Display Name (optional)"
                value={newStewardName}
                onChange={e => setNewStewardName(e.target.value)}
              />
            </div>
            <button className="btn btn-primary" type="submit" disabled={busy}>Add Steward</button>
          </div>
        </form>
        {stewardsLoading ? (
          <div className="loading"><div className="spinner" /></div>
        ) : (
          <table className="data-table">
            <thead>
              <tr><th>Email</th><th>Display Name</th><th>Added</th><th></th></tr>
            </thead>
            <tbody>
              {stewards?.length === 0 && (
                <tr><td colSpan={4} style={{ textAlign: 'center', color: '#999', padding: 24 }}>No data stewards added yet</td></tr>
              )}
              {stewards?.map(s => (
                <tr key={s.email}>
                  <td>{s.email}</td>
                  <td>{s.display_name}</td>
                  <td style={{ color: '#999', fontSize: 13 }}>{new Date(s.created_at).toLocaleDateString()}</td>
                  <td>
                    <button className="btn btn-danger btn-sm" onClick={() => removeSteward(s.email)}>Remove</button>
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
