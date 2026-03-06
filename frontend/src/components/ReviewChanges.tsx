import { useState } from 'react';
import { StagedChange } from '../types';
import { useApi, apiPost } from '../hooks/useApi';

interface Props {
  onReview: () => void;
}

export default function ReviewChanges({ onReview }: Props) {
  const { data: changes, loading, refetch } = useApi<StagedChange[]>('/api/changes?status=pending');
  const [reviewingId, setReviewingId] = useState<number | null>(null);
  const [message, setMessage] = useState<{ type: string; text: string } | null>(null);
  const [viewHistory, setViewHistory] = useState(false);
  const { data: historyChanges, loading: histLoading, refetch: refetchHistory } = useApi<StagedChange[]>(
    '/api/changes?status=accepted'
  );

  async function reviewChange(id: number, action: 'accept' | 'reject') {
    setReviewingId(id);
    try {
      await apiPost(`/api/changes/${id}/review`, { action });
      setMessage({
        type: 'success',
        text: `Change ${action === 'accept' ? 'accepted and applied to data_dict' : 'rejected'}`,
      });
      refetch();
      refetchHistory();
      onReview();
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message });
    } finally {
      setReviewingId(null);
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
          <h3 className="card-title">
            Pending Changes
            {changes && changes.length > 0 && (
              <span style={{ marginLeft: 8, fontSize: 14, fontWeight: 400, color: '#999' }}>({changes.length})</span>
            )}
          </h3>
          <button
            className={`btn btn-sm ${viewHistory ? 'btn-primary' : 'btn-outline'}`}
            onClick={() => setViewHistory(!viewHistory)}
          >
            {viewHistory ? 'Show Pending' : 'View History'}
          </button>
        </div>

        {!viewHistory ? (
          loading ? (
            <div className="loading"><div className="spinner" /></div>
          ) : !changes || changes.length === 0 ? (
            <div className="empty-state">
              <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="#ccc" strokeWidth="1.5">
                <path d="M9 12l2 2 4-4"/>
                <circle cx="12" cy="12" r="10"/>
              </svg>
              <p>No pending changes to review</p>
            </div>
          ) : (
            <div>
              {changes.map(c => (
                <div key={c.id} className="fade-in" style={{
                  border: '1px solid var(--border)',
                  borderRadius: 'var(--radius)',
                  padding: 16,
                  marginBottom: 12,
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                    <span className={`tag tag-${c.item_type}`}>{c.item_type}</span>
                    <strong style={{ fontSize: 15 }}>{c.item_name}</strong>
                    <span style={{ color: '#999', fontSize: 13 }}>in {c.catalog_name}.{c.schema_name}</span>
                    {c.item_type === 'column' && (
                      <span style={{ color: '#999', fontSize: 13 }}>(parent: {c.parent})</span>
                    )}
                  </div>
                  <div style={{ fontSize: 13, color: '#999', marginBottom: 8 }}>
                    Proposed by <strong>{c.steward_email}</strong> on {new Date(c.created_at).toLocaleString()}
                  </div>
                  <div className="diff-block">
                    <div className="diff-old">
                      <div className="diff-label">Current</div>
                      {c.current_description || <em style={{ color: '#999' }}>Empty</em>}
                    </div>
                    <div className="diff-new">
                      <div className="diff-label">Proposed</div>
                      {c.proposed_description}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 12, justifyContent: 'flex-end' }}>
                    <button
                      className="btn btn-danger btn-sm"
                      onClick={() => reviewChange(c.id, 'reject')}
                      disabled={reviewingId === c.id}
                    >
                      Reject
                    </button>
                    <button
                      className="btn btn-success btn-sm"
                      onClick={() => reviewChange(c.id, 'accept')}
                      disabled={reviewingId === c.id}
                    >
                      {reviewingId === c.id ? 'Processing...' : 'Accept & Apply'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )
        ) : (
          histLoading ? (
            <div className="loading"><div className="spinner" /></div>
          ) : !historyChanges || historyChanges.length === 0 ? (
            <div className="empty-state"><p>No reviewed changes yet</p></div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Type</th>
                  <th>Catalog</th>
                  <th>Steward</th>
                  <th>Status</th>
                  <th>Reviewed</th>
                </tr>
              </thead>
              <tbody>
                {historyChanges.map(c => (
                  <tr key={c.id}>
                    <td><strong>{c.item_name}</strong></td>
                    <td><span className={`tag tag-${c.item_type}`}>{c.item_type}</span></td>
                    <td>{c.catalog_name}</td>
                    <td>{c.steward_email}</td>
                    <td><span className={`tag tag-${c.status}`}>{c.status}</span></td>
                    <td style={{ color: '#999', fontSize: 13 }}>{c.reviewed_at ? new Date(c.reviewed_at).toLocaleString() : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}
      </div>
    </div>
  );
}
