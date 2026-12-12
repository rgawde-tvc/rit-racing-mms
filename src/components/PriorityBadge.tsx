import type { PriorityLevel } from '../types/database';

const STYLES: Record<PriorityLevel, string> = {
  critical: 'bg-red-950/80 text-red-300 border-red-700',
  high: 'bg-orange-950/80 text-orange-300 border-orange-700',
  normal: 'bg-slate-900 text-slate-300 border-slate-700',
  low: 'bg-zinc-900 text-zinc-400 border-zinc-700',
};

export function PriorityBadge({ priority }: { priority: PriorityLevel }) {
  return (
    <span className={`inline-block px-1.5 py-0.5 text-[10px] font-mono uppercase border rounded-sm ${STYLES[priority]}`}>
      {priority}
    </span>
  );
}
