const STYLES: Record<string, string> = {
  draft: 'bg-zinc-900 text-zinc-400 border-zinc-700',
  pending_approval: 'bg-amber-950/70 text-amber-300 border-amber-700',
  approved: 'bg-blue-950/70 text-blue-300 border-blue-700',
  assigned: 'bg-sky-950/70 text-sky-300 border-sky-700',
  in_progress: 'bg-indigo-950/70 text-indigo-300 border-indigo-700',
  awaiting_inspection: 'bg-amber-950/70 text-amber-300 border-amber-700',
  remake_required: 'bg-red-950/80 text-red-300 border-red-700',
  completed: 'bg-emerald-950/70 text-emerald-300 border-emerald-700',
  withdrawn: 'bg-zinc-900 text-zinc-400 border-zinc-700',
  cancelled: 'bg-zinc-900 text-zinc-500 border-zinc-800',
  archived: 'bg-zinc-900 text-zinc-500 border-zinc-800',
};

export function StatusBadge({ status, overdue }: { status: string; overdue?: boolean }) {
  const cls = STYLES[status] || 'bg-zinc-900 text-zinc-300 border-zinc-700';
  return (
    <span className="inline-flex items-center gap-1">
      <span className={`inline-block px-1.5 py-0.5 text-[10px] font-mono uppercase border rounded-sm ${cls}`}>
        {status.replace(/_/g, ' ')}
      </span>
      {overdue && (
        <span className="inline-block px-1.5 py-0.5 text-[10px] font-mono uppercase border rounded-sm bg-red-950 text-red-300 border-red-600">
          OVERDUE
        </span>
      )}
    </span>
  );
}
