// src/pages/PrintDetailPage.tsx
import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { StatusBadge } from '../components/StatusBadge';
import { PriorityBadge } from '../components/PriorityBadge';
import type { PrintRecord, PrintRevision } from '../types/database';

export function PrintDetailPage() {
  const { id } = useParams();
  const [print, setPrint] = useState<PrintRecord | null>(null);
  const [revisions, setRevisions] = useState<PrintRevision[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    let active = true;
    setLoading(true);
    setError(null);

    Promise.all([
      supabase.from('prints').select('*').eq('id', id).single(),
      supabase
        .from('print_revisions')
        .select('*')
        .eq('print_id', id)
        .order('created_at', { ascending: false }),
    ]).then(([pRes, rRes]) => {
      if (!active) return;
      if (pRes.error) {
        setError(pRes.error.message);
      } else if (rRes.error) {
        setError(rRes.error.message);
      }
      setPrint((pRes.data as PrintRecord) || null);
      setRevisions((rRes.data || []) as PrintRevision[]);
      setLoading(false);
    });

    return () => {
      active = false;
    };
  }, [id]);

  if (loading) {
    return <div className="text-xs font-mono text-rit-muted">Loading print...</div>;
  }
  if (error) {
    return (
      <div className="p-3 text-xs bg-red-950/60 border border-red-800 text-red-200 rounded-sm">
        {error}
      </div>
    );
  }
  if (!print) {
    return <div className="text-xs text-red-300">Print not found.</div>;
  }

  return (
    <div className="space-y-5">
      <Link
        to="/prints"
        className="inline-flex items-center gap-1.5 text-xs font-mono text-rit-muted hover:text-white"
      >
        <ArrowLeft className="w-3.5 h-3.5" /> Back to Prints
      </Link>

      <div className="panel p-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="font-mono text-lg font-bold text-white">{print.part_number}</div>
          <div className="text-sm text-rit-muted">{print.part_name}</div>
          <div className="text-xs font-mono text-rit-muted mt-2">
            Subsystem: {print.subsystem || '—'} · Material: {print.material || '—'} · Required Qty:{' '}
            {print.required_quantity}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <PriorityBadge priority={print.priority} />
          <StatusBadge status={print.status} />
        </div>
      </div>

      <div className="panel overflow-hidden">
        <div className="px-4 py-3 border-b border-rit-border text-xs font-mono uppercase font-semibold text-white">
          Revision History
        </div>
        <table className="w-full text-left text-xs">
          <thead className="table-header">
            <tr>
              <th className="px-3 py-2.5">Rev</th>
              <th className="px-3 py-2.5">Current</th>
              <th className="px-3 py-2.5">Change Notes</th>
              <th className="px-3 py-2.5 text-right">Drawing</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rit-border">
            {revisions.map((r) => (
              <tr key={r.id}>
                <td className="px-3 py-2.5 font-mono font-semibold text-white">
                  Rev {r.revision_code}
                </td>
                <td className="px-3 py-2.5 font-mono">{r.is_current ? 'ACTIVE' : '—'}</td>
                <td className="px-3 py-2.5 text-rit-muted">{r.change_notes || '—'}</td>
                <td className="px-3 py-2.5 text-right">
                  {r.google_drive_web_view_link ? (
                    <a
                      href={r.google_drive_web_view_link}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-secondary text-xs py-1 px-2"
                    >
                      Open PDF <ExternalLink className="w-3 h-3" />
                    </a>
                  ) : (
                    <span className="text-rit-muted">No link</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}