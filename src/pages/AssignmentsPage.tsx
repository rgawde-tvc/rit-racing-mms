// src/pages/AssignmentsPage.tsx
import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ExternalLink, Plus, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { queueRoleSlackMessage } from '../lib/slackQueue';
import { useAuth } from '../contexts/AuthContext';
import { StatusBadge } from '../components/StatusBadge';
import { PriorityBadge } from '../components/PriorityBadge';
import type {
  AssignmentRecord,
  PriorityLevel,
  PrintQuantitySummary,
  PrintRecord,
  UserProfile,
} from '../types/database';

async function safeNotifySlack(payload: Parameters<typeof queueRoleSlackMessage>[0]) {
  try {
    await queueRoleSlackMessage(payload);
  } catch (err) {
    console.warn('Slack notification queue warning:', err);
  }
}

export function AssignmentsPage() {
  const { profile, isFabLead } = useAuth();
  const [searchParams] = useSearchParams();
  const highlightId = searchParams.get('highlight');
  const initialFilter = searchParams.get('filter') || 'all';
  const initialStatus = searchParams.get('status') || 'all';

  const [assignments, setAssignments] = useState<AssignmentRecord[]>([]);
  const [prints, setPrints] = useState<PrintRecord[]>([]);
  const [qtyMap, setQtyMap] = useState<Record<string, PrintQuantitySummary>>({});
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState(initialStatus);
  const [overdueOnly, setOverdueOnly] = useState(initialFilter === 'overdue');

  const [claimingPrintId, setClaimingPrintId] = useState<string | null>(null);
  const [claimQtyByPrint, setClaimQtyByPrint] = useState<Record<string, number>>({});

  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState({
    print_id: '',
    machinist_id: '',
    quantity: 1,
    priority: 'normal' as PriorityLevel,
    due_date: '',
    notes: '',
    override_eligibility: false,
  });
  const [selectedEligibility, setSelectedEligibility] = useState<{
    eligible: boolean;
    reasons: string[];
  } | null>(null);

  const [activeModal, setActiveModal] = useState<{
    mode: 'progress' | 'submit';
    assignment: AssignmentRecord;
  } | null>(null);
  const [modalQty, setModalQty] = useState(1);
  const [modalNotes, setModalNotes] = useState('');

  const loadData = async () => {
    setLoading(true);
    const [aRes, pRes, qRes, uRes] = await Promise.all([
      supabase
        .from('assignments')
        .select(
          '*, print:prints(*), revision:print_revisions(*), machinist:users!assignments_machinist_id_fkey(*)'
        )
        .order('created_at', { ascending: false }),
      supabase
        .from('prints')
        .select('*')
        .in('status', ['approved', 'in_progress'])
        .order('part_number'),
      supabase.from('print_quantity_summary').select('*'),
      supabase.from('users').select('*').eq('is_active', true).order('full_name'),
    ]);

    const firstErr = aRes.error || pRes.error || qRes.error || uRes.error;
    if (firstErr) {
      setError(firstErr.message);
    }

    const map: Record<string, PrintQuantitySummary> = {};
    for (const q of (qRes.data || []) as PrintQuantitySummary[]) map[q.print_id] = q;
    setAssignments((aRes.data || []) as AssignmentRecord[]);
    setPrints((pRes.data || []) as PrintRecord[]);
    setQtyMap(map);
    setUsers((uRes.data || []) as UserProfile[]);
    setLoading(false);
  };

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    if (!createForm.machinist_id) {
      setSelectedEligibility(null);
      return;
    }
    supabase
      .rpc('check_machinist_eligibility', { p_machinist_id: createForm.machinist_id })
      .then(({ data, error: rpcErr }) => {
        if (rpcErr || !data || typeof data !== 'object') {
          setSelectedEligibility(null);
          return;
        }
        const raw = data as { eligible?: unknown; reasons?: unknown };
        setSelectedEligibility({
          eligible: Boolean(raw.eligible),
          reasons: Array.isArray(raw.reasons) ? raw.reasons.map(String) : [],
        });
      });
  }, [createForm.machinist_id]);

  const activeWorkloadCount = assignments.filter(
    (a) =>
      a.machinist_id === profile?.id &&
      ['assigned', 'in_progress', 'awaiting_inspection'].includes(a.status)
  ).length;

  const maxActive = profile?.max_active_assignments ?? 3;
  const canUseSelfClaim =
    Boolean(profile?.is_active) &&
    ['machinist', 'fab_lead', 'admin'].includes(profile?.role || '') &&
    activeWorkloadCount < maxActive;

  const claimablePrints = prints.filter((p) => {
    const avail = qtyMap[p.id]?.available_quantity ?? 0;
    return Boolean(p.current_revision_id) && avail > 0;
  });

  const handleClaimPrint = async (printId: string) => {
    const maxAvail = qtyMap[printId]?.available_quantity ?? 1;
    const requestedQty = Math.min(Math.max(claimQtyByPrint[printId] ?? 1, 1), maxAvail);

    setError(null);
    setClaimingPrintId(printId);
    const { error: err } = await supabase.rpc('claim_assignment', {
      p_print_id: printId,
      p_quantity: requestedQty,
      p_notes: null,
    });
    setClaimingPrintId(null);

    if (err) {
      setError(err.message);
      return;
    }

    const claimedPrint = prints.find((p) => p.id === printId);
    await safeNotifySlack({
      eventType: 'part_claimed',
      machinistEmail: profile?.email ?? null,
      includeLead: true,
      messageText: `${profile?.full_name || profile?.email || 'Machinist'} claimed ${requestedQty}x ${
        claimedPrint?.part_number ?? 'Print'
      }.`,
    });

    await loadData();
  };

  const handleCreateAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const { error: err } = await supabase.rpc('create_assignment', {
      p_print_id: createForm.print_id,
      p_machinist_id: createForm.machinist_id,
      p_quantity: Number(createForm.quantity),
      p_priority: createForm.priority,
      p_due_date: createForm.due_date ? new Date(createForm.due_date).toISOString() : null,
      p_notes: createForm.notes || null,
      p_override_eligibility: createForm.override_eligibility,
    });
    if (err) {
      setError(err.message);
      return;
    }

    const assignedMachinist = users.find((u) => u.id === createForm.machinist_id);
    const assignedPrint = prints.find((p) => p.id === createForm.print_id);
    const cleanNote = createForm.notes.trim();
    const noteSuffix = cleanNote ? ` — Note: "${cleanNote}"` : '';

    await safeNotifySlack({
      eventType: 'part_assigned',
      machinistEmail: assignedMachinist?.email ?? null,
      includeLead: false,
      messageText: `Assigned ${Number(createForm.quantity)}x ${
        assignedPrint?.part_number ?? 'Print'
      } [${createForm.priority.toUpperCase()}]${noteSuffix}.`,
    });

    setShowCreate(false);
    setCreateForm({
      print_id: '',
      machinist_id: '',
      quantity: 1,
      priority: 'normal',
      due_date: '',
      notes: '',
      override_eligibility: false,
    });
    await loadData();
  };

  const handleStart = async (id: string) => {
    setError(null);
    const { error: err } = await supabase.rpc('start_assignment', { p_assignment_id: id });
    if (err) {
      setError(err.message);
      return;
    }

    const started = assignments.find((a) => a.id === id);
    await safeNotifySlack({
      eventType: 'assignment_started',
      machinistEmail: started?.machinist?.email ?? profile?.email ?? null,
      includeLead: true,
      messageText: `${
        started?.machinist?.full_name || profile?.email || 'Machinist'
      } started ${started?.print?.part_number ?? 'Part'} (Rev ${
        started?.revision?.revision_code ?? '?'
      }).`,
    });

    await loadData();
  };

  const handleModalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeModal) return;
    setError(null);

    const remaining = activeModal.assignment.assigned_quantity - activeModal.assignment.quantity_submitted;
    if (Number(modalQty) > remaining) {
      setError(`Quantity cannot exceed remaining unsubmitted quantity (${remaining}).`);
      return;
    }

    const rpc =
      activeModal.mode === 'progress' ? 'update_assignment_progress' : 'submit_assignment_parts';
    const args =
      activeModal.mode === 'progress'
        ? {
            p_assignment_id: activeModal.assignment.id,
            p_quantity_completed_unsubmitted: Number(modalQty),
            p_notes: modalNotes || null,
          }
        : {
            p_assignment_id: activeModal.assignment.id,
            p_quantity: Number(modalQty),
            p_notes: modalNotes || null,
          };

    const { error: err } = await supabase.rpc(rpc, args);
    if (err) {
      setError(err.message);
      return;
    }

    const partLabel = `${activeModal.assignment.print?.part_number ?? 'Part'} (Rev ${
      activeModal.assignment.revision?.revision_code ?? '?'
    })`;
    const machinistLabel =
      activeModal.assignment.machinist?.full_name || profile?.email || 'Machinist';
    const cleanNote = modalNotes.trim();
    const noteSuffix = cleanNote ? ` — Note: "${cleanNote}"` : '';

    if (activeModal.mode === 'progress') {
      await safeNotifySlack({
        eventType: 'progress_updated',
        machinistEmail: activeModal.assignment.machinist?.email ?? profile?.email ?? null,
        includeLead: true,
        messageText: `${machinistLabel} — ${partLabel}: ${Number(
          modalQty
        )} completed (unsubmitted)${noteSuffix}.`,
      });
    } else {
      await safeNotifySlack({
        eventType: 'parts_submitted',
        machinistEmail: activeModal.assignment.machinist?.email ?? profile?.email ?? null,
        includeLead: true,
        messageText: `${machinistLabel} — ${partLabel}: ${Number(
          modalQty
        )} submitted for inspection${noteSuffix}.`,
      });
    }

    setActiveModal(null);
    await loadData();
  };

  const handleWithdraw = async (id: string) => {
    const reason = window.prompt('Enter reason for withdrawing this assignment:');
    if (reason === null) return;
    setError(null);
    const { error: err } = await supabase.rpc('withdraw_assignment', {
      p_assignment_id: id,
      p_reason: reason || 'Withdrawn by Fab Lead',
    });
    if (err) {
      setError(err.message);
      return;
    }

    await loadData();
  };

  const handlePriorityChange = async (id: string, priority: PriorityLevel) => {
    setError(null);
    const { error: err } = await supabase.rpc('update_priority', {
      p_entity_type: 'assignment',
      p_entity_id: id,
      p_priority: priority,
    });
    if (err) {
      setError(err.message);
      return;
    }
    await loadData();
  };

  const filtered = assignments.filter((a) => {
    if (overdueOnly && !a.is_overdue) return false;
    if (statusFilter !== 'all' && a.status !== statusFilter) return false;
    return true;
  });

  const selectedPrintQty = createForm.print_id ? qtyMap[createForm.print_id] : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-white">Assignments</h1>
          <p className="text-xs font-mono text-rit-muted">
            Self-claim open prints, split assignments, machinist progress, submissions, and priority control
          </p>
        </div>
        {isFabLead && (
          <button onClick={() => setShowCreate(true)} className="btn-primary text-xs">
            <Plus className="w-3.5 h-3.5" /> Assign Parts
          </button>
        )}
      </div>

      {error && (
        <div className="p-3 text-xs bg-red-950/60 border border-red-800 text-red-200 rounded-sm">
          {error}
        </div>
      )}

      {canUseSelfClaim && (
        <div className="panel overflow-hidden">
          <div className="px-4 py-3 border-b border-rit-border flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-mono uppercase font-semibold text-white">
                Claimable Prints (Available to Take)
              </h2>
              <p className="text-[11px] font-mono text-rit-muted">
                Active workload: {activeWorkloadCount} / {maxActive} · Requires active revision &amp; available quantity
              </p>
            </div>
          </div>

          {claimablePrints.length === 0 ? (
            <div className="px-4 py-5 text-xs text-rit-muted font-mono">
              No prints currently have an active revision and available quantity to claim.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="table-header">
                  <tr>
                    <th className="px-3 py-2.5">Part / Rev</th>
                    <th className="px-3 py-2.5">Subsystem / Material</th>
                    <th className="px-3 py-2.5">Available</th>
                    <th className="px-3 py-2.5">Priority</th>
                    <th className="px-3 py-2.5 text-right">Claim</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-rit-border">
                  {claimablePrints.map((p) => {
                    const avail = qtyMap[p.id]?.available_quantity ?? 0;
                    const qtyVal = claimQtyByPrint[p.id] ?? 1;
                    return (
                      <tr key={p.id} className="hover:bg-rit-surfaceAlt/50">
                        <td className="px-3 py-2.5">
                          <Link
                            to={`/prints/${p.id}`}
                            className="font-mono font-semibold text-white hover:text-rit-orange"
                          >
                            {p.part_number}
                          </Link>
                          <div className="text-rit-muted">{p.part_name}</div>
                        </td>
                        <td className="px-3 py-2.5 text-rit-muted">
                          {[p.subsystem, p.material].filter(Boolean).join(' · ') || '—'}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-emerald-400 font-semibold">
                          {avail}
                        </td>
                        <td className="px-3 py-2.5">
                          <PriorityBadge priority={p.priority} />
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-2">
                          <input
                            type="number"
                            min={1}
                            max={avail}
                            value={qtyVal}
                            onChange={(e) =>
                              setClaimQtyByPrint((prev) => ({
                                ...prev,
                                [p.id]: Number(e.target.value),
                              }))
                            }
                            className="input-field w-16 py-1 px-2 text-xs font-mono inline-block"
                          />
                          <button
                            type="button"
                            disabled={claimingPrintId === p.id}
                            onClick={() => handleClaimPrint(p.id)}
                            className="btn-primary text-xs py-1 px-2.5"
                          >
                            {claimingPrintId === p.id ? 'Claiming...' : 'Claim'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="panel p-3 flex flex-wrap items-center gap-3">
        <select
          className="input-field w-auto py-1.5 text-xs"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="all">All Statuses</option>
          <option value="assigned">Assigned</option>
          <option value="in_progress">In Progress</option>
          <option value="awaiting_inspection">Awaiting Inspection</option>
          <option value="remake_required">Remake Required</option>
          <option value="completed">Completed</option>
          <option value="withdrawn">Withdrawn</option>
        </select>
        <label className="inline-flex items-center gap-2 text-xs text-rit-muted cursor-pointer">
          <input
            type="checkbox"
            checked={overdueOnly}
            onChange={(e) => setOverdueOnly(e.target.checked)}
            className="accent-rit-orange"
          />
          Overdue Only (&gt;3 Days)
        </label>
      </div>

      <div className="panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="table-header">
              <tr>
                <th className="px-3 py-2.5">Part / Rev</th>
                <th className="px-3 py-2.5">Machinist</th>
                <th className="px-3 py-2.5">Asgn / Done / Sub / Acc / Rej</th>
                <th className="px-3 py-2.5">Priority</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5">Due</th>
                <th className="px-3 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rit-border">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-rit-muted font-mono">
                    Loading assignments...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-rit-muted">
                    No assignments found.
                  </td>
                </tr>
              ) : (
                filtered.map((a) => {
                  const remainingToSubmit = a.assigned_quantity - a.quantity_submitted;
                  const canWork = ['assigned', 'in_progress', 'remake_required'].includes(a.status);
                  return (
                    <tr
                      key={a.id}
                      className={`hover:bg-rit-surfaceAlt/50 ${
                        highlightId === a.id ? 'bg-rit-orange/10' : ''
                      }`}
                    >
                      <td className="px-3 py-2.5">
                        <Link
                          to={`/prints/${a.print_id}`}
                          className="font-mono font-semibold text-white hover:text-rit-orange"
                        >
                          {a.print?.part_number}
                        </Link>
                        <span className="ml-1.5 font-mono text-[11px] text-rit-muted">
                          Rev {a.revision?.revision_code}
                        </span>
                        <div className="text-rit-muted">{a.print?.part_name}</div>
                      </td>
                      <td className="px-3 py-2.5">{a.machinist?.full_name}</td>
                      <td className="px-3 py-2.5 font-mono">
                        {a.assigned_quantity} / {a.quantity_completed_unsubmitted} /{' '}
                        {a.quantity_submitted} /{' '}
                        <span className="text-emerald-400">{a.quantity_accepted}</span> /{' '}
                        <span className="text-red-400">{a.quantity_rejected}</span>
                      </td>
                      <td className="px-3 py-2.5">
                        {isFabLead && canWork ? (
                          <select
                            className="bg-rit-bg border border-rit-border text-[11px] font-mono uppercase px-1.5 py-0.5 rounded-sm"
                            value={a.priority}
                            onChange={(e) =>
                              handlePriorityChange(a.id, e.target.value as PriorityLevel)
                            }
                          >
                            <option value="critical">CRITICAL</option>
                            <option value="high">HIGH</option>
                            <option value="normal">NORMAL</option>
                            <option value="low">LOW</option>
                          </select>
                        ) : (
                          <PriorityBadge priority={a.priority} />
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusBadge status={a.status} overdue={a.is_overdue} />
                      </td>
                      <td className="px-3 py-2.5 font-mono text-rit-muted">
                        {a.due_date ? new Date(a.due_date).toLocaleDateString() : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                        {a.revision?.google_drive_web_view_link && (
                          <a
                            href={a.revision.google_drive_web_view_link}
                            target="_blank"
                            rel="noreferrer"
                            className="btn-secondary text-xs py-1 px-2"
                          >
                            PDF <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        {(a.status === 'assigned' || a.status === 'remake_required') && (
                          <button
                            onClick={() => handleStart(a.id)}
                            className="btn-primary text-xs py-1 px-2"
                          >
                            Start
                          </button>
                        )}
                        {canWork && remainingToSubmit > 0 && (
                          <>
                            <button
                              onClick={() => {
                                setActiveModal({ mode: 'progress', assignment: a });
                                setModalQty(a.quantity_completed_unsubmitted);
                                setModalNotes(a.notes || '');
                              }}
                              className="btn-secondary text-xs py-1 px-2"
                            >
                              Progress
                            </button>
                            <button
                              onClick={() => {
                                setActiveModal({ mode: 'submit', assignment: a });
                                setModalQty(remainingToSubmit);
                                setModalNotes('');
                              }}
                              className="btn-primary text-xs py-1 px-2"
                            >
                              Submit
                            </button>
                          </>
                        )}
                        {isFabLead && !['completed', 'withdrawn', 'cancelled'].includes(a.status) && (
                          <button
                            onClick={() => handleWithdraw(a.id)}
                            className="btn-danger text-xs py-1 px-2"
                          >
                            Withdraw
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <form onSubmit={handleCreateAssignment} className="panel w-full max-w-lg p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-mono font-bold text-sm uppercase text-white">
                Create Manufacturing Assignment
              </h2>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="text-rit-muted hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
                Approved Print *
              </label>
              <select
                required
                className="input-field text-xs"
                value={createForm.print_id}
                onChange={(e) => setCreateForm({ ...createForm, print_id: e.target.value })}
              >
                <option value="">Select print...</option>
                {prints.map((p) => {
                  const avail = qtyMap[p.id]?.available_quantity ?? p.required_quantity;
                  return (
                    <option key={p.id} value={p.id} disabled={avail <= 0}>
                      {p.part_number} — {p.part_name} (Available: {avail} / {p.required_quantity})
                    </option>
                  );
                })}
              </select>
              {selectedPrintQty && (
                <div className="text-[11px] font-mono text-blue-300 mt-1">
                  Available to assign: {selectedPrintQty.available_quantity} (Accepted:{' '}
                  {selectedPrintQty.accepted_quantity}, Reserved:{' '}
                  {selectedPrintQty.outstanding_reserved_quantity})
                </div>
              )}
            </div>
            <div>
              <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
                Machinist *
              </label>
              <select
                required
                className="input-field text-xs"
                value={createForm.machinist_id}
                onChange={(e) => setCreateForm({ ...createForm, machinist_id: e.target.value })}
              >
                <option value="">Select machinist...</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.full_name} ({u.role})
                  </option>
                ))}
              </select>
            </div>

            {selectedEligibility && !selectedEligibility.eligible && (
              <div className="p-3 bg-amber-950/50 border border-amber-700 text-xs text-amber-200 rounded-sm space-y-2">
                <div className="font-mono font-bold uppercase">Eligibility Restriction Warning</div>
                {selectedEligibility.reasons.map((r, i) => (
                  <div key={i}>• {r}</div>
                ))}
                <label className="flex items-center gap-2 text-white pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createForm.override_eligibility}
                    onChange={(e) =>
                      setCreateForm({ ...createForm, override_eligibility: e.target.checked })
                    }
                    className="accent-rit-orange"
                  />
                  Fab Lead Override: Assign manually anyway
                </label>
              </div>
            )}

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
                  Quantity *
                </label>
                <input
                  type="number"
                  min={1}
                  max={selectedPrintQty?.available_quantity || 999}
                  required
                  className="input-field text-xs font-mono"
                  value={createForm.quantity}
                  onChange={(e) => setCreateForm({ ...createForm, quantity: Number(e.target.value) })}
                />
              </div>
              <div>
                <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
                  Priority
                </label>
                <select
                  className="input-field text-xs"
                  value={createForm.priority}
                  onChange={(e) =>
                    setCreateForm({ ...createForm, priority: e.target.value as PriorityLevel })
                  }
                >
                  <option value="critical">Critical</option>
                  <option value="high">High</option>
                  <option value="normal">Normal</option>
                  <option value="low">Low</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
                  Due Date
                </label>
                <input
                  type="date"
                  className="input-field text-xs"
                  value={createForm.due_date}
                  onChange={(e) => setCreateForm({ ...createForm, due_date: e.target.value })}
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
                Notes
              </label>
              <textarea
                rows={2}
                className="input-field text-xs"
                value={createForm.notes}
                onChange={(e) => setCreateForm({ ...createForm, notes: e.target.value })}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="btn-secondary text-xs"
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary text-xs">
                Create Assignment
              </button>
            </div>
          </form>
        </div>
      )}

      {activeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <form onSubmit={handleModalSubmit} className="panel w-full max-w-md p-5 space-y-4">
            <h2 className="font-mono font-bold text-sm uppercase text-white">
              {activeModal.mode === 'progress'
                ? 'Update Manufacturing Progress'
                : 'Submit Parts for Inspection'}
            </h2>
            <div className="text-xs text-rit-muted font-mono">
              {activeModal.assignment.print?.part_number} (Rev{' '}
              {activeModal.assignment.revision?.revision_code}) · Remaining unsubmitted:{' '}
              {activeModal.assignment.assigned_quantity - activeModal.assignment.quantity_submitted}
            </div>
            <div>
              <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
                {activeModal.mode === 'progress'
                  ? 'Completed Parts (Not Yet Submitted)'
                  : 'Quantity Submitting for Inspection'}
              </label>
              <input
                type="number"
                min={activeModal.mode === 'progress' ? 0 : 1}
                max={
                  activeModal.assignment.assigned_quantity - activeModal.assignment.quantity_submitted
                }
                required
                className="input-field text-xs font-mono"
                value={modalQty}
                onChange={(e) => setModalQty(Number(e.target.value))}
              />
            </div>
            <div>
              <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
                Notes
              </label>
              <textarea
                rows={2}
                className="input-field text-xs"
                value={modalNotes}
                onChange={(e) => setModalNotes(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="btn-secondary text-xs"
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary text-xs">
                {activeModal.mode === 'progress' ? 'Save Progress' : 'Submit for Inspection'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}