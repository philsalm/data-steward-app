import { useState, useRef, useEffect } from 'react';
import { User } from '../types';

interface NavbarProps {
  user: User;
  currentRole?: string;
  onRoleChange?: (role: 'admin' | 'steward') => void;
}

export default function Navbar({ user, currentRole, onRoleChange }: NavbarProps) {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const hasDualRole = user.roles && user.roles.includes('admin') && user.roles.includes('steward');
  const displayRole = currentRole || user.role;

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  return (
    <nav className="navbar">
      <div className="navbar-brand">
        <svg viewBox="0 0 32 32" fill="none">
          <rect width="32" height="32" rx="6" fill="rgba(255,255,255,0.2)"/>
          <path d="M8 10h16M8 16h16M8 22h12" stroke="white" strokeWidth="2" strokeLinecap="round"/>
          <circle cx="24" cy="22" r="3" fill="#FF3621"/>
        </svg>
        Data Dictionary Steward
      </div>
      <div className="navbar-right">
        <span className="navbar-user">{user.email}</span>
        {hasDualRole && onRoleChange ? (
          <div ref={dropdownRef} style={{ position: 'relative' }}>
            <button
              className="navbar-role navbar-role-clickable"
              onClick={() => setDropdownOpen(!dropdownOpen)}
            >
              {displayRole}
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ marginLeft: 4 }}>
                <polyline points="6 9 12 15 18 9"/>
              </svg>
            </button>
            {dropdownOpen && (
              <div className="role-dropdown">
                <button
                  className={`role-option ${displayRole === 'admin' ? 'active' : ''}`}
                  onClick={() => { onRoleChange('admin'); setDropdownOpen(false); }}
                >
                  Admin
                </button>
                <button
                  className={`role-option ${displayRole === 'steward' ? 'active' : ''}`}
                  onClick={() => { onRoleChange('steward'); setDropdownOpen(false); }}
                >
                  Data Steward
                </button>
              </div>
            )}
          </div>
        ) : (
          <span className="navbar-role">{user.role}</span>
        )}
      </div>
    </nav>
  );
}
