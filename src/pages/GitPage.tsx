import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Bot,
  Check,
  Download,
  FileCode2,
  FolderGit2,
  GitBranch as GitBranchIcon,
  GitCommitHorizontal,
  GitMerge,
  Globe,
  History,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  Split,
  Tag,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  GitBlameLine,
  GitBranch,
  GitCommit,
  GitFileChange,
  GitRemote,
  GitRepoSummary,
  GitStashEntry,
  GitStatusResult,
  GitTag,
  GitWorktree,
  ManagedServer,
} from '../shared/types';
import { api } from '../lib/api';
import { useServerHub } from '../context/ServerHubContext';
import { Dialog } from '../components/ui/DialogAndMenu';
import { Button, EmptyState, Input, PanelSkeleton, Select, Skeleton, Switch, Tabs } from '../components/ui/Primitives';
import { useToast } from '../components/ui/Toast';

type GitTab = 'changes' | 'branches' | 'worktrees' | 'history' | 'gitignore';

interface DiffRow {
  leftNum: string;
  leftText: string;
  rightNum: string;
  rightText: string;
  kind: 'context' | 'add' | 'del' | 'meta';
}

function parseUnifiedToSideBySide(diffText: string): DiffRow[] {
  const lines = diffText.split(/\r?\n/);
  const rows: DiffRow[] = [];
  let leftLine = 0;
  let rightLine = 0;

  for (const line of lines) {
    if (line.startsWith('@@')) {
      const m = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (m) {
        leftLine = Number(m[1]);
        rightLine = Number(m[2]);
      }
      rows.push({ leftNum: '…', leftText: line, rightNum: '…', rightText: line, kind: 'meta' });
    } else if (
      line.startsWith('diff --git') ||
      line.startsWith('index ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ') ||
      line.startsWith('new file mode')
    ) {
      rows.push({ leftNum: '', leftText: line, rightNum: '', rightText: '', kind: 'meta' });
    } else if (line.startsWith('-')) {
      rows.push({
        leftNum: String(leftLine++),
        leftText: line.slice(1),
        rightNum: '',
        rightText: '',
        kind: 'del',
      });
    } else if (line.startsWith('+')) {
      rows.push({
        leftNum: '',
        leftText: '',
        rightNum: String(rightLine++),
        rightText: line.slice(1),
        kind: 'add',
      });
    } else {
      const text = line.startsWith(' ') ? line.slice(1) : line;
      rows.push({
        leftNum: leftLine > 0 ? String(leftLine++) : '',
        leftText: text,
        rightNum: rightLine > 0 ? String(rightLine++) : '',
        rightText: text,
        kind: 'context',
      });
    }
  }
  return rows;
}

export function GitPage() {
  const { refreshAll, servers } = useServerHub();
  const { pushToast } = useToast();

  const [gitAvailable, setGitAvailable] = useState(true);
  const [repos, setRepos] = useState<GitRepoSummary[]>([]);
  const [repoPath, setRepoPath] = useState<string>('.');
  const [activeTab, setActiveTab] = useState<GitTab>('changes');
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState(false);

  const [status, setStatus] = useState<GitStatusResult | null>(null);
  const [branches, setBranches] = useState<GitBranch[]>([]);
  const [commits, setCommits] = useState<GitCommit[]>([]);
  const [stashes, setStashes] = useState<GitStashEntry[]>([]);
  const [worktrees, setWorktrees] = useState<GitWorktree[]>([]);
  const [remotes, setRemotes] = useState<GitRemote[]>([]);
  const [tags, setTags] = useState<GitTag[]>([]);

  // Diff & Commit state
  const [selectedFile, setSelectedFile] = useState<GitFileChange | null>(null);
  const [inspectedCommitLabel, setInspectedCommitLabel] = useState<string | null>(null);
  const [diffMode, setDiffMode] = useState<'unified' | 'split'>('unified');
  const [diffText, setDiffText] = useState('');
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffZoom, setDiffZoom] = useState<number>(100);
  const [aiDiffSummary, setAiDiffSummary] = useState<{ source: string; text: string } | null>(null);
  const [commitMessage, setCommitMessage] = useState('');
  const [amendCommit, setAmendCommit] = useState(false);
  const [blameLines, setBlameLines] = useState<GitBlameLine[]>([]);
  const [blameFile, setBlameFile] = useState<string>('');

  // .gitignore editor (lazy-loaded when tab opens)
  const [gitignoreContent, setGitignoreContent] = useState('');
  const [gitignoreLoadedRepo, setGitignoreLoadedRepo] = useState<string | null>(null);

  // Dialogs & Forms
  const [cloneOpen, setCloneOpen] = useState(false);
  const [cloneUrl, setCloneUrl] = useState('');
  const [cloneDir, setCloneDir] = useState('');
  const [initOpen, setInitOpen] = useState(false);
  const [initDir, setInitDir] = useState('');

  const [newBranchName, setNewBranchName] = useState('');
  const [renameTarget, setRenameTarget] = useState('');
  const [stashMessage, setStashMessage] = useState('');
  const [newRemoteName, setNewRemoteName] = useState('origin');
  const [newRemoteUrl, setNewRemoteUrl] = useState('');
  const [newTagName, setNewTagName] = useState('');
  const [newTagMessage, setNewTagMessage] = useState('');

  // Worktree form
  const [wtBranch, setWtBranch] = useState('');
  const [wtTargetDir, setWtTargetDir] = useState('');
  const [wtCreateBranch, setWtCreateBranch] = useState(true);
  const [wtLaunchServer, setWtLaunchServer] = useState(true);
  const [wtServerCommand, setWtServerCommand] = useState('npm run dev');
  const [wtServerRuntime, setWtServerRuntime] = useState<ManagedServer['runtime']>('node');

  const loadRepoDetails = useCallback(async (targetRepo: string) => {
    try {
      const [statusRes, branchRes, histRes, stashRes, wtRes, remRes, tagRes] = await Promise.all([
        api.getGitStatus(targetRepo),
        api.listGitBranches(targetRepo),
        api.getGitHistory(targetRepo, 40),
        api.listGitStashes(targetRepo),
        api.listGitWorktrees(targetRepo),
        api.listGitRemotes(targetRepo),
        api.listGitTags(targetRepo),
      ]);
      setStatus(statusRes.status);
      setBranches(branchRes.branches);
      setCommits(histRes.commits);
      setStashes(stashRes.stashes);
      setWorktrees(wtRes.worktrees);
      setRemotes(remRes.remotes);
      setTags(tagRes.tags);

      // Keep diff closed unless the user explicitly clicked a file that is still changed
      setSelectedFile((prev) => {
        if (!prev) return null;
        return statusRes.status?.changes.find((c) => c.path === prev.path) || null;
      });
    } catch (err) {
      pushToast('error', 'Failed to load repository details', err instanceof Error ? err.message : undefined);
    }
  }, [pushToast]);

  const loadRepos = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listGitRepos();
      setGitAvailable(res.available);
      setRepos(res.repos);
      const nextRepo =
        res.repos.some((r) => r.relativePath === repoPath)
          ? repoPath
          : res.repos[0]?.relativePath || '.';
      setRepoPath(nextRepo);
      if (res.available && res.repos.length > 0) {
        await loadRepoDetails(nextRepo);
      }
    } finally {
      setLoading(false);
    }
  }, [loadRepoDetails, repoPath]);

  const serverScanKey = useMemo(
    () => servers.map((s) => `${s.id}:${s.cwd || '.'}`).sort().join('|'),
    [servers]
  );

  useEffect(() => {
    void loadRepos();
  }, [loadRepos, serverScanKey]);

  // Lazy-load .gitignore only when the user opens the .gitignore tab
  useEffect(() => {
    if (activeTab !== 'gitignore' || !status || gitignoreLoadedRepo === repoPath) return;
    let active = true;
    api
      .readGitignore(repoPath)
      .then((res) => {
        if (active) {
          setGitignoreContent(res.content);
          setGitignoreLoadedRepo(repoPath);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activeTab, gitignoreLoadedRepo, repoPath, status]);

  // Only fetch a diff when the user explicitly selects a file
  useEffect(() => {
    if (inspectedCommitLabel) return;
    if (!status || !selectedFile) {
      setDiffText('');
      setDiffLoading(false);
      return;
    }
    let active = true;
    setDiffLoading(true);
    api
      .getGitDiff(repoPath, {
        filePath: selectedFile.path,
        staged: selectedFile.staged && !selectedFile.unstaged,
      })
      .then((d) => {
        if (active) setDiffText(d.diff);
      })
      .catch(() => {
        if (active) setDiffText('');
      })
      .finally(() => {
        if (active) setDiffLoading(false);
      });
    return () => {
      active = false;
    };
  }, [inspectedCommitLabel, repoPath, selectedFile, status]);

  const splitRows = useMemo(() => parseUnifiedToSideBySide(diffText), [diffText]);

  const handleStage = async (files: string[], all = false) => {
    setBusyAction(true);
    try {
      await api.stageGitFiles(repoPath, files, all);
      await loadRepoDetails(repoPath);
    } catch (err) {
      pushToast('error', 'Stage failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction(false);
    }
  };

  const handleUnstage = async (files: string[], all = false) => {
    setBusyAction(true);
    try {
      await api.unstageGitFiles(repoPath, files, all);
      await loadRepoDetails(repoPath);
    } catch (err) {
      pushToast('error', 'Unstage failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction(false);
    }
  };

  const handleDiscard = async (file: GitFileChange) => {
    setBusyAction(true);
    try {
      await api.discardGitFile(repoPath, file.path, file.untracked);
      pushToast('info', 'Reverted working changes', file.path);
      await loadRepoDetails(repoPath);
    } catch (err) {
      pushToast('error', 'Discard failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction(false);
    }
  };

  const handleResolveConflict = async (filePath: string, strategy: 'ours' | 'theirs') => {
    setBusyAction(true);
    try {
      await api.resolveGitConflict(repoPath, filePath, strategy);
      pushToast('success', `Resolved conflict using ${strategy}`, filePath);
      await loadRepoDetails(repoPath);
    } catch (err) {
      pushToast('error', 'Conflict resolution failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction(false);
    }
  };

  const handleCommit = async () => {
    if (!commitMessage.trim()) {
      pushToast('warning', 'Enter a commit message');
      return;
    }
    setBusyAction(true);
    try {
      const res = await api.commitGitChanges(repoPath, commitMessage.trim(), amendCommit);
      pushToast('success', `Committed ${res.hash}`, commitMessage.trim());
      setCommitMessage('');
      setAmendCommit(false);
      await loadRepos();
    } catch (err) {
      pushToast('error', 'Commit failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction(false);
    }
  };

  const handleAiCommitMsg = async () => {
    setBusyAction(true);
    try {
      const res = await api.generateAiCommitMessage(repoPath);
      setCommitMessage(res.message);
      pushToast('info', res.source === 'ollama' ? 'Ollama generated commit message' : 'Generated commit message from diff');
    } catch (err) {
      pushToast('error', 'AI commit generation failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction(false);
    }
  };

  const handleExplainDiff = async () => {
    setBusyAction(true);
    try {
      const res = await api.explainGitDiff(repoPath, selectedFile?.path);
      setAiDiffSummary({ source: res.source, text: res.summary });
    } catch (err) {
      pushToast('error', 'Diff explanation failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction(false);
    }
  };

  const handleRemoteSync = async (mode: 'fetch' | 'pull' | 'push') => {
    setBusyAction(true);
    try {
      if (mode === 'fetch') {
        const out = await api.fetchGitRepo(repoPath);
        pushToast('success', 'Git fetch completed', out.stdout.slice(0, 120));
      } else if (mode === 'pull') {
        const out = await api.pullGitRepo(repoPath);
        pushToast(
          'success',
          out.updated ? `Pulled ${out.newCommit}` : 'Already up to date',
          out.restartedServerIds.length > 0 ? `Restarted ${out.restartedServerIds.length} linked server(s)` : undefined
        );
      } else {
        await api.pushGitRepo(repoPath);
        pushToast('success', 'Push completed');
      }
      await loadRepoDetails(repoPath);
    } catch (err) {
      pushToast('error', `Git ${mode} failed`, err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction(false);
    }
  };

  const handleBranchAction = async (
    action: 'create' | 'switch' | 'rename' | 'delete' | 'merge' | 'rebase',
    payload: { name?: string; newName?: string; force?: boolean }
  ) => {
    setBusyAction(true);
    try {
      await api.gitBranchAction(repoPath, action, payload);
      pushToast('success', `Branch ${action} completed`);
      if (action === 'create') setNewBranchName('');
      if (action === 'rename') setRenameTarget('');
      await loadRepoDetails(repoPath);
    } catch (err) {
      pushToast('error', `Branch ${action} failed`, err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction(false);
    }
  };

  const handleInspectBlame = async (filePath: string) => {
    setBusyAction(true);
    try {
      const res = await api.getGitBlame(repoPath, filePath);
      setBlameFile(filePath);
      setBlameLines(res.lines);
      setActiveTab('history');
    } catch (err) {
      pushToast('error', 'Blame failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction(false);
    }
  };

  const handleCreateWorktree = async () => {
    if (!wtBranch.trim() || !wtTargetDir.trim()) {
      pushToast('warning', 'Branch name and target worktree directory are required');
      return;
    }
    setBusyAction(true);
    try {
      const res = await api.createGitWorktree({
        repoPath,
        branch: wtBranch.trim(),
        targetDir: wtTargetDir.trim(),
        createNewBranch: wtCreateBranch,
        createServer: wtLaunchServer,
        serverCommand: wtServerCommand,
        serverRuntime: wtServerRuntime,
      });
      pushToast(
        'success',
        `Worktree created at ${res.relativePath}`,
        res.createdServer ? `Registered "${res.createdServer.name}" on port :${res.createdServer.port}` : undefined
      );
      setWtBranch('');
      setWtTargetDir('');
      await loadRepoDetails(repoPath);
      if (res.createdServer) await refreshAll();
    } catch (err) {
      pushToast('error', 'Worktree creation failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction(false);
    }
  };

  const handleClone = async () => {
    if (!cloneUrl.trim() || !cloneDir.trim()) return;
    setBusyAction(true);
    try {
      const res = await api.cloneGitRepo(cloneUrl.trim(), cloneDir.trim());
      pushToast('success', 'Repository cloned', res.repoPath);
      setCloneOpen(false);
      setCloneUrl('');
      setCloneDir('');
      setRepoPath(res.repoPath);
      await loadRepos();
    } catch (err) {
      pushToast('error', 'Clone failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction(false);
    }
  };

  const handleInit = async () => {
    if (!initDir.trim()) return;
    setBusyAction(true);
    try {
      const res = await api.initGitRepo(initDir.trim());
      pushToast('success', 'Initialized Git repository', res.repoPath);
      setInitOpen(false);
      setInitDir('');
      setRepoPath(res.repoPath);
      await loadRepos();
    } catch (err) {
      pushToast('error', 'Init failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction(false);
    }
  };

  if (!gitAvailable) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="page-title">Git Manager</h1>
          <p className="text-[14px] text-secondary mt-1">Local repository operations, diffs, branches, and parallel worktrees.</p>
        </div>
        <EmptyState
          icon={<FolderGit2 className="w-6 h-6" />}
          title="Git binary not available"
          description="Install git in the host environment to enable ServerHub repository management."
        />
      </div>
    );
  }

  const stagedFiles = status?.changes.filter((c) => c.staged) || [];
  const workingFiles = status?.changes.filter((c) => c.unstaged || c.untracked || c.conflicted) || [];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="page-title">Git Manager</h1>
          <p className="text-[14px] text-secondary mt-1">
            Repositories, side-by-side diffs, branches, stashes, worktrees, and AI commit generation.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            ariaLabel="Active repository"
            className="w-56"
            value={repoPath}
            onChange={(val) => {
              setRepoPath(val);
              void loadRepoDetails(val);
            }}
            options={
              repos.length > 0
                ? repos.map((r) => ({ value: r.relativePath, label: `${r.name} (${r.branch})` }))
                : [{ value: '.', label: 'Workspace Root' }]
            }
          />
          <Button size="sm" variant="outline" icon={<Download className="w-3.5 h-3.5" />} loading={busyAction} onClick={() => handleRemoteSync('fetch')}>
            Fetch
          </Button>
          <Button size="sm" variant="outline" icon={<Download className="w-3.5 h-3.5" />} loading={busyAction} onClick={() => handleRemoteSync('pull')}>
            Pull
          </Button>
          <Button size="sm" variant="outline" icon={<Upload className="w-3.5 h-3.5" />} loading={busyAction} onClick={() => handleRemoteSync('push')}>
            Push
          </Button>
          <Button size="sm" variant="secondary" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => setCloneOpen(true)}>
            Clone
          </Button>
          <Button size="sm" variant="ghost" icon={<FolderGit2 className="w-3.5 h-3.5" />} onClick={() => setInitOpen(true)}>
            Init
          </Button>
          <Button size="sm" variant="ghost" icon={<RefreshCw className="w-3.5 h-3.5" />} loading={loading} onClick={() => loadRepos()}>
            Refresh
          </Button>
        </div>
      </div>

      {/* Discovered Repository Cards (auto-scanned from workspace + added server paths) */}
      {repos.length > 0 && (
        <section aria-label="Discovered Git repositories" className="space-y-2">
          <div className="flex items-center justify-between px-0.5">
            <h2 className="text-[12px] font-semibold uppercase tracking-[0.06em] text-muted">
              Repositories ({repos.length})
            </h2>
            <span className="text-[11px] text-muted">
              Auto-scanned from workspace & server paths
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {repos.map((r) => {
              const isSelected = r.relativePath === repoPath;
              const linkedNames = r.linkedServerIds
                .map((id) => servers.find((s) => s.id === id)?.name)
                .filter((name): name is string => Boolean(name));
              return (
                <button
                  key={r.relativePath}
                  type="button"
                  onClick={() => {
                    setRepoPath(r.relativePath);
                    void loadRepoDetails(r.relativePath);
                  }}
                  aria-pressed={isSelected}
                  className={`text-left rounded-xl glass-card server-card-spring p-4 flex flex-col gap-2.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2 ${
                    isSelected
                      ? 'border-accent ring-1 ring-accent/25'
                      : 'border-border-subtle hover:border-border-strong'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`server-card-icon w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${
                          isSelected
                            ? 'bg-accent/15 border-accent/35 text-accent'
                            : 'bg-elevated border-border-subtle text-secondary'
                        }`}
                      >
                        <FolderGit2 className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="text-[14px] font-semibold text-primary truncate">{r.name}</div>
                        <div className="text-[11.5px] font-mono text-muted truncate">
                          {r.relativePath === '.' ? 'Workspace Root' : r.relativePath}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-mono tabular-nums shrink-0 border ${
                        r.dirtyCount > 0
                          ? 'bg-amber-500/12 border-amber-500/25 text-amber-700 dark:text-amber-300'
                          : 'bg-emerald-500/12 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                      }`}
                    >
                      {r.dirtyCount > 0 ? `${r.dirtyCount} changed` : 'clean'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-secondary">
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-elevated border border-border-subtle text-primary max-w-[150px] truncate">
                      <GitBranchIcon className="w-3 h-3 text-accent shrink-0" />
                      <span className="truncate">{r.branch}</span>
                    </span>
                    {r.shortHash && <span className="text-muted">{r.shortHash}</span>}
                    {(r.ahead > 0 || r.behind > 0) && (
                      <span className="text-muted tabular-nums">
                        {r.ahead > 0 ? `↑${r.ahead}` : ''}
                        {r.ahead > 0 && r.behind > 0 ? ' ' : ''}
                        {r.behind > 0 ? `↓${r.behind}` : ''}
                      </span>
                    )}
                  </div>

                  {linkedNames.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-border-subtle/70">
                      <span className="text-[11px] text-muted mr-0.5">Server:</span>
                      {linkedNames.map((name) => (
                        <span
                          key={name}
                          className="px-1.5 py-0.5 rounded bg-elevated/80 border border-border-subtle text-[11px] text-primary truncate max-w-[160px]"
                        >
                          {name}
                        </span>
                      ))}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Repo Summary Strip */}
      {status && (
        <div className="rounded-xl glass-card px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-accent/12 text-accent text-[12px] font-mono">
              <GitBranchIcon className="w-3.5 h-3.5" />
              {status.branch}
            </span>
            <span className="inline-flex items-center gap-1.5 text-[12px] font-mono text-secondary">
              <GitCommitHorizontal className="w-3.5 h-3.5 text-muted" />
              {status.shortHash}
            </span>
            <span className="text-[13px] text-secondary truncate max-w-md">{status.commitMessage}</span>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[12px] font-mono tabular-nums">
            <span className="text-emerald-700 dark:text-emerald-400">{status.stagedCount} staged</span>
            <span className="text-amber-700 dark:text-amber-400">{status.unstagedCount} modified</span>
            <span className="text-sky-700 dark:text-sky-400">{status.untrackedCount} untracked</span>
            {status.conflictedCount > 0 && (
              <span className="text-error">{status.conflictedCount} conflicted</span>
            )}
            {(status.ahead > 0 || status.behind > 0) && (
              <span className="text-muted">
                +{status.ahead} / -{status.behind}
              </span>
            )}
          </div>
        </div>
      )}

      {loading && repos.length === 0 ? (
        <div className="space-y-4">
          <div className="rounded-xl glass-card px-4 py-3 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Skeleton className="h-6 w-24 rounded-md" />
              <Skeleton className="h-4 w-16" />
              <Skeleton className="h-4 w-48" />
            </div>
            <Skeleton className="h-4 w-36" />
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-4 space-y-4">
              <PanelSkeleton lines={4} heightClass="min-h-[170px]" />
              <PanelSkeleton lines={5} heightClass="min-h-[210px]" />
            </div>
            <div className="lg:col-span-8">
              <PanelSkeleton lines={9} heightClass="min-h-[396px]" />
            </div>
          </div>
        </div>
      ) : repos.length === 0 ? (
        <EmptyState
          icon={<FolderGit2 className="w-6 h-6" />}
          title="No Git repositories detected"
          description="Initialize a repository in a workspace folder or clone a remote repository to get started."
          primaryAction={
            <Button variant="primary" onClick={() => setInitOpen(true)}>
              Initialize Repo
            </Button>
          }
          secondaryAction={
            <Button variant="outline" onClick={() => setCloneOpen(true)}>
              Clone Remote
            </Button>
          }
        />
      ) : (
        <>
          <Tabs
            activeId={activeTab}
            onChange={(id) => setActiveTab(id as GitTab)}
            tabs={[
              { id: 'changes', label: 'Changes & Diff', count: status?.changes.length || 0 },
              { id: 'branches', label: 'Branches & Stashes', count: branches.length },
              { id: 'worktrees', label: 'Worktrees', count: worktrees.length },
              { id: 'history', label: 'History & Blame', count: commits.length },
              { id: 'gitignore', label: '.gitignore' },
            ]}
          />

          {/* Tab 1: Changes & Diff */}
          {activeTab === 'changes' && (() => {
            const diffOpen = Boolean(selectedFile || inspectedCommitLabel);
            const toggleFileDiff = (file: GitFileChange) => {
              setInspectedCommitLabel(null);
              setAiDiffSummary(null);
              setSelectedFile((prev) => (prev?.path === file.path && prev.staged === file.staged && prev.unstaged === file.unstaged ? null : file));
            };
            const closeDiff = () => {
              setSelectedFile(null);
              setInspectedCommitLabel(null);
              setDiffText('');
              setAiDiffSummary(null);
            };
            return (
            <div className={diffOpen ? 'grid grid-cols-1 lg:grid-cols-12 gap-4' : 'space-y-4'}>
              <div className={diffOpen ? 'lg:col-span-4 space-y-4' : 'space-y-4'}>
                {/* Commit Box */}
                <div className="rounded-xl glass-card p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-medium text-primary">Commit Changes</span>
                    <Button
                      size="xs"
                      variant="outline"
                      icon={<Bot className="w-3.5 h-3.5 text-accent" />}
                      loading={busyAction}
                      onClick={handleAiCommitMsg}
                    >
                      Generate Msg
                    </Button>
                  </div>
                  <textarea
                    aria-label="Git commit message"
                    rows={3}
                    value={commitMessage}
                    onChange={(e) => setCommitMessage(e.target.value)}
                    placeholder="feat(api): add health check endpoint"
                    className="w-full rounded-lg border border-border-subtle bg-app px-3 py-2 text-[13px] text-primary placeholder:text-muted focus:border-accent focus:outline-none"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 text-[12px] text-secondary cursor-pointer">
                      <Switch checked={amendCommit} onChange={setAmendCommit} ariaLabel="Amend previous commit" />
                      <span>Amend HEAD</span>
                    </label>
                    <Button
                      size="sm"
                      variant="primary"
                      icon={<Check className="w-3.5 h-3.5" />}
                      loading={busyAction}
                      onClick={handleCommit}
                    >
                      Commit ({stagedFiles.length})
                    </Button>
                  </div>
                </div>

                {/* Staged */}
                <div className="rounded-xl glass-card p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-medium text-primary">
                      Staged ({stagedFiles.length})
                    </span>
                    {stagedFiles.length > 0 && (
                      <Button size="xs" variant="ghost" onClick={() => handleUnstage([], true)}>
                        Unstage All
                      </Button>
                    )}
                  </div>
                  {stagedFiles.length === 0 ? (
                    <div className="text-[12px] text-muted py-2">No staged changes.</div>
                  ) : (
                    <div className={`space-y-1 overflow-y-auto ${diffOpen ? 'max-h-44' : 'max-h-72'}`}>
                      {stagedFiles.map((f) => (
                        <div
                          key={`staged-${f.path}`}
                          className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-[12px] ${
                            selectedFile?.path === f.path ? 'bg-elevated text-primary' : 'text-secondary hover:bg-hover/60'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => toggleFileDiff(f)}
                            className="flex items-center gap-2 min-w-0 text-left flex-1 cursor-pointer"
                          >
                            <span className="font-mono text-emerald-700 dark:text-emerald-400 shrink-0">{f.indexStatus}</span>
                            <span className="font-mono truncate">{f.path}</span>
                          </button>
                          <button
                            type="button"
                            title="Unstage file"
                            aria-label={`Unstage ${f.path}`}
                            onClick={() => handleUnstage([f.path])}
                            className="apple-btn apple-btn-ghost p-1 rounded-md text-muted hover:text-primary cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Unstaged / Untracked / Conflicted */}
                <div className="rounded-xl glass-card p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-medium text-primary">
                      Working Changes ({workingFiles.length})
                    </span>
                    {workingFiles.length > 0 && (
                      <Button size="xs" variant="ghost" onClick={() => handleStage([], true)}>
                        Stage All
                      </Button>
                    )}
                  </div>
                  {workingFiles.length === 0 ? (
                    <div className="text-[12px] text-muted py-2">Working tree clean.</div>
                  ) : (
                    <div className={`space-y-1 overflow-y-auto ${diffOpen ? 'max-h-60' : 'max-h-[420px]'}`}>
                      {workingFiles.map((f) => (
                        <div
                          key={`wt-${f.path}`}
                          className={`flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg text-[12px] ${
                            selectedFile?.path === f.path ? 'bg-elevated text-primary' : 'text-secondary hover:bg-hover/60'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => toggleFileDiff(f)}
                            className="flex items-center gap-2 min-w-0 text-left flex-1 cursor-pointer"
                          >
                            <span
                              className={`font-mono shrink-0 ${
                                f.conflicted
                                  ? 'text-error'
                                  : f.untracked
                                  ? 'text-sky-700 dark:text-sky-400'
                                  : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              {f.untracked ? '??' : f.worktreeStatus || f.indexStatus}
                            </span>
                            <span className="font-mono truncate">{f.path}</span>
                          </button>
                          <div className="flex items-center gap-1 shrink-0">
                            {f.conflicted && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleResolveConflict(f.path, 'ours')}
                                  className="apple-btn apple-btn-outline px-1.5 py-0.5 rounded-md text-accent text-[10px] font-mono cursor-pointer"
                                >
                                  Ours
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleResolveConflict(f.path, 'theirs')}
                                  className="apple-btn apple-btn-outline px-1.5 py-0.5 rounded-md text-sky-700 dark:text-sky-400 text-[10px] font-mono cursor-pointer"
                                >
                                  Theirs
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              title="Stage file"
                              aria-label={`Stage ${f.path}`}
                              onClick={() => handleStage([f.path])}
                              className="apple-btn apple-btn-ghost p-1 rounded-md text-muted hover:text-emerald-700 dark:hover:text-emerald-400 cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Discard changes"
                              aria-label={`Discard ${f.path}`}
                              onClick={() => handleDiscard(f)}
                              className="apple-btn apple-btn-ghost p-1 rounded-md text-muted hover:text-error cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Diff Viewer (renders only after clicking a file or commit) */}
              {diffOpen && (
              <div className="lg:col-span-8 rounded-xl glass-card flex flex-col overflow-hidden">
                <div className="px-4 py-3 border-b border-border-subtle flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileCode2 className="w-4 h-4 text-accent shrink-0" />
                    <span className="font-mono text-[13px] text-primary truncate">
                      {selectedFile ? selectedFile.path : inspectedCommitLabel}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {selectedFile && !selectedFile.untracked && (
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => handleInspectBlame(selectedFile.path)}
                      >
                        Blame
                      </Button>
                    )}
                    <Button
                      size="xs"
                      variant="outline"
                      icon={<Bot className="w-3.5 h-3.5 text-accent" />}
                      loading={busyAction}
                      onClick={handleExplainDiff}
                    >
                      AI Review
                    </Button>
                    <div className="apple-segment-group">
                      <button
                        type="button"
                        aria-label="Zoom out diff"
                        title="Zoom out diff"
                        disabled={diffZoom <= 75}
                        onClick={() => setDiffZoom((z) => Math.max(75, z - 15))}
                        className="apple-btn apple-btn-ghost p-1 rounded-lg disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
                      >
                        <ZoomOut className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Reset diff zoom"
                        title="Reset diff zoom"
                        onClick={() => setDiffZoom(100)}
                        className="apple-btn apple-btn-ghost px-1.5 py-0.5 rounded-md font-mono tabular-nums text-[11px] cursor-pointer"
                      >
                        {diffZoom}%
                      </button>
                      <button
                        type="button"
                        aria-label="Zoom in diff"
                        title="Zoom in diff"
                        disabled={diffZoom >= 150}
                        onClick={() => setDiffZoom((z) => Math.min(150, z + 15))}
                        className="apple-btn apple-btn-ghost p-1 rounded-lg disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
                      >
                        <ZoomIn className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <Button
                      size="xs"
                      variant={diffMode === 'unified' ? 'secondary' : 'ghost'}
                      onClick={() => setDiffMode('unified')}
                    >
                      Unified
                    </Button>
                    <Button
                      size="xs"
                      variant={diffMode === 'split' ? 'secondary' : 'ghost'}
                      icon={<Split className="w-3 h-3" />}
                      onClick={() => setDiffMode('split')}
                    >
                      Side-by-Side
                    </Button>
                    <button
                      type="button"
                      aria-label="Close diff viewer"
                      title="Close diff"
                      onClick={closeDiff}
                      className="apple-btn apple-btn-ghost p-1.5 rounded-lg text-muted hover:text-primary cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {aiDiffSummary && (
                  <div className="px-4 py-2.5 border-b border-border-subtle bg-accent/8 text-[12px] text-primary space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-accent">
                        Diff Summary ({aiDiffSummary.source === 'ollama' ? 'Local Ollama' : 'Offline Analyzer'})
                      </span>
                      <button
                        type="button"
                        onClick={() => setAiDiffSummary(null)}
                        className="apple-btn apple-btn-ghost px-2 py-0.5 rounded-md text-[11px] cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                    <p className="whitespace-pre-wrap text-secondary">{aiDiffSummary.text}</p>
                  </div>
                )}

                <div
                  className="flex-1 overflow-auto bg-app font-mono min-h-[380px] max-h-[620px] apple-surface-zoom"
                  style={{
                    fontSize: `${(12 * diffZoom) / 100}px`,
                    lineHeight: `${(20 * diffZoom) / 100}px`,
                  }}
                >
                  {diffLoading && !diffText ? (
                    <div className="p-4">
                      <PanelSkeleton lines={8} heightClass="min-h-[340px]" />
                    </div>
                  ) : !diffText.trim() ? (
                    <div className="p-8 text-center text-muted text-[13px] font-sans">
                      Select a modified file or make changes in the workspace to inspect the diff.
                    </div>
                  ) : diffMode === 'unified' ? (
                    <div className="p-3 space-y-0.5">
                      {diffText.split(/\r?\n/).map((line, i) => (
                        <div
                          key={i}
                          className={`px-2 whitespace-pre-wrap break-all rounded-sm ${
                            line.startsWith('+') && !line.startsWith('+++')
                              ? 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
                              : line.startsWith('-') && !line.startsWith('---')
                              ? 'bg-rose-500/12 text-rose-800 dark:text-rose-300'
                              : line.startsWith('@@')
                              ? 'text-sky-700 dark:text-sky-400 bg-sky-500/10 my-1'
                              : 'text-secondary'
                          }`}
                        >
                          {line || ' '}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="divide-y divide-border-subtle/40">
                      {splitRows.map((row, idx) => (
                        <div key={idx} className="grid grid-cols-2 divide-x divide-border-subtle/50">
                          <div
                            className={`flex gap-2 px-2 py-0.5 ${
                              row.kind === 'del'
                                ? 'bg-rose-500/12 text-rose-800 dark:text-rose-300'
                                : row.kind === 'meta'
                                ? 'bg-sky-500/10 text-sky-700 dark:text-sky-400'
                                : 'text-secondary'
                            }`}
                          >
                            <span className="w-8 text-right text-muted select-none shrink-0">{row.leftNum}</span>
                            <span className="whitespace-pre-wrap break-all">{row.leftText || ' '}</span>
                          </div>
                          <div
                            className={`flex gap-2 px-2 py-0.5 ${
                              row.kind === 'add'
                                ? 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
                                : row.kind === 'meta'
                                ? 'bg-sky-500/10 text-sky-700 dark:text-sky-400'
                                : 'text-secondary'
                            }`}
                          >
                            <span className="w-8 text-right text-muted select-none shrink-0">{row.rightNum}</span>
                            <span className="whitespace-pre-wrap break-all">{row.rightText || ' '}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              )}
            </div>
            );
          })()}

          {/* Tab 2: Branches, Stashes, Remotes & Tags */}
          {activeTab === 'branches' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Branches */}
              <div className="rounded-xl glass-card p-4 space-y-3">
                <div className="text-[14px] font-medium text-primary">Branches</div>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    aria-label="New branch name"
                    className="flex-1 min-w-[160px]"
                    placeholder="feature/new-endpoint"
                    value={newBranchName}
                    onChange={(e) => setNewBranchName(e.target.value)}
                  />
                  <Button
                    size="sm"
                    variant="primary"
                    icon={<Plus className="w-3.5 h-3.5" />}
                    disabled={!newBranchName.trim()}
                    onClick={() => handleBranchAction('create', { name: newBranchName.trim() })}
                  >
                    Create Branch
                  </Button>
                </div>

                {status && (
                  <div className="flex items-center gap-2 pt-1">
                    <Input
                      aria-label="Rename current branch"
                      className="flex-1"
                      placeholder={`Rename "${status.branch}" to...`}
                      value={renameTarget}
                      onChange={(e) => setRenameTarget(e.target.value)}
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!renameTarget.trim()}
                      onClick={() => handleBranchAction('rename', { newName: renameTarget.trim() })}
                    >
                      Rename Current
                    </Button>
                  </div>
                )}

                <div className="divide-y divide-border-subtle border border-border-subtle rounded-lg max-h-72 overflow-y-auto">
                  {branches.map((b) => (
                    <div key={b.name} className="px-3 py-2.5 flex items-center justify-between gap-2 text-[12px]">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className={`font-mono font-medium ${b.isCurrent ? 'text-accent' : 'text-primary'}`}>
                            {b.name}
                          </span>
                          {b.isCurrent && (
                            <span className="px-1.5 py-0.5 rounded bg-accent/15 text-accent text-[10px] font-mono">
                              HEAD
                            </span>
                          )}
                          {b.isRemote && (
                            <span className="px-1.5 py-0.5 rounded bg-elevated text-muted text-[10px] font-mono">
                              remote
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-muted truncate">
                          {b.commitHash} {b.subject}
                        </div>
                      </div>
                      {!b.isCurrent && !b.isRemote && (
                        <div className="flex items-center gap-1 shrink-0">
                          <Button size="xs" variant="secondary" onClick={() => handleBranchAction('switch', { name: b.name })}>
                            Checkout
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            icon={<GitMerge className="w-3 h-3" />}
                            onClick={() => handleBranchAction('merge', { name: b.name })}
                          >
                            Merge
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => handleBranchAction('rebase', { name: b.name })}
                          >
                            Rebase
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => handleBranchAction('delete', { name: b.name })}
                          >
                            <Trash2 className="w-3.5 h-3.5 text-error" />
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Stashes, Remotes & Tags */}
              <div className="space-y-4">
                <div className="rounded-xl glass-card p-4 space-y-3">
                  <div className="flex items-center gap-2 text-[14px] font-medium text-primary">
                    <Archive className="w-4 h-4 text-accent" />
                    <span>Stashes</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      aria-label="Stash message"
                      className="flex-1"
                      placeholder="WIP description..."
                      value={stashMessage}
                      onChange={(e) => setStashMessage(e.target.value)}
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        setBusyAction(true);
                        try {
                          await api.gitStashAction(repoPath, 'push', {
                            message: stashMessage.trim() || undefined,
                            includeUntracked: true,
                          });
                          setStashMessage('');
                          await loadRepoDetails(repoPath);
                          pushToast('success', 'Changes stashed');
                        } catch (err) {
                          pushToast('error', 'Stash failed', err instanceof Error ? err.message : undefined);
                        } finally {
                          setBusyAction(false);
                        }
                      }}
                    >
                      Stash All
                    </Button>
                  </div>
                  {stashes.length === 0 ? (
                    <div className="text-[12px] text-muted">No stashes saved.</div>
                  ) : (
                    <div className="divide-y divide-border-subtle border border-border-subtle rounded-lg max-h-40 overflow-y-auto">
                      {stashes.map((s) => (
                        <div key={s.ref} className="px-3 py-2 flex items-center justify-between gap-2 text-[12px]">
                          <div className="min-w-0">
                            <div className="font-mono text-primary truncate">{s.message}</div>
                            <div className="text-[11px] font-mono text-muted">{s.ref}</div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={async () => {
                                await api.gitStashAction(repoPath, 'apply', { index: s.index });
                                await loadRepoDetails(repoPath);
                                pushToast('success', `Applied ${s.ref}`);
                              }}
                            >
                              Apply
                            </Button>
                            <Button
                              size="xs"
                              variant="secondary"
                              onClick={async () => {
                                await api.gitStashAction(repoPath, 'pop', { index: s.index });
                                await loadRepoDetails(repoPath);
                                pushToast('success', `Popped ${s.ref}`);
                              }}
                            >
                              Pop
                            </Button>
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={async () => {
                                await api.gitStashAction(repoPath, 'drop', { index: s.index });
                                await loadRepoDetails(repoPath);
                              }}
                            >
                              Drop
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-xl glass-card p-4 space-y-3">
                  <div className="flex items-center gap-2 text-[14px] font-medium text-primary">
                    <Globe className="w-4 h-4 text-accent" />
                    <span>Remotes & Tags</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      aria-label="Remote name"
                      className="w-24"
                      placeholder="origin"
                      value={newRemoteName}
                      onChange={(e) => setNewRemoteName(e.target.value)}
                    />
                    <Input
                      aria-label="Remote URL"
                      className="flex-1"
                      placeholder="https://github.com/org/repo.git"
                      value={newRemoteUrl}
                      onChange={(e) => setNewRemoteUrl(e.target.value)}
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!newRemoteName.trim() || !newRemoteUrl.trim()}
                      onClick={async () => {
                        try {
                          await api.addGitRemote(repoPath, newRemoteName.trim(), newRemoteUrl.trim());
                          setNewRemoteUrl('');
                          await loadRepoDetails(repoPath);
                        } catch (err) {
                          pushToast('error', 'Failed to add remote', err instanceof Error ? err.message : undefined);
                        }
                      }}
                    >
                      Add
                    </Button>
                  </div>
                  <div className="space-y-1">
                    {remotes.map((r) => (
                      <div key={r.name} className="flex items-center justify-between text-[12px] px-2.5 py-1.5 rounded bg-elevated/40">
                        <span className="font-mono text-primary truncate">
                          {r.name}: {r.fetchUrl}
                        </span>
                        <button
                          type="button"
                          aria-label={`Remove remote ${r.name}`}
                          onClick={async () => {
                            await api.removeGitRemote(repoPath, r.name);
                            await loadRepoDetails(repoPath);
                          }}
                          className="apple-btn apple-btn-ghost p-1 rounded-md text-muted hover:text-error cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="pt-2 border-t border-border-subtle flex items-center gap-2">
                    <Input
                      aria-label="Tag name"
                      className="w-32"
                      placeholder="v1.0.0"
                      value={newTagName}
                      onChange={(e) => setNewTagName(e.target.value)}
                    />
                    <Input
                      aria-label="Tag annotation"
                      className="flex-1"
                      placeholder="Optional release note"
                      value={newTagMessage}
                      onChange={(e) => setNewTagMessage(e.target.value)}
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      icon={<Tag className="w-3.5 h-3.5" />}
                      disabled={!newTagName.trim()}
                      onClick={async () => {
                        try {
                          await api.createGitTag(repoPath, newTagName.trim(), newTagMessage.trim() || undefined);
                          setNewTagName('');
                          setNewTagMessage('');
                          await loadRepoDetails(repoPath);
                        } catch (err) {
                          pushToast('error', 'Failed to create tag', err instanceof Error ? err.message : undefined);
                        }
                      }}
                    >
                      Tag
                    </Button>
                  </div>
                  {tags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {tags.slice(0, 12).map((t) => (
                        <span key={t.name} className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-elevated text-[11px] font-mono text-secondary">
                          {t.name}
                          <button
                            type="button"
                            aria-label={`Delete tag ${t.name}`}
                            onClick={async () => {
                              await api.deleteGitTag(repoPath, t.name);
                              await loadRepoDetails(repoPath);
                            }}
                            className="hover:text-error cursor-pointer"
                          >
                            x
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Tab 3: Worktrees + Branch Server Launcher */}
          {activeTab === 'worktrees' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-5 rounded-xl glass-card p-4 space-y-3">
                <div className="text-[14px] font-medium text-primary">Create Parallel Worktree</div>
                <p className="text-[12px] text-secondary">
                  Run separate branches simultaneously in dedicated directories with automatic conflict-free server ports.
                </p>
                <div className="space-y-2.5">
                  <div>
                    <label className="text-[12px] text-secondary block mb-1">Branch Name</label>
                    <Input
                      aria-label="Worktree branch name"
                      placeholder="feat/payments-v2"
                      value={wtBranch}
                      onChange={(e) => {
                        setWtBranch(e.target.value);
                        if (!wtTargetDir) {
                          setWtTargetDir(`worktrees/${e.target.value.replace(/[^a-zA-Z0-9_-]/g, '-')}`);
                        }
                      }}
                    />
                  </div>
                  <div>
                    <label className="text-[12px] text-secondary block mb-1">Workspace Directory</label>
                    <Input
                      aria-label="Worktree target directory"
                      mono
                      placeholder="worktrees/payments-v2"
                      value={wtTargetDir}
                      onChange={(e) => setWtTargetDir(e.target.value)}
                    />
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[12px] text-secondary">Create new branch</span>
                    <Switch checked={wtCreateBranch} onChange={setWtCreateBranch} ariaLabel="Create new branch for worktree" />
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] text-secondary">Register branch ServerHub server</span>
                    <Switch checked={wtLaunchServer} onChange={setWtLaunchServer} ariaLabel="Register branch server" />
                  </div>
                  {wtLaunchServer && (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <Select
                        ariaLabel="Branch server runtime"
                        value={wtServerRuntime}
                        onChange={(v) => setWtServerRuntime(v as ManagedServer['runtime'])}
                        options={[
                          { value: 'node', label: 'Node.js' },
                          { value: 'python', label: 'Python' },
                          { value: 'bun', label: 'Bun' },
                          { value: 'go', label: 'Go' },
                          { value: 'custom', label: 'Custom' },
                        ]}
                      />
                      <Input
                        aria-label="Branch server startup command"
                        mono
                        value={wtServerCommand}
                        onChange={(e) => setWtServerCommand(e.target.value)}
                      />
                    </div>
                  )}
                  <Button
                    variant="primary"
                    className="w-full"
                    loading={busyAction}
                    icon={<Plus className="w-4 h-4" />}
                    onClick={handleCreateWorktree}
                  >
                    Create Worktree
                  </Button>
                </div>
              </div>

              <div className="lg:col-span-7 rounded-xl glass-card p-4 space-y-3">
                <div className="text-[14px] font-medium text-primary">Active Worktrees ({worktrees.length})</div>
                <div className="divide-y divide-border-subtle border border-border-subtle rounded-lg">
                  {worktrees.map((wt) => (
                    <div key={wt.path} className="px-3.5 py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[13px] font-medium text-primary">{wt.branch}</span>
                          {wt.isMain && (
                            <span className="px-1.5 py-0.5 rounded bg-accent/15 text-accent text-[10px] font-mono">
                              main
                            </span>
                          )}
                          {wt.linkedServerId && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 text-[10px] font-mono">
                              Server :{wt.linkedServerPort || 'auto'}
                            </span>
                          )}
                        </div>
                        <div className="text-[12px] font-mono text-secondary truncate">{wt.relativePath}</div>
                        <div className="text-[11px] font-mono text-muted">HEAD {wt.commitHash}</div>
                      </div>
                      {!wt.isMain && (
                        <Button
                          size="xs"
                          variant="danger"
                          onClick={async () => {
                            try {
                              await api.removeGitWorktree(repoPath, wt.relativePath, true);
                              pushToast('info', 'Removed worktree', wt.relativePath);
                              await loadRepoDetails(repoPath);
                            } catch (err) {
                              pushToast('error', 'Remove failed', err instanceof Error ? err.message : undefined);
                            }
                          }}
                        >
                          Remove
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Tab 4: Commit History, Rollback & Blame */}
          {activeTab === 'history' && (
            <div className="space-y-4">
              {blameLines.length > 0 && (
                <div className="rounded-xl glass-card overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-border-subtle flex items-center justify-between">
                    <span className="font-mono text-[12px] text-primary">Git Blame: {blameFile}</span>
                    <Button size="xs" variant="ghost" onClick={() => setBlameLines([])}>
                      Close Blame
                    </Button>
                  </div>
                  <div className="max-h-72 overflow-y-auto font-mono text-[11px] divide-y divide-border-subtle/40 bg-app">
                    {blameLines.map((b) => (
                      <div key={b.lineNumber} className="grid grid-cols-12 gap-2 px-3 py-1">
                        <span className="col-span-1 text-muted tabular-nums">{b.lineNumber}</span>
                        <span className="col-span-1 text-accent">{b.commitHash}</span>
                        <span className="col-span-2 text-secondary truncate">{b.author}</span>
                        <span className="col-span-2 text-muted">{b.date}</span>
                        <span className="col-span-6 text-primary whitespace-pre-wrap break-all">{b.content}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="rounded-xl glass-card overflow-hidden">
                <div className="px-4 py-3 border-b border-border-subtle flex items-center gap-2 text-[14px] font-medium text-primary">
                  <History className="w-4 h-4 text-accent" />
                  <span>Commit History</span>
                </div>
                <div className="divide-y divide-border-subtle max-h-[500px] overflow-y-auto">
                  {commits.map((c) => (
                    <div key={c.hash} className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[12px] text-accent">{c.shortHash}</span>
                          <span className="text-[13px] font-medium text-primary">{c.subject}</span>
                          {c.refs.map((r) => (
                            <span key={r} className="px-1.5 py-0.5 rounded bg-elevated text-[10px] font-mono text-secondary">
                              {r}
                            </span>
                          ))}
                        </div>
                        <div className="text-[11px] text-muted">
                          {c.authorName} - {new Date(c.date).toLocaleString()}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={async () => {
                            setSelectedFile(null);
                            setInspectedCommitLabel(`${c.shortHash} — ${c.subject}`);
                            setDiffLoading(true);
                            setActiveTab('changes');
                            try {
                              const res = await api.getGitDiff(repoPath, { commitHash: c.hash });
                              setDiffText(res.diff);
                            } catch {
                              setDiffText('');
                            } finally {
                              setDiffLoading(false);
                            }
                          }}
                        >
                          Inspect Diff
                        </Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          icon={<RotateCcw className="w-3 h-3" />}
                          onClick={async () => {
                            try {
                              await api.rollbackGitVersion(repoPath, c.hash, 'checkout');
                              pushToast('info', `Checked out commit ${c.shortHash}`);
                              await loadRepoDetails(repoPath);
                            } catch (err) {
                              pushToast('error', 'Checkout failed', err instanceof Error ? err.message : undefined);
                            }
                          }}
                        >
                          Checkout
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Tab 5: .gitignore Editor */}
          {activeTab === 'gitignore' && (
            <div className="rounded-xl glass-card p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[14px] font-medium text-primary">.gitignore Editor</div>
                  <div className="text-[12px] text-secondary">Manage ignored build artifacts and secrets for {repoPath}.</div>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      setGitignoreContent((prev) =>
                        `${prev.trimEnd()}\nnode_modules/\ndist/\n.env\n.env.local\n`.trimStart()
                      )
                    }
                  >
                    + Node Preset
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      setGitignoreContent((prev) =>
                        `${prev.trimEnd()}\n__pycache__/\n.venv/\n*.pyc\n`.trimStart()
                      )
                    }
                  >
                    + Python Preset
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    icon={<Save className="w-3.5 h-3.5" />}
                    onClick={async () => {
                      await api.writeGitignore(repoPath, gitignoreContent);
                      pushToast('success', 'Saved .gitignore');
                      await loadRepoDetails(repoPath);
                    }}
                  >
                    Save .gitignore
                  </Button>
                </div>
              </div>
              <textarea
                aria-label="Repository .gitignore contents"
                rows={14}
                value={gitignoreContent}
                onChange={(e) => setGitignoreContent(e.target.value)}
                className="w-full rounded-lg border border-border-subtle bg-app p-3 font-mono text-[12px] text-primary focus:border-accent focus:outline-none"
              />
            </div>
          )}
        </>
      )}

      {/* Clone Dialog */}
      <Dialog open={cloneOpen} onClose={() => setCloneOpen(false)} title="Clone Git Repository">
        <div className="space-y-3">
          <div>
            <label className="text-[12px] text-secondary block mb-1">Repository URL (HTTPS or SSH)</label>
            <Input
              aria-label="Clone repository URL"
              mono
              placeholder="https://github.com/user/project.git"
              value={cloneUrl}
              onChange={(e) => setCloneUrl(e.target.value)}
            />
          </div>
          <div>
            <label className="text-[12px] text-secondary block mb-1">Target Workspace Subfolder</label>
            <Input
              aria-label="Target workspace subfolder"
              mono
              placeholder="projects/my-service"
              value={cloneDir}
              onChange={(e) => setCloneDir(e.target.value)}
            />
          </div>
          <div className="flex items-center justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setCloneOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={busyAction} onClick={handleClone}>
              Clone Repository
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Init Dialog */}
      <Dialog open={initOpen} onClose={() => setInitOpen(false)} title="Initialize Git Repository">
        <div className="space-y-3">
          <div className="rounded-lg border border-warning/35 bg-warning/10 p-2.5 flex items-start gap-2 text-[12px] text-warning">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <span>Directory is safely confined inside the ServerHub workspace root.</span>
          </div>
          <div>
            <label className="text-[12px] text-secondary block mb-1">Workspace Folder Path</label>
            <Input
              aria-label="Initialize directory path"
              mono
              placeholder="apps/new-api"
              value={initDir}
              onChange={(e) => setInitDir(e.target.value)}
            />
          </div>
          <div className="flex items-center justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setInitOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={busyAction} onClick={handleInit}>
              Initialize
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
