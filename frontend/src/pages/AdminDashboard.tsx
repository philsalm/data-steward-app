import { useState } from 'react';
import { User } from '../types';
import { useApi } from '../hooks/useApi';
import UserManagement from '../components/UserManagement';
import CatalogManagement from '../components/CatalogManagement';
import AssignmentManagement from '../components/AssignmentManagement';
import ReviewChanges from '../components/ReviewChanges';
import GenerateDescriptions from '../components/GenerateDescriptions';
import SettingsPanel from '../components/SettingsPanel';

interface Props {
  user: User;
}

type Tab = 'catalogs' | 'users' | 'assignments' | 'review' | 'generate' | 'settings';

export default function AdminDashboard({ user }: Props) {
  const [activeTab, setActiveTab] = useState<Tab>('catalogs');
  const { data: pendingData, refetch: refetchPending } = useApi<{ count: number }>('/api/changes/pending-count');
  const pendingCount = pendingData?.count || 0;

  return (
    <div>
      <div className="tabs">
        <button
          className={`tab ${activeTab === 'catalogs' ? 'active' : ''}`}
          onClick={() => setActiveTab('catalogs')}
        >
          Catalogs
        </button>
        <button
          className={`tab ${activeTab === 'users' ? 'active' : ''}`}
          onClick={() => setActiveTab('users')}
        >
          Users
        </button>
        <button
          className={`tab ${activeTab === 'assignments' ? 'active' : ''}`}
          onClick={() => setActiveTab('assignments')}
        >
          Assignments
        </button>
        <button
          className={`tab ${activeTab === 'generate' ? 'active' : ''}`}
          onClick={() => setActiveTab('generate')}
        >
          Generate Descriptions
        </button>
        <button
          className={`tab ${activeTab === 'review' ? 'active' : ''}`}
          onClick={() => setActiveTab('review')}
        >
          Review Changes
          {pendingCount > 0 && <span className="badge">{pendingCount}</span>}
        </button>
        <button
          className={`tab ${activeTab === 'settings' ? 'active' : ''}`}
          onClick={() => setActiveTab('settings')}
        >
          Settings
        </button>
      </div>

      {activeTab === 'catalogs' && <CatalogManagement />}
      {activeTab === 'users' && <UserManagement />}
      {activeTab === 'assignments' && <AssignmentManagement />}
      {activeTab === 'generate' && <GenerateDescriptions />}
      {activeTab === 'review' && <ReviewChanges onReview={refetchPending} />}
      {activeTab === 'settings' && <SettingsPanel />}
    </div>
  );
}
