import { useState } from 'react';
import { useApi } from './hooks/useApi';
import { User } from './types';
import AdminDashboard from './pages/AdminDashboard';
import StewardDashboard from './pages/StewardDashboard';
import Navbar from './components/Navbar';

export default function App() {
  const { data: user, loading, error, refetch } = useApi<User>('/api/auth/me');
  const [activeRole, setActiveRole] = useState<'admin' | 'steward' | null>(null);

  if (loading) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', flexDirection: 'column', gap: 16 }}>
        <div className="spinner" />
        <p style={{ color: '#666' }}>Loading...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh' }}>
        <div className="card" style={{ maxWidth: 480, textAlign: 'center' }}>
          <h2 style={{ color: '#E8344E', marginBottom: 12 }}>Connection Error</h2>
          <p>{error}</p>
          <button className="btn btn-primary" onClick={refetch} style={{ marginTop: 16 }}>Retry</button>
        </div>
      </div>
    );
  }

  if (!user || !user.email) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh' }}>
        <div className="card" style={{ maxWidth: 480, textAlign: 'center' }}>
          <h2 style={{ color: 'var(--primary-dark)', marginBottom: 12 }}>No User Identity</h2>
          <p style={{ color: '#666' }}>
            Could not determine your identity. This app must be accessed through the Databricks Apps proxy.
          </p>
          {user?.error && <p className="alert alert-error" style={{ marginTop: 12 }}>{user.error}</p>}
        </div>
      </div>
    );
  }

  if (user.role === 'none') {
    return (
      <>
        <Navbar user={user} />
        <div className="container">
          <div className="card" style={{ textAlign: 'center', marginTop: 48 }}>
            <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="#999" strokeWidth="1.5" style={{ margin: '0 auto 16px' }}>
              <circle cx="12" cy="12" r="10"/>
              <path d="M12 8v4M12 16h.01"/>
            </svg>
            <h2 style={{ color: 'var(--primary-dark)', marginBottom: 8 }}>Access Pending</h2>
            <p style={{ color: '#666' }}>
              You are signed in as <strong>{user.email}</strong>, but you have not been assigned a role yet.
              Please contact an administrator to be added as a Data Steward.
            </p>
          </div>
        </div>
      </>
    );
  }

  const currentRole = activeRole || user.role;

  return (
    <>
      <Navbar user={user} currentRole={currentRole} onRoleChange={setActiveRole} />
      <div className="container fade-in">
        {currentRole === 'admin' ? (
          <AdminDashboard user={user} />
        ) : (
          <StewardDashboard user={user} viewAs="steward" />
        )}
      </div>
    </>
  );
}
