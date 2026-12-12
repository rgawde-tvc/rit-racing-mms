// src/pages/DashboardPage.tsx
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { StatusBadge } from '../components/StatusBadge';
import { PriorityBadge } from '../components/PriorityBadge';
import type { AssignmentRecord } from '../types/database';

export function DashboardPage() {
  const [assignments, setAssignments] = useState<AssignmentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    supabase
      .from('assignments')
      .select(
        '*, print:prints(*), revision:print_revisions(*), machinist:users!assignments_machinist_id_fkey(*)'
      )
      .in('status', ['assigned', 'in_progress', 'awaiting_inspection', 'remake_required'])
      .order('created_at', { ascending: false })
      .then(({ data, error: err }) => {
        if (!active) return;
        if (err) {
          setError(err.message);
        } else {
          setAssignments((data || []) as AssignmentRecord[]);
        }
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const activeCount = assignments.filter((a) =>
    ['assigned', 'in_progress', 'remake_required'].includes(a.status)
  ).length;
  const awaitingCount = assignments.filter(
    (a) => a.quantity_submitted - a.quantity_accepted - a.quantity_rejected > 0
  ).length;
  const overdueCount = assignments.filter((a) => a.is_overdue).length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-semibold text-white">Shop Floor Dashboard</h1>
        <p className="text-xs font-mono text-rit-muted">
          Live manufacturing workload, inspection queue, and overdue alerts
        </p>
      </div>

      {error && (
        <div className="p-3 text-xs bg-red-950/60 border border-red-800 text-red-200 rounded-sm">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Link to="/assignments" className="panel p-4 hover:border-rit-orange transition-colors">
          <div className="text-[11px] font-mono uppercase text-rit-muted">Active Assignments</div>
          <div className="text-2xl font-mono font-bold text-white mt-1">{activeCount}</div>
        </Link>
        <Link to="/inspection" className="panel p-4 hover:border-rit-orange transition-colors">
          <div className="text-[11px] font-mono uppercase text-rit-muted">Awaiting Inspection</div>
          <div className="text-2xl font-mono font-bold text-amber-300 mt-1">{awaitingCount}</div>
        </Link>
        <Link
          to="/assignments?filter=overdue"
          className="panel p-4 hover:border-rit-orange transition-colors"
        >
          <div className="text-[11px] font-mono uppercase text-rit-muted">Overdue (&gt;3 Days)</div>
          <div className="text-2xl font-mono font-bold text-red-400 mt-1">{overdueCount}</div>
        </Link>
      </div>

      <div className="panel overflow-hidden">
        <div className="px-4 py-3 border-b border-rit-border flex items-center justify-between">
          <h2 className="text-xs font-mono uppercase font-semibold text-white">
            Open Shop Floor Queue
          </h2>
          <Link to="/assignments" className="text-xs font-mono text-rit-orange hover:underline">
            View all
          </Link>
        </div>
        <table className="w-full text-left text-xs">
          <thead className="table-header">
            <tr>
              <th className="px-3 py-2.5">Part / Rev</th>
              <th className="px-3 py-2.5">Machinist</th>
              <th className="px-3 py-2.5">Qty</th>
              <th className="px-3 py-2.5">Priority</th>
              <th className="px-3 py-2.5">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rit-border">
            {loading ? (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-rit-muted font-mono">
                  Loading...
                </td>
              </tr>
            ) : assignments.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-rit-muted">
                  No open assignments.
                </td>
              </tr>
            ) : (
              assignments.slice(0, 12).map((a) => (
                <tr key={a.id} className="hover:bg-rit-surfaceAlt/50">
                  <td className="px-3 py-2.5">
                    <Link
                      to={`/prints/${a.print_id}`}
                      className="font-mono font-semibold text-white hover:text-rit-orange"
                    >
                      {a.print?.part_number}
                    </Link>
                    <span className="ml-1.5 font-mono text-rit-muted">
                      Rev {a.revision?.revision_code}
                    </span>
                  </td>
                  <td className="px-3 py-2.5">{a.machinist?.full_name}</td>
                  <td className="px-3 py-2.5 font-mono">
                    {a.quantity_accepted} / {a.assigned_quantity}
                  </td>
                  <td className="px-3 py-2.5">
                    <PriorityBadge priority={a.priority} />
                  </td>
                  <td className="px-3 py-2.5">
                    <StatusBadge status={a.status} overdue={a.is_overdue} />
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}