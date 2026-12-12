// src/pages/PrintsPage.tsx
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { queueRoleSlackMessage } from '../lib/slackQueue';
import { useAuth } from '../contexts/AuthContext';
import { StatusBadge } from '../components/StatusBadge';
import { PriorityBadge } from '../components/PriorityBadge';
import type { PriorityLevel, PrintQuantitySummary, PrintRecord } from '../types/database';

async function safeNotifySlack(payload: Parameters<typeof queueRoleSlackMessage>[0]) {
  try {
    await queueRoleSlackMessage(payload);
  } catch (err) {
    console.warn('Slack notification queue warning:', err);
  }
}

async function ensureCurrentRevision(
  printId: string,
  revisionCode: string,
  driveLink: string | null
): Promise<{ revisionId: string | null; errorMessage: string | null }> {
  const normalizedCode = (revisionCode || 'A').trim().toUpperCase();

  const { data: existingRevs, error: fetchErr } = await supabase
    .from('print_revisions')
    .select('id, revision_code, is_current')
    .eq('print_id', printId)
    .order('created_at', { ascending: false });

  if (fetchErr) {
    return { revisionId: null, errorMessage: fetchErr.message };
  }

  let targetRev =
    existingRevs?.find((r) => r.revision_code?.toUpperCase() === normalizedCode) ||
    existingRevs?.find((r) => r.is_current) ||
    existingRevs?.[0] ||
    null;

  if (!targetRev) {
    const { data: insertedRev, error: insertErr } = await supabase
      .from('print_revisions')
      .insert({
        print_id: printId,
        revision_code: normalizedCode,
        is_current: true,
        google_drive_web_view_link: driveLink,
      })
      .select('id, revision_code, is_current')
      .single();

    if (insertErr || !insertedRev) {
      return {
        revisionId: null,
        errorMessage: insertErr?.message || 'Failed to create initial print revision.',
      };
    }
    targetRev = insertedRev;
  } else {
    await supabase
      .from('print_revisions')
      .update({ is_current: false })
      .eq('print_id', printId)
      .neq('id', targetRev.id);

    const updatePayload: { is_current: boolean; google_drive_web_view_link?: string } = {
      is_current: true,
    };
    if (driveLink) {
      updatePayload.google_drive_web_view_link = driveLink;
    }

    await supabase.from('print_revisions').update(updatePayload).eq('id', targetRev.id);
  }

  const { error: linkErr } = await supabase
    .from('prints')
    .update({ current_revision_id: targetRev.id })
    .eq('id', printId);

  if (linkErr) {
    return {
      revisionId: targetRev.id,
      errorMessage: `Revision created, but failed to link current_revision_id: ${linkErr.message}`,
    };
  }

  return { revisionId: targetRev.id, errorMessage: null };
}

export function PrintsPage() {
  const { profile, isFabLead } = useAuth();
  const [prints, setPrints] = useState<PrintRecord[]>([]);
  const [qtyMap, setQtyMap] = useState<Record<string, PrintQuantitySummary>>({});
  const [activeWorkloadCount, setActiveWorkloadCount] = useState(0);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    part_number: '',
    part_name: '',
    subsystem: '',
    material: '',
    required_quantity: 1,
    priority: 'normal' as PriorityLevel,
    revision_code: 'A',
    google_drive_web_view_link: '',
  });

  const loadData = async () => {
    setLoading(true);
    const promises: Promise<unknown>[] = [
      supabase
        .from('prints')
        .select('*')
        .order('created_at', { ascending: false })
        .then((res) => res),
      supabase
        .from('print_quantity_summary')
        .select('*')
        .then((res) => res),
    ];
    if (profile?.id) {
      promises.push(
        supabase
          .from('assignments')
          .select('id, status')
          .eq('machinist_id', profile.id)
          .in('status', ['assigned', 'in_progress', 'awaiting_inspection'])
          .then((res) => res)
      );
    }

    const [pRes, qRes, aRes] = (await Promise.all(promises)) as [
      { data: PrintRecord[] | null; error?: { message: string } | null },
      { data: PrintQuantitySummary[] | null; error?: { message: string } | null },
      { data: { id: string }[] | null; error?: { message: string } | null } | undefined,
    ];

    const firstErr = pRes.error || qRes.error || aRes?.error;
    if (firstErr) {
      setError(firstErr.message);
    }

    const map: Record<string, PrintQuantitySummary> = {};
    for (const q of qRes.data || []) map[q.print_id] = q;
    setPrints(pRes.data || []);
    setQtyMap(map);
    setActiveWorkloadCount(aRes?.data?.length ?? 0);
    setLoading(false);
  };

  useEffect(() => {
    loadData();
  }, [profile?.id]);

  const maxActive = profile?.max_active_assignments ?? 3;
  const canClaimBase =
    Boolean(profile?.is_active) &&
    ['machinist', 'fab_lead', 'admin'].includes(profile?.role || '') &&
    activeWorkloadCount < maxActive;

  const handleClaim = async (printId: string) => {
    setError(null);
    setClaimingId(printId);
    const { error: err } = await supabase.rpc('claim_assignment', {
      p_print_id: printId,
      p_quantity: 1,
      p_notes: null,
    });
    setClaimingId(null);
    if (err) {
      setError(err.message);
      return;
    }

    const claimedPrint = prints.find((p) => p.id === printId);
    await safeNotifySlack({
      eventType: 'part_claimed',
      machinistEmail: profile?.email ?? null,
      includeLead: true,
      messageText: `${profile?.full_name || profile?.email || 'Machinist'} claimed 1x ${
        claimedPrint?.part_number ?? 'Print'
      }.`,
    });

    await loadData();
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const revCode = (form.revision_code || 'A').trim().toUpperCase();
    const driveLink = form.google_drive_web_view_link.trim() || null;

    const { data: print, error: pErr } = await supabase
      .from('prints')
      .insert({
        part_number: form.part_number.trim().toUpperCase(),
        part_name: form.part_name.trim(),
        subsystem: form.subsystem || null,
        material: form.material || null,
        required_quantity: Number(form.required_quantity),
        priority: form.priority,
        status: 'approved',
      })
      .select('*')
      .single();

    if (pErr || !print) {
      setError(pErr?.message || 'Failed to create print');
      return;
    }

    const { error: fnErr } = await supabase.functions.invoke('google-drive-sync', {
      body: {
        print_id: print.id,
        revision_code: revCode,
        google_drive_web_view_link: driveLink,
      },
    });

    const { errorMessage: revErr } = await ensureCurrentRevision(print.id, revCode, driveLink);

    if (revErr) {
      setError(revErr);
      await loadData();
      return;
    }

    if (fnErr) {
      setError(`Print and Rev ${revCode} saved, but Drive sync warning: ${fnErr.message}`);
    }

    setShowCreate(false);
    setForm({
      part_number: '',
      part_name: '',
      subsystem: '',
      material: '',
      required_quantity: 1,
      priority: 'normal',
      revision_code: 'A',
      google_drive_web_view_link: '',
    });
    await loadData();
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-white">Engineering Prints</h1>
          <p className="text-xs font-mono text-rit-muted">
            Part catalog, approval status, and available quantities
          </p>
        </div>
        {isFabLead && (
          <button onClick={() => setShowCreate(true)} className="btn-primary text-xs">
            <Plus className="w-3.5 h-3.5" /> New Print
          </button>
        )}
      </div>

      {error && (
        <div className="p-3 text-xs bg-red-950/60 border border-red-800 text-red-200 rounded-sm">
          {error}
        </div>
      )}

      <div className="panel overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="table-header">
            <tr>
              <th className="px-3 py-2.5">Part Number</th>
              <th className="px-3 py-2.5">Part Name</th>
              <th className="px-3 py-2.5">Subsystem / Material</th>
              <th className="px-3 py-2.5">Acc / Req (Avail)</th>
              <th className="px-3 py-2.5">Priority</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rit-border">
            {loading ? (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-rit-muted font-mono">
                  Loading prints...
                </td>
              </tr>
            ) : prints.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-rit-muted">
                  No prints yet.
                </td>
              </tr>
            ) : (
              prints.map((p) => {
                const q = qtyMap[p.id];
                const avail = q?.available_quantity ?? 0;
                const isClaimable =
                  canClaimBase &&
                  ['approved', 'in_progress'].includes(p.status) &&
                  Boolean(p.current_revision_id) &&
                  avail > 0;

                return (
                  <tr key={p.id} className="hover:bg-rit-surfaceAlt/50">
                    <td className="px-3 py-2.5">
                      <Link
                        to={`/prints/${p.id}`}
                        className="font-mono font-semibold text-white hover:text-rit-orange"
                      >
                        {p.part_number}
                      </Link>
                    </td>
                    <td className="px-3 py-2.5">{p.part_name}</td>
                    <td className="px-3 py-2.5 text-rit-muted">
                      {[p.subsystem, p.material].filter(Boolean).join(' · ') || '—'}
                    </td>
                    <td className="px-3 py-2.5 font-mono">
                      {q
                        ? `${q.accepted_quantity} / ${q.required_quantity} (${q.available_quantity})`
                        : `0 / ${p.required_quantity}`}
                    </td>
                    <td className="px-3 py-2.5">
                      <PriorityBadge priority={p.priority} />
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge status={p.status} />
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      {isClaimable ? (
                        <button
                          type="button"
                          disabled={claimingId === p.id}
                          onClick={() => handleClaim(p.id)}
                          className="btn-primary text-xs py-1 px-2.5"
                        >
                          {claimingId === p.id ? 'Claiming...' : 'Claim'}
                        </button>
                      ) : (
                        <span className="text-rit-muted font-mono text-[11px]">—</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <form onSubmit={handleCreate} className="panel w-full max-w-lg p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-mono font-bold text-sm uppercase text-white">
                Add Engineering Print
              </h2>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="text-rit-muted hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
                  Part Number *
                </label>
                <input
                  required
                  className="input-field text-xs font-mono"
                  value={form.part_number}
                  onChange={(e) => setForm({ ...form, part_number: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
                  Part Name *
                </label>
                <input
                  required
                  className="input-field text-xs"
                  value={form.part_name}
                  onChange={(e) => setForm({ ...form, part_name: e.target.value })}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
                  Subsystem
                </label>
                <input
                  className="input-field text-xs"
                  value={form.subsystem}
                  onChange={(e) => setForm({ ...form, subsystem: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
                  Material
                </label>
                <input
                  className="input-field text-xs"
                  value={form.material}
                  onChange={(e) => setForm({ ...form, material: e.target.value })}
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
                  Required Qty *
                </label>
                <input
                  type="number"
                  min={1}
                  required
                  className="input-field text-xs font-mono"
                  value={form.required_quantity}
                  onChange={(e) =>
                    setForm({ ...form, required_quantity: Number(e.target.value) })
                  }
                />
              </div>
              <div>
                <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
                  Priority
                </label>
                <select
                  className="input-field text-xs"
                  value={form.priority}
                  onChange={(e) =>
                    setForm({ ...form, priority: e.target.value as PriorityLevel })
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
                  Initial Rev
                </label>
                <input
                  className="input-field text-xs font-mono"
                  value={form.revision_code}
                  onChange={(e) => setForm({ ...form, revision_code: e.target.value })}
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
                Google Drive PDF Link
              </label>
              <input
                type="url"
                className="input-field text-xs"
                placeholder="https://drive.google.com/..."
                value={form.google_drive_web_view_link}
                onChange={(e) =>
                  setForm({ ...form, google_drive_web_view_link: e.target.value })
                }
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="btn-secondary text-xs"
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary text-xs">
                Create Print
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}