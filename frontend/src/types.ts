export interface User {
  email: string;
  role: 'admin' | 'steward' | 'none' | 'unknown';
  roles?: string[];
  first_login?: boolean;
  pending_changes?: number;
  error?: string;
}

export interface Admin {
  email: string;
  created_at: string;
}

export interface Steward {
  email: string;
  display_name: string;
  created_at: string;
}

export interface Catalog {
  catalog_name: string;
  discovered_at: string;
}

export interface Assignment {
  id: number;
  steward_email: string;
  display_name: string;
  catalog_name: string;
  created_at: string;
}

export interface DataDictEntry {
  name: string;
  type: string;
  parent: string;
  schema_name: string;
  description: string;
}

export interface StagedChange {
  id: number;
  catalog_name: string;
  schema_name: string;
  item_name: string;
  item_type: string;
  parent: string;
  current_description: string;
  proposed_description: string;
  steward_email: string;
  status: string;
  created_at: string;
  reviewed_at: string | null;
}
