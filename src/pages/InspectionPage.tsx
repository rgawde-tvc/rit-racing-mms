// src/pages/InspectionPage.tsx
import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ClipboardCheck, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { queueRoleSlackMessage } from '../lib/slackQueue';
import { useAuth } from '../contexts/AuthContext';
import { PriorityBadge } from '../components/PriorityBadge';
import type {
  AssignmentRecord,
  FailureCategory,
  InspectionRecord,
  RemakeMode,
  UserProfile,
} from '../types/database';
import { FAILURE_CATEGORY_LABELS } from '../types/database';

async function safeNotifySlack(payload: Parameters<typeof queueRoleSlackMessage>[0]) {
  try {
    await queueRoleSlackMessage(payload);
  } catch (err) {
    console.warn('Slack notification queue warning:', err);
  }
}

export function InspectionPage() {
  const { profile } = useAuth();
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<'queue' | 'remakes' | 'history'>(
    searchParams.get('tab') === 'remakes' ? 'remakes' : 'queue'
  );

  const [queue, setQueue] = useState<AssignmentRecord[]>([]);
  const [inspections, setInspections] = useState<InspectionRecord[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selected, setSelected] = useState<AssignmentRecord | null>(null);
  const [passed, setPassed] = useState(0);
  const [failed, setFailed] = useState(0);
  const [category, setCategory] = useState<FailureCategory>('dimensional_issue');
  const [notes, setNotes] = useState('');

  const [remakeTarget, setRemakeTarget] = useState<InspectionRecord | null>(null);
  const [remakeMode, setRemakeMode] = useState<RemakeMode>('offered');
  const [reassignUserId, setReassignUserId] = useState('');
  const [deadlineHours, setDeadlineHours] = useState(24);
  const [remakeNotes, setRemakeNotes] = useState('');

  const loadData = async () => {
    setLoading(true);
    const [aRes, iRes, uRes] = await Promise.all([
      supabase
        .from('assignments')
        .select(
          '*, print:prints(*), revision:print_revisions(*), machinist:users!assignments_machinist_id_fkey(*)'
        )
        .gt('quantity_submitted', 0)
        .order('last_submitted_at', { ascending: true }),
      supabase
        .from('inspections')
        .select(
          '*, print:prints(*), revision:print_revisions(*), machinist:users!inspections_machinist_id_fkey(*), inspector:users!inspections_inspector_id_fkey(*)'
        )
        .order('inspected_at', { ascending: false })
        .limit(100),
      supabase.from('users').select('*').eq('is_active', true).order('full_name'),
    ]);

    const firstErr = aRes.error || iRes.error || uRes.error;
    if (firstErr) {
      setError(firstErr.message);
    }

    const awaiting = ((aRes.data || []) as AssignmentRecord[]).filter(
      (a) => a.quantity_submitted - a.quantity_accepted - a.quantity_rejected > 0
    );
    setQueue(awaiting);
    setInspections((iRes.data || []) as InspectionRecord[]);
    setUsers((uRes.data || []) as UserProfile[]);
    setLoading(false);
  };

  useEffect(() => {
    loadData();
  }, []);

  const openInspect = (a: AssignmentRecord) => {
    const awaiting = a.quantity_submitted - a.quantity_accepted - a.quantity_rejected;
    setSelected(a);
    setPassed(awaiting);
    setFailed(0);
    setCategory('dimensional_issue');
    setNotes('');
    setError(null);
  };

  const handleRecordInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setError(null);

    const awaiting = selected.quantity_submitted - selected.quantity_accepted - selected.quantity_rejected;
    const pQty = Number(passed);
    const fQty = Number(failed);

    if (pQty + fQty > awaiting) {
      setError(`Passed + Failed (${pQty + fQty}) cannot exceed awaiting quantity (${awaiting}).`);
      return;
    }

    const { error: err } = await supabase.rpc('record_inspection', {
      p_assignment_id: selected.id,
      p_quantity_passed: pQty,
      p_quantity_failed: fQty,
      p_failure_category: fQty > 0 ? category : null,
      p_notes: notes || null,
    });
    if (err) {
      setError(err.message);
      return;
    }

    const partLabel = `${selected.print?.part_number ?? 'Part'} (Rev ${
      selected.revision?.revision_code ?? '?'
    })`;
    const inspectorLabel = profile?.full_name || profile?.email || 'Inspector';
    const cleanNote = notes.trim();
    const noteSuffix = cleanNote ? ` — Notes: "${cleanNote}"` : '';
    const hasFailures = fQty > 0;

    await safeNotifySlack({
      eventType: 'inspection_recorded',
      machinistEmail: selected.machinist?.email ?? null,
      includeLead: false,
      messageText: `${partLabel} inspected by ${inspectorLabel}: Passed ${pQty}, Failed ${fQty}${
        hasFailures ? ` — Reason: ${FAILURE_CATEGORY_LABELS[category]}` : ''
      }${noteSuffix}.`,
    });

    setSelected(null);
    await loadData();
  };

  const handleCreateRemake = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!remakeTarget) return;
    setError(null);
    const { error: err } = await supabase.rpc('create_remake_decision', {
      p_inspection_id: remakeTarget.id,
      p_mode: remakeMode,
      p_target_machinist_id: remakeMode === 'reassigned' ? reassignUserId : null,
      p_deadline_hours: Number(deadlineHours),
      p_notes: remakeNotes || null,
    });
    if (err) {
      setError(err.message);
      return;
    }

    const targetMachinist =
      remakeMode === 'reassigned'
        ? users.find((u) => u.id === reassignUserId)
        : users.find((u) => u.id === remakeTarget.machinist_id);
    const cleanNote = remakeNotes.trim();
    const noteSuffix = cleanNote ? ` — Note: "${cleanNote}"` : '';

    await safeNotifySlack({
      eventType: 'remake_decision',
      machinistEmail: targetMachinist?.email ?? remakeTarget.machinist?.email ?? null,
      includeLead: false,
      messageText: `${remakeTarget.print?.part_number ?? 'Part'} remake (${remakeMode})${
        remakeMode === 'offered' ? ` — ${Number(deadlineHours)}h deadline` : ''
      }${noteSuffix}.`,
    });

    setRemakeTarget(null);
    await loadData();
  };

  const unresolvedFailures = inspections.filter(
    (i) => i.quantity_failed > i.remake_resolved_quantity
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-white">Part Inspection &amp; Remakes</h1>
          <p className="text-xs font-mono text-rit-muted">
            Partial acceptance, failure categorization, and remake decisions
          </p>
        </div>
        <div className="flex border border-rit-border rounded-sm overflow-hidden">
          {[
            { id: 'queue', label: `Awaiting (${queue.length})` },
            { id: 'remakes', label: `Remake Decisions (${unresolvedFailures.length})` },
            { id: 'history', label: `History (${inspections.length})` },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id as 'queue' | 'remakes' | 'history')}
              className={`px-3 py-1.5 text-xs font-mono uppercase ${
                tab === t.id
                  ? 'bg-rit-orange text-white'
                  : 'bg-rit-surface text-rit-muted hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="p-3 text-xs bg-red-950/60 border border-red-800 text-red-200 rounded-sm">
          {error}
        </div>
      )}

      {tab === 'queue' && (
        <div className="panel overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="table-header">
              <tr>
                <th className="px-3 py-2.5">Part / Rev</th>
                <th className="px-3 py-2.5">Machinist</th>
                <th className="px-3 py-2.5">Awaiting Qty</th>
                <th className="px-3 py-2.5">Priority</th>
                <th className="px-3 py-2.5">Submitted At</th>
                <th className="px-3 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rit-border">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-rit-muted font-mono">
                    Loading queue...
                  </td>
                </tr>
              ) : queue.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-rit-muted">
                    No submitted parts awaiting inspection.
                  </td>
                </tr>
              ) : (
                queue.map((a) => {
                  const awaiting =
                    a.quantity_submitted - a.quantity_accepted - a.quantity_rejected;
                  return (
                    <tr key={a.id} className="hover:bg-rit-surfaceAlt/50">
                      <td className="px-3 py-2.5">
                        <span className="font-mono font-semibold text-white">
                          {a.print?.part_number}
                        </span>{' '}
                        <span className="font-mono text-rit-muted">
                          Rev {a.revision?.revision_code}
                        </span>
                        <div className="text-rit-muted">{a.print?.part_name}</div>
                      </td>
                      <td className="px-3 py-2.5">{a.machinist?.full_name}</td>
                      <td className="px-3 py-2.5 font-mono text-amber-300 font-bold">
                        {awaiting}
                      </td>
                      <td className="px-3 py-2.5">
                        <PriorityBadge priority={a.priority} />
                      </td>
                      <td className="px-3 py-2.5 font-mono text-rit-muted">
                        {a.last_submitted_at ? new Date(a.last_submitted_at).toLocaleString() : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          onClick={() => openInspect(a)}
                          className="btn-primary text-xs py-1 px-2.5"
                        >
                          <ClipboardCheck className="w-3.5 h-3.5" /> Inspect
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'remakes' && (
        <div className="panel overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="table-header">
              <tr>
                <th className="px-3 py-2.5">Part / Rev</th>
                <th className="px-3 py-2.5">Original Machinist</th>
                <th className="px-3 py-2.5">Unresolved Failed Qty</th>
                <th className="px-3 py-2.5">Failure Category</th>
                <th className="px-3 py-2.5">Notes</th>
                <th className="px-3 py-2.5 text-right">Decision</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rit-border">
              {unresolvedFailures.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-rit-muted">
                    All failed quantities have been resolved.
                  </td>
                </tr>
              ) : (
                unresolvedFailures.map((insp) => (
                  <tr key={insp.id} className="hover:bg-rit-surfaceAlt/50">
                    <td className="px-3 py-2.5 font-mono">
                      {insp.print?.part_number}{' '}
                      <span className="text-rit-muted">Rev {insp.revision?.revision_code}</span>
                      <div className="font-sans text-rit-muted">{insp.print?.part_name}</div>
                    </td>
                    <td className="px-3 py-2.5">{insp.machinist?.full_name}</td>
                    <td className="px-3 py-2.5 font-mono text-red-400 font-bold">
                      {insp.quantity_failed - insp.remake_resolved_quantity}
                    </td>
                    <td className="px-3 py-2.5">
                      {insp.failure_category
                        ? FAILURE_CATEGORY_LABELS[insp.failure_category]
                        : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-rit-muted max-w-xs truncate">
                      {insp.notes || '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        onClick={() => {
                          setRemakeTarget(insp);
                          setRemakeMode('offered');
                          setReassignUserId('');
                          setDeadlineHours(24);
                          setRemakeNotes('');
                          setError(null);
                        }}
                        className="btn-primary text-xs py-1 px-2.5"
                      >
                        Resolve Remake
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'history' && (
        <div className="panel overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="table-header">
              <tr>
                <th className="px-3 py-2.5">Inspected At</th>
                <th className="px-3 py-2.5">Part / Rev</th>
                <th className="px-3 py-2.5">Machinist</th>
                <th className="px-3 py-2.5">Inspector</th>
                <th className="px-3 py-2.5">Pass / Fail</th>
                <th className="px-3 py-2.5">Category &amp; Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rit-border">
              {inspections.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-rit-muted">
                    No inspection records yet.
                  </td>
                </tr>
              ) : (
                inspections.map((insp) => (
                  <tr key={insp.id} className="hover:bg-rit-surfaceAlt/50">
                    <td className="px-3 py-2.5 font-mono text-rit-muted">
                      {new Date(insp.inspected_at).toLocaleString()}
                    </td>
                    <td className="px-3 py-2.5 font-mono">
                      {insp.print?.part_number}{' '}
                      <span className="text-rit-muted">Rev {insp.revision?.revision_code}</span>
                    </td>
                    <td className="px-3 py-2.5">{insp.machinist?.full_name}</td>
                    <td className="px-3 py-2.5">{insp.inspector?.full_name}</td>
                    <td className="px-3 py-2.5 font-mono">
                      <span className="text-emerald-400">{insp.quantity_passed}</span> /{' '}
                      <span className="text-red-400">{insp.quantity_failed}</span>
                    </td>
                    <td className="px-3 py-2.5 text-rit-muted">
                      {insp.failure_category && (
                        <span className="text-red-300 font-mono mr-2">
                          [{FAILURE_CATEGORY_LABELS[insp.failure_category]}]
                        </span>
                      )}
                      {insp.notes || '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <form onSubmit={handleRecordInspection} className="panel w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-mono font-bold text-sm uppercase text-white">
                Record Part Inspection
              </h2>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="text-rit-muted hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs font-mono text-rit-muted">
              {selected.print?.part_number} (Rev {selected.revision?.revision_code}) ·{' '}
              {selected.machinist?.full_name} · Awaiting:{' '}
              {selected.quantity_submitted - selected.quantity_accepted - selected.quantity_rejected}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
                  Passed Qty
                </label>
                <input
                  type="number"
                  min={0}
                  max={
                    selected.quantity_submitted -
                    selected.quantity_accepted -
                    selected.quantity_rejected
                  }
                  required
                  className="input-field text-xs font-mono"
                  value={passed}
                  onChange={(e) => setPassed(Number(e.target.value))}
                />
              </div>
              <div>
                <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
                  Failed Qty
                </label>
                <input
                  type="number"
                  min={0}
                  max={
                    selected.quantity_submitted -
                    selected.quantity_accepted -
                    selected.quantity_rejected
                  }
                  required
                  className="input-field text-xs font-mono"
                  value={failed}
                  onChange={(e) => setFailed(Number(e.target.value))}
                />
              </div>
            </div>
            {failed > 0 && (
              <div>
                <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
                  Failure Category *
                </label>
                <select
                  className="input-field text-xs"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as FailureCategory)}
                >
                  {Object.entries(FAILURE_CATEGORY_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
                Inspection Notes
              </label>
              <textarea
                rows={2}
                className="input-field text-xs"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="btn-secondary text-xs"
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary text-xs">
                Save Inspection
              </button>
            </div>
          </form>
        </div>
      )}

      {remakeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <form onSubmit={handleCreateRemake} className="panel w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-mono font-bold text-sm uppercase text-white">Remake Decision</h2>
              <button
                type="button"
                onClick={() => setRemakeTarget(null)}
                className="text-rit-muted hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs font-mono text-rit-muted">
              {remakeTarget.print?.part_number} · Failed Qty to Resolve:{' '}
              {remakeTarget.quantity_failed - remakeTarget.remake_resolved_quantity}
            </div>
            <div>
              <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
                Resolution Mode
              </label>
              <select
                className="input-field text-xs"
                value={remakeMode}
                onChange={(e) => setRemakeMode(e.target.value as RemakeMode)}
              >
                <option value="offered">Offer Remake to Original Machinist</option>
                <option value="reassigned">Reassign to Another Machinist</option>
                <option value="returned_to_pool">Return Quantity to Print Pool</option>
              </select>
            </div>
            {remakeMode === 'reassigned' && (
              <div>
                <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
                  Target Machinist *
                </label>
                <select
                  required
                  className="input-field text-xs"
                  value={reassignUserId}
                  onChange={(e) => setReassignUserId(e.target.value)}
                >
                  <option value="">Select machinist...</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.full_name} ({u.role})
                    </option>
                  ))}
                </select>
              </div>
            )}
            {remakeMode === 'offered' && (
              <div>
                <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
                  Response Deadline (Hours)
                </label>
                <input
                  type="number"
                  min={1}
                  max={168}
                  className="input-field text-xs font-mono"
                  value={deadlineHours}
                  onChange={(e) => setDeadlineHours(Number(e.target.value))}
                />
              </div>
            )}
            <div>
              <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
                Notes
              </label>
              <textarea
                rows={2}
                className="input-field text-xs"
                value={remakeNotes}
                onChange={(e) => setRemakeNotes(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRemakeTarget(null)}
                className="btn-secondary text-xs"
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary text-xs">
                Confirm Decision
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}