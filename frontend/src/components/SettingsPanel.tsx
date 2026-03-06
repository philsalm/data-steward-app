import { useState, useEffect } from 'react';
import { apiPost } from '../hooks/useApi';

interface Endpoint {
  name: string;
  state: string;
}

export default function SettingsPanel() {
  const [config, setConfig] = useState<Record<string, string>>({});
  const [endpoints, setEndpoints] = useState<Endpoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: string; text: string } | null>(null);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');

  useEffect(() => {
    loadConfig();
    loadEndpoints();
  }, []);

  async function loadConfig() {
    try {
      const res = await fetch('/api/config');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setConfig(await res.json());
    } catch (err: any) {
      setMessage({ type: 'error', text: `Failed to load config: ${err.message}` });
    } finally {
      setLoading(false);
    }
  }

  async function loadEndpoints() {
    try {
      const res = await fetch('/api/config/serving-endpoints');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setEndpoints(await res.json());
    } catch {}
  }

  function startEditing(key: string) {
    setEditingKey(key);
    setEditValue(config[key] || '');
  }

  async function saveConfig(key: string) {
    setSaving(key);
    try {
      await apiPost('/api/config', { key, value: editValue }, 'PUT');
      setConfig(prev => ({ ...prev, [key]: editValue }));
      setEditingKey(null);
      setMessage({ type: 'success', text: `${key} updated` });
    } catch (err: any) {
      setMessage({ type: 'error', text: `Failed to save: ${err.message}` });
    } finally {
      setSaving(null);
    }
  }

  async function setModel(name: string) {
    setSaving('model_endpoint');
    try {
      await apiPost('/api/config', { key: 'model_endpoint', value: name }, 'PUT');
      setConfig(prev => ({ ...prev, model_endpoint: name }));
      setMessage({ type: 'success', text: `Model set to ${name}` });
    } catch (err: any) {
      setMessage({ type: 'error', text: `Failed to save: ${err.message}` });
    } finally {
      setSaving(null);
    }
  }

  if (loading) return <div className="loading"><div className="spinner" /></div>;

  return (
    <div>
      {message && (
        <div className={`alert alert-${message.type}`}>
          {message.text}
          <button style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer' }} onClick={() => setMessage(null)}>×</button>
        </div>
      )}

      {/* Schema Tag */}
      <div className="card fade-in">
        <div className="card-header">
          <h3 className="card-title">Schema Tag</h3>
        </div>
        <p style={{ color: '#666', marginBottom: 12, fontSize: 14 }}>
          The Unity Catalog tag used to identify schemas for catalog scanning and description generation.
        </p>
        <div style={{ display: 'flex', gap: 8, maxWidth: 400 }}>
          <input
            className="form-input"
            value={editingKey === 'schema_tag' ? editValue : (config.schema_tag || '')}
            onChange={e => { setEditingKey('schema_tag'); setEditValue(e.target.value); }}
            onFocus={() => { if (editingKey !== 'schema_tag') { setEditingKey('schema_tag'); setEditValue(config.schema_tag || ''); } }}
            placeholder="e.g. nucleus"
          />
          {editingKey === 'schema_tag' && editValue !== (config.schema_tag || '') && (
            <button className="btn btn-primary btn-sm" onClick={() => saveConfig('schema_tag')} disabled={saving === 'schema_tag'}>
              {saving === 'schema_tag' ? '...' : 'Save'}
            </button>
          )}
        </div>
      </div>

      {/* Model Endpoint */}
      <div className="card fade-in">
        <div className="card-header">
          <h3 className="card-title">Model Serving Endpoint</h3>
        </div>
        <p style={{ color: '#666', marginBottom: 12, fontSize: 14 }}>
          Select the model serving endpoint used by <code>ai_query</code> for generating descriptions.
        </p>
        <select
          className="form-input"
          value={config.model_endpoint || ''}
          onChange={e => setModel(e.target.value)}
          disabled={saving === 'model_endpoint'}
          style={{ maxWidth: 480 }}
        >
          <option value="" disabled>Select a model endpoint...</option>
          {endpoints.map(ep => (
            <option key={ep.name} value={ep.name}>
              {ep.name}{ep.state === 'READY' ? ' ●' : ''}
            </option>
          ))}
        </select>
      </div>

      {/* Column Prompt */}
      <div className="card fade-in" style={{ marginTop: 16 }}>
        <div className="card-header">
          <h3 className="card-title">Column Description Prompt</h3>
          {editingKey !== 'column_prompt' && (
            <button className="btn btn-outline btn-sm" onClick={() => startEditing('column_prompt')}>Edit</button>
          )}
        </div>
        <p style={{ color: '#666', marginBottom: 8, fontSize: 13 }}>
          Use <code>{'{name}'}</code> for column name and <code>{'{parent}'}</code> for table name. These are substituted at query time.
        </p>
        {editingKey === 'column_prompt' ? (
          <>
            <textarea
              className="form-input"
              value={editValue}
              onChange={e => setEditValue(e.target.value)}
              rows={14}
              style={{ fontFamily: 'monospace', fontSize: 13 }}
            />
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button className="btn btn-primary btn-sm" onClick={() => saveConfig('column_prompt')} disabled={saving === 'column_prompt'}>
                {saving === 'column_prompt' ? 'Saving...' : 'Save'}
              </button>
              <button className="btn btn-outline btn-sm" onClick={() => setEditingKey(null)}>Cancel</button>
            </div>
          </>
        ) : (
          <pre style={{ background: '#f8f8f8', padding: 12, borderRadius: 6, fontSize: 12, whiteSpace: 'pre-wrap', maxHeight: 200, overflow: 'auto' }}>
            {config.column_prompt || 'Not configured'}
          </pre>
        )}
      </div>

      {/* Table Prompt */}
      <div className="card fade-in" style={{ marginTop: 16 }}>
        <div className="card-header">
          <h3 className="card-title">Table Description Prompt</h3>
          {editingKey !== 'table_prompt' && (
            <button className="btn btn-outline btn-sm" onClick={() => startEditing('table_prompt')}>Edit</button>
          )}
        </div>
        <p style={{ color: '#666', marginBottom: 8, fontSize: 13 }}>
          Use <code>{'{name}'}</code> for table name and <code>{'{schema_name}'}</code> for schema name.
        </p>
        {editingKey === 'table_prompt' ? (
          <>
            <textarea
              className="form-input"
              value={editValue}
              onChange={e => setEditValue(e.target.value)}
              rows={6}
              style={{ fontFamily: 'monospace', fontSize: 13 }}
            />
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button className="btn btn-primary btn-sm" onClick={() => saveConfig('table_prompt')} disabled={saving === 'table_prompt'}>
                {saving === 'table_prompt' ? 'Saving...' : 'Save'}
              </button>
              <button className="btn btn-outline btn-sm" onClick={() => setEditingKey(null)}>Cancel</button>
            </div>
          </>
        ) : (
          <pre style={{ background: '#f8f8f8', padding: 12, borderRadius: 6, fontSize: 12, whiteSpace: 'pre-wrap', maxHeight: 200, overflow: 'auto' }}>
            {config.table_prompt || 'Not configured'}
          </pre>
        )}
      </div>
    </div>
  );
}
