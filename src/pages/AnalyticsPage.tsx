import React, { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import {
  FAILURE_CATEGORY_LABELS,
  type FailureCategory,
  type InspectionRecord,
} from '../types/database';

export function AnalyticsPage() {
  const [inspections, setInspections] = useState<InspectionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    supabase
      .from('inspections')
      .select('*')
      .then(({ data, error: err }) => {
        if (!active) return;
        if (err) {
          setError(err.message);
        } else {
          setInspections((data || []) as InspectionRecord[]);
        }
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const totalPassed = inspections.reduce((s, i) => s + (i.quantity_passed || 0), 0);
  const totalFailed = inspections.reduce((s, i) => s + (i.quantity_failed || 0), 0);
  const total = totalPassed + totalFailed;
  const passRate = total > 0 ? ((totalPassed / total) * 100).toFixed(1) : '0.0';

  const byCategory: Record<string, number> = {};
  for (const i of inspections) {
    if (i.failure_category && i.quantity_failed > 0) {
      byCategory[i.failure_category] = (byCategory[i.failure_category] || 0) + i.quantity_failed;
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold text-white">Quality Analytics</h1>
        <p className="text-xs font-mono text-rit-muted">
          Overall inspection pass/fail rate and failure category breakdown
        </p>
      </div>

      {error && (
        <div className="p-3 text-xs bg-red-950/60 border border-red-800 text-red-200 rounded-sm">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="panel p-4">
          <div className="text-[11px] font-mono uppercase text-rit-muted">Parts Passed</div>
          <div className="text-2xl font-mono font-bold text-emerald-400 mt-1">
            {loading ? '—' : totalPassed}
          </div>
        </div>
        <div className="panel p-4">
          <div className="text-[11px] font-mono uppercase text-rit-muted">Parts Failed</div>
          <div className="text-2xl font-mono font-bold text-red-400 mt-1">
            {loading ? '—' : totalFailed}
          </div>
        </div>
        <div className="panel p-4">
          <div className="text-[11px] font-mono uppercase text-rit-muted">Inspection Pass Rate</div>
          <div className="text-2xl font-mono font-bold text-white mt-1">
            {loading ? '—' : `${passRate}%`}
          </div>
        </div>
      </div>

      <div className="panel p-4 space-y-3">
        <h2 className="text-xs font-mono uppercase font-semibold text-white">
          Failures by Category
        </h2>
        {loading ? (
          <div className="text-xs text-rit-muted font-mono">Loading...</div>
        ) : Object.keys(byCategory).length === 0 ? (
          <div className="text-xs text-rit-muted">No failed inspections recorded yet.</div>
        ) : (
          <div className="space-y-2">
            {Object.entries(byCategory).map(([cat, count]) => (
              <div
                key={cat}
                className="flex items-center justify-between text-xs border-b border-rit-border pb-2"
              >
                <span>{FAILURE_CATEGORY_LABELS[cat as FailureCategory] || cat}</span>
                <span className="font-mono text-red-400 font-semibold">{count}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}