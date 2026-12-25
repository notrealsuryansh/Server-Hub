import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  GitBranch,
  Loader2,
} from 'lucide-react';
import type { GitBranch as GitBranchInfo, GitStatusResult } from '../../shared/types';
import { api } from '../../lib/api';
import { useToast } from '../ui/Toast';

export function GitBranchSwitcher({
  repoPath,
  currentBranch,
  ahead = 0,
  behind = 0,
  align = 'left',
  onSwitched,
}: {
  repoPath: string;
  currentBranch: string;
  ahead?: number;
  behind?: number;
  align?: 'left' | 'right';
  onSwitched?: (status: GitStatusResult) => void;
}) {
  const { pushToast } = useToast();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [switching, setSwitching] = useState<string | null>(null);
  const [branches, setBranches] = useState<GitBranchInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const loadBranches = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listGitBranches(repoPath);
      setBranches(res.branches || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load branches.');
    } finally {
      setLoading(false);
    }
  }, [repoPath]);

  useEffect(() => {
    if (!open) return;
    void loadBranches();
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [loadBranches, open]);

  const handleSelectBranch = async (branch: GitBranchInfo) => {
    if (branch.isCurrent || branch.name === currentBranch) {
      setOpen(false);
      return;
    }
    setSwitching(branch.name);
    setError(null);
    try {
      const targetName = branch.isRemote
        ? branch.name.replace(/^[^/]+\//, '')
        : branch.name;
      const res = await api.gitBranchAction(repoPath, 'switch', { name: targetName });
      setBranches(res.branches || []);
      onSwitched?.(res.status);
      pushToast('success', `Switched to branch ${targetName}`);
      setOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Branch switch failed.';
      setError(msg);
      pushToast('error', 'Branch switch failed', msg);
    } finally {
      setSwitching(null);
    }
  };

  const localBranches = branches.filter((b) => !b.isRemote);
  const remoteBranches = branches.filter(
    (b) =>
      b.isRemote &&
      !localBranches.some((lb) => lb.name === b.name.replace(/^[^/]+\//, ''))
  );

  return (
    <div ref={containerRef} className="relative inline-flex items-center gap-1.5">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Switch git branch (current: ${currentBranch})`}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-elevated hover:bg-hover border border-border-subtle font-mono text-[11.5px] text-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-accent"
      >
        {switching ? (
          <Loader2 className="w-3 h-3 animate-spin motion-reduce:animate-none text-accent shrink-0" />
        ) : (
          <GitBranch className="w-3 h-3 text-accent shrink-0" />
        )}
        <span className="truncate max-w-[140px]">{currentBranch || 'HEAD'}</span>
        {(ahead > 0 || behind > 0) && (
          <span className="inline-flex items-center gap-1 text-[11px] text-muted tabular-nums">
            {ahead > 0 && (
              <span className="inline-flex items-center text-emerald-700 dark:text-emerald-300" title={`${ahead} ahead`}>
                <ArrowUp className="w-2.5 h-2.5" />
                {ahead}
              </span>
            )}
            {behind > 0 && (
              <span className="inline-flex items-center text-amber-700 dark:text-amber-300" title={`${behind} behind`}>
                <ArrowDown className="w-2.5 h-2.5" />
                {behind}
              </span>
            )}
          </span>
        )}
        <ChevronDown
          className={`w-3 h-3 text-muted transition-transform shrink-0 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Git branches"
          className={`absolute top-full mt-1.5 z-50 w-64 rounded-xl glass-popover overflow-hidden ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <div className="px-3 py-2 border-b border-border-subtle flex items-center justify-between text-[11px] font-medium text-secondary">
            <span>Switch Branch</span>
            <span className="font-mono text-muted truncate max-w-[120px]">{repoPath}</span>
          </div>

          {error && (
            <div className="px-3 py-2 text-[11.5px] text-error bg-error/10 border-b border-error/25 break-words">
              {error}
            </div>
          )}

          <div className="max-h-64 overflow-y-auto py-1">
            {loading ? (
              <div className="px-3 py-4 flex items-center justify-center gap-2 text-[12px] text-muted">
                <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" />
                Loading branches...
              </div>
            ) : branches.length === 0 ? (
              <div className="px-3 py-4 text-center text-[12px] text-muted">
                No branches found.
              </div>
            ) : (
              <>
                {localBranches.map((b) => {
                  const active = b.isCurrent || b.name === currentBranch;
                  return (
                    <button
                      key={`local-${b.name}`}
                      type="button"
                      role="option"
                      aria-selected={active}
                      disabled={Boolean(switching)}
                      onClick={() => void handleSelectBranch(b)}
                      className={`w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left font-mono text-[12px] transition-colors cursor-pointer disabled:opacity-50 ${
                        active ? 'bg-accent/10 text-primary' : 'text-secondary hover:bg-hover hover:text-primary'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <GitBranch className={`w-3 h-3 shrink-0 ${active ? 'text-accent' : 'text-muted'}`} />
                        <span className="truncate">{b.name}</span>
                      </span>
                      {switching === b.name ? (
                        <Loader2 className="w-3 h-3 animate-spin motion-reduce:animate-none text-accent shrink-0" />
                      ) : active ? (
                        <Check className="w-3.5 h-3.5 text-accent shrink-0" />
                      ) : (
                        <span className="text-[11px] text-muted shrink-0">{b.commitHash.slice(0, 7)}</span>
                      )}
                    </button>
                  );
                })}

                {remoteBranches.length > 0 && (
                  <>
                    <div className="px-3 pt-2 pb-1 text-[11px] font-medium text-muted">
                      Remote
                    </div>
                    {remoteBranches.map((b) => (
                      <button
                        key={`remote-${b.name}`}
                        type="button"
                        role="option"
                        aria-selected={false}
                        disabled={Boolean(switching)}
                        onClick={() => void handleSelectBranch(b)}
                        className="w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left font-mono text-[12px] text-secondary hover:bg-hover hover:text-primary transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <GitBranch className="w-3 h-3 text-muted shrink-0" />
                          <span className="truncate">{b.name}</span>
                        </span>
                        {switching === b.name && (
                          <Loader2 className="w-3 h-3 animate-spin motion-reduce:animate-none text-accent shrink-0" />
                        )}
                      </button>
                    ))}
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
