import { GitBranch } from 'lucide-react';
import type { GitStatusResult } from '../../shared/types';

export function GitStatusBadges({
  status,
  showBranch = true,
  className = '',
}: {
  status: GitStatusResult | null | undefined;
  showBranch?: boolean;
  className?: string;
}) {
  if (!status) return null;

  const staged = status.stagedCount || 0;
  const modified = status.unstagedCount || 0;
  const untracked = status.untrackedCount || 0;
  const conflicted = status.conflictedCount || 0;
  const isClean = staged === 0 && modified === 0 && untracked === 0 && conflicted === 0;

  return (
    <div
      className={`flex flex-wrap items-center gap-1 font-mono text-[11px] leading-none ${className}`}
      title={`Git ${status.branch}: ${staged} staged, ${modified} modified, ${untracked} untracked${conflicted > 0 ? `, ${conflicted} conflicted` : ''}`}
    >
      {showBranch && (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-elevated/80 border border-border-subtle text-secondary max-w-[130px] truncate">
          <GitBranch className="w-2.5 h-2.5 text-accent shrink-0" />
          <span className="truncate">{status.branch}</span>
        </span>
      )}

      {staged > 0 && (
        <span className="px-1.5 py-0.5 rounded bg-emerald-500/12 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 tabular-nums">
          {staged} staged
        </span>
      )}

      {modified > 0 && (
        <span className="px-1.5 py-0.5 rounded bg-amber-500/12 border border-amber-500/25 text-amber-700 dark:text-amber-300 tabular-nums">
          {modified} modified
        </span>
      )}

      {untracked > 0 && (
        <span className="px-1.5 py-0.5 rounded bg-sky-500/12 border border-sky-500/25 text-sky-700 dark:text-sky-300 tabular-nums">
          {untracked} new
        </span>
      )}

      {conflicted > 0 && (
        <span className="px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-700 dark:text-rose-300 tabular-nums">
          {conflicted} conflict
        </span>
      )}

      {isClean && (
        <span className="px-1.5 py-0.5 rounded bg-elevated/60 border border-border-subtle text-muted">
          clean
        </span>
      )}
    </div>
  );
}
