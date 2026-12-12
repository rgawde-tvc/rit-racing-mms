import React from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import {
  BarChart3, ClipboardCheck, FileText, LayoutDashboard,
  LogOut, Settings, Wrench,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

export function Layout() {
  const { profile, isInspector, signOut } = useAuth();

  const navItems = [
    { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
    { to: '/prints', label: 'Prints', icon: FileText },
    { to: '/assignments', label: 'Assignments', icon: Wrench },
    ...(isInspector ? [{ to: '/inspection', label: 'Inspection', icon: ClipboardCheck }] : []),
    { to: '/analytics', label: 'Analytics', icon: BarChart3 },
    { to: '/settings', label: 'Settings', icon: Settings },
  ];

  return (
    <div className="min-h-screen bg-rit-bg text-rit-text flex flex-col">
      <header className="border-b border-rit-border bg-rit-surface px-4 py-2.5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-sm bg-rit-orange" />
            <span className="font-mono font-bold text-sm tracking-wide text-white">RIT RACING MMS</span>
          </div>
          <nav className="flex items-center gap-1">
            {navItems.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  `inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono uppercase rounded-sm transition-colors ${
                    isActive
                      ? 'bg-rit-orange text-white'
                      : 'text-rit-muted hover:text-white hover:bg-rit-surfaceAlt'
                  }`
                }
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </NavLink>
            ))}
          </nav>
        </div>
        <div className="flex items-center gap-3">
          {profile && (
            <div className="text-right hidden sm:block">
              <div className="text-xs font-medium text-white">{profile.full_name}</div>
              <div className="text-[10px] font-mono uppercase text-rit-muted">{profile.role.replace('_', ' ')}</div>
            </div>
          )}
          <button onClick={signOut} className="btn-secondary text-xs py-1 px-2" title="Sign Out">
            <LogOut className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}
