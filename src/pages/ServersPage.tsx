import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Box,
  Copy,
  Database,
  Download,
  Edit3,
  ExternalLink,
  FolderOpen,
  FolderPlus,
  GitBranch,
  GitCommitHorizontal,
  HeartPulse,
  Layers,
  LayoutGrid,
  List,
  MoreHorizontal,
  OctagonX,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Server,
  Sparkles,
  Square,
  Terminal as TerminalIcon,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  GitCommit,
  GitStatusResult,
  IncidentEvent,
  ManagedServer,
  ServerRepoLink,
} from '../shared/types';
import { buildPartitionEnvVars } from '../shared/partitions';
import { api } from '../lib/api';
import { formatDuration, formatMb, formatTimestamp } from '../lib/format';
import { useServerHub } from '../context/ServerHubContext';
import { DockerPanel } from '../components/servers/DockerPanel';
import { PartitionsOverviewPanel } from '../components/servers/PartitionsOverviewPanel';
import { ServerTerminalPanel } from '../components/servers/ServerTerminalPanel';
import { GitStatusBadges } from '../components/servers/GitStatusBadges';
import { GitBranchSwitcher } from '../components/servers/GitBranchSwitcher';
import { AnsiOutput } from '../components/terminal/AnsiOutput';
import { useServerGitStatuses } from '../hooks/useServerGitStatuses';
import { ServerFormDialog } from '../components/modals/ServerModals';
import { QuickSshModal } from '../components/modals/QuickSshModal';
import { DataTable, type Column } from '../components/ui/DataTable';
import { ContextMenu, ResizableSplit } from '../components/ui/DialogAndMenu';
import {
  Button,
  EmptyState,
  FilterBar,
  ListRowsSkeleton,
  SearchField,
  Select,
  StatusIndicator,
  Switch,
  Tabs,
} from '../components/ui/Primitives';
import { ALL_RUNTIME_OPTIONS, RUNTIME_LABELS, RuntimeIcon } from '../components/ui/RuntimeIcon';
import { useToast } from '../components/ui/Toast';

export function ServersPage() {
  const {
    loading,
    servers,
    groups,
    logs,
    envVars,
    settings,
    setRoute,
    setAddServerModalOpen,
    setImportConfigModalOpen,
    startServer,
    stopServer,
    forceStopServer,
    restartServer,
    checkServerHealth,
    updateServer,
    deleteServer,
    refreshAll,
    serverCardTarget,
    clearServerCardTarget,
    navigateToLogs,
  } = useServerHub();
  const { pushToast } = useToast();
  const { statusByServerId: gitStatusByServer, refresh: refreshGitStatuses } = useServerGitStatuses(
    servers,
    settings.integrations.gitIntegration
  );

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'running' | 'stopped' | 'issue'>('all');
  const [groupFilter, setGroupFilter] = useState('all');
  const [runtimeFilter, setRuntimeFilter] = useState('all');
  const [pageSection, setPageSection] = useState<'processes' | 'partitions' | 'docker'>('processes');
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('grid');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<'overview' | 'terminal' | 'logs' | 'partitions' | 'env' | 'repo'>('overview');
  const [editingServer, setEditingServer] = useState<ManagedServer | null>(null);
  const [quickSshOpen, setQuickSshOpen] = useState(false);
  const [partitionBusy, setPartitionBusy] = useState(false);
  const [logCommitFilter, setLogCommitFilter] = useState<string>('all');
  const [repoLoading, setRepoLoading] = useState(false);
  const [repoBusy, setRepoBusy] = useState(false);
  const [repoData, setRepoData] = useState<{
    link: ServerRepoLink | null;
    head: {
      isRepo: boolean;
      repoPath: string | null;
      branch: string | null;
      commitHash: string | null;
      shortHash: string | null;
    };
    status: GitStatusResult | null;
    commits: GitCommit[];
    incidents: IncidentEvent[];
  } | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return servers.filter((s) => {
      if (statusFilter === 'running' && s.status !== 'running') return false;
      if (statusFilter === 'stopped' && s.status !== 'stopped') return false;
      if (statusFilter === 'issue' && s.status !== 'error' && s.status !== 'warning') return false;
      if (groupFilter !== 'all' && s.groupId !== groupFilter) return false;
      if (runtimeFilter !== 'all' && s.runtime !== runtimeFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.command.toLowerCase().includes(q) ||
        s.cwd.toLowerCase().includes(q) ||
        String(s.port || '').includes(q)
      );
    });
  }, [groupFilter, runtimeFilter, search, servers, statusFilter]);

  const selectedServer = useMemo(
    () => servers.find((s) => s.id === selectedId) || null,
    [selectedId, servers]
  );

  const loadRepoLink = useCallback(async (serverId: string) => {
    setRepoLoading(true);
    try {
      const data = await api.getServerRepoLink(serverId);
      setRepoData(data);
    } catch {
      setRepoData(null);
    } finally {
      setRepoLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!serverCardTarget) return;
    setPageSection('processes');
    setSelectedId(serverCardTarget.serverId);
    if (serverCardTarget.tab) setInspectorTab(serverCardTarget.tab);
    clearServerCardTarget();
  }, [clearServerCardTarget, serverCardTarget]);

  useEffect(() => {
    setLogCommitFilter('all');
    if (selectedServer) {
      void loadRepoLink(selectedServer.id);
    } else {
      setRepoData(null);
    }
  }, [loadRepoLink, selectedServer]);

  const selectedLogs = useMemo(
    () => (selectedServer ? logs.filter((l) => l.serverId === selectedServer.id).slice(-80) : []),
    [logs, selectedServer]
  );

  const logCommitOptions = useMemo(() => {
    const unique = Array.from(new Set(selectedLogs.map((l) => l.commitHash).filter(Boolean))) as string[];
    return unique;
  }, [selectedLogs]);

  const filteredSelectedLogs = useMemo(() => {
    if (logCommitFilter === 'all') return selectedLogs;
    return selectedLogs.filter((l) => l.commitHash === logCommitFilter);
  }, [logCommitFilter, selectedLogs]);

  const selectedEnvs = useMemo(
    () => (selectedServer ? envVars.filter((v) => v.scope === selectedServer.id) : []),
    [envVars, selectedServer]
  );

  const selectedPartitionEnvPreview = useMemo(
    () => (selectedServer ? Object.entries(buildPartitionEnvVars(selectedServer, { maskSecrets: true })) : []),
    [selectedServer]
  );

  const copyText = (text: string, label: string) => {
    navigator.clipboard?.writeText(text);
    pushToast('info', `${label} copied`);
  };

  const handleAutoIsolateSelected = async () => {
    if (!selectedServer) return;
    setPartitionBusy(true);
    try {
      await api.autoPartitionServer(selectedServer.id, {
        redis: true,
        database: true,
        databaseEngine: selectedServer.partitions?.database?.engine || 'sqlite',
        qdrant: true,
      });
      await refreshAll();
      pushToast('success', `Isolated partitions for ${selectedServer.name}`);
    } catch (err) {
      pushToast('error', 'Failed to isolate partitions', err instanceof Error ? err.message : undefined);
    } finally {
      setPartitionBusy(false);
    }
  };

  const handleProvisionSelected = async (createCompanions: boolean) => {
    if (!selectedServer) return;
    setPartitionBusy(true);
    try {
      const res = await api.provisionServerPartitions(selectedServer.id, createCompanions);
      await refreshAll();
      pushToast(
        'success',
        `Provisioned ${selectedServer.name}`,
        createCompanions && res.createdCompanions.length > 0
          ? `Created ${res.createdCompanions.length} companion service(s) + ${res.createdDirs.length} dir(s).`
          : `Created ${res.createdDirs.length} isolated partition dir(s).`
      );
    } catch (err) {
      pushToast('error', 'Failed to provision partitions', err instanceof Error ? err.message : undefined);
    } finally {
      setPartitionBusy(false);
    }
  };

  const renderPartitionBadges = (s: ManagedServer) => {
    const p = s.partitions;
    if (!p?.redis?.enabled && !p?.database?.enabled && !p?.qdrant?.enabled) return null;
    return (
      <div className="flex flex-wrap items-center gap-1 mt-1">
        {p.redis?.enabled && (
          <span className="px-1.5 py-0.5 rounded bg-rose-500/12 border border-rose-500/25 font-mono text-[10px] text-rose-700 dark:text-rose-300">
            Redis db{p.redis.dbIndex}
          </span>
        )}
        {p.database?.enabled && (
          <span className="px-1.5 py-0.5 rounded bg-blue-500/12 border border-blue-500/25 font-mono text-[10px] text-blue-700 dark:text-blue-300">
            {p.database.engine}
          </span>
        )}
        {p.qdrant?.enabled && (
          <span className="px-1.5 py-0.5 rounded bg-pink-500/12 border border-pink-500/25 font-mono text-[10px] text-pink-700 dark:text-pink-300">
            Qdrant
          </span>
        )}
      </div>
    );
  };

  const handleToggleRestartOnPull = async (enabled: boolean) => {
    if (!selectedServer || !repoData?.head.repoPath) return;
    setRepoBusy(true);
    try {
      await api.saveServerRepoLink(selectedServer.id, {
        repoPath: repoData.head.repoPath,
        restartOnPull: enabled,
      });
      await loadRepoLink(selectedServer.id);
      pushToast('success', enabled ? 'Restart on Pull enabled' : 'Restart on Pull disabled');
    } catch (err) {
      pushToast('error', 'Failed to update repository policy', err instanceof Error ? err.message : undefined);
    } finally {
      setRepoBusy(false);
    }
  };

  const handleQuickFetch = async () => {
    if (!selectedServer || !repoData?.head.repoPath) return;
    setRepoBusy(true);
    try {
      await api.fetchGitRepo(repoData.head.repoPath);
      await loadRepoLink(selectedServer.id);
      pushToast('success', 'Fetched remote changes');
    } catch (err) {
      pushToast('error', 'Fetch failed', err instanceof Error ? err.message : undefined);
    } finally {
      setRepoBusy(false);
    }
  };

  const handleQuickPull = async () => {
    if (!selectedServer || !repoData?.head.repoPath) return;
    setRepoBusy(true);
    try {
      const res = await api.pullGitRepo(repoData.head.repoPath);
      await loadRepoLink(selectedServer.id);
      pushToast(
        'success',
        res.updated ? `Pulled ${res.newCommit.slice(0, 7)}` : 'Already up to date',
        res.restartedServerIds.length > 0
          ? `Restarted ${res.restartedServerIds.length} linked server(s)`
          : undefined
      );
    } catch (err) {
      pushToast('error', 'Pull failed', err instanceof Error ? err.message : undefined);
    } finally {
      setRepoBusy(false);
    }
  };

  const handleRollback = async (commitHash: string, mode: 'checkout' | 'revert') => {
    if (!selectedServer || !repoData?.head.repoPath) return;
    setRepoBusy(true);
    try {
      await api.rollbackGitVersion(repoData.head.repoPath, commitHash, mode);
      await loadRepoLink(selectedServer.id);
      pushToast('success', mode === 'revert' ? `Reverted ${commitHash.slice(0, 7)}` : `Checked out ${commitHash.slice(0, 7)}`);
    } catch (err) {
      pushToast('error', 'Rollback failed', err instanceof Error ? err.message : undefined);
    } finally {
      setRepoBusy(false);
    }
  };

  const columns: Column<ManagedServer>[] = [
    {
      key: 'name',
      header: 'Server',
      sortable: true,
      sortValue: (s) => s.name,
      render: (s) => (
        <div className="flex items-center gap-2.5 min-w-0">
          <RuntimeIcon runtime={s.runtime} size="sm" />
          <div className="min-w-0">
            <div className="font-medium text-primary truncate">{s.name}</div>
            <div className="text-[11px] font-mono text-muted truncate max-w-[260px]">{s.cwd}</div>
            {renderPartitionBadges(s)}
            {gitStatusByServer[s.id] && (
              <GitStatusBadges status={gitStatusByServer[s.id]} className="mt-1" />
            )}
          </div>
        </div>
      ),
    },
    {
      key: 'runtime',
      header: 'Runtime',
      sortable: true,
      sortValue: (s) => s.runtime,
      render: (s) => <span className="text-secondary">{RUNTIME_LABELS[s.runtime]}</span>,
    },
    {
      key: 'port',
      header: 'Port',
      sortable: true,
      sortValue: (s) => s.port || 0,
      render: (s) => <span className="font-mono tabular-nums text-secondary whitespace-nowrap">{s.port || '—'}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      sortValue: (s) => s.status,
      render: (s) => <StatusIndicator status={s.status} />,
    },
    {
      key: 'cpu',
      header: 'CPU',
      align: 'right',
      sortable: true,
      sortValue: (s) => s.cpuPercent,
      render: (s) => (
        <span className="font-mono tabular-nums text-secondary whitespace-nowrap">
          {s.status === 'running' ? `${s.cpuPercent.toFixed(1)}%` : '—'}
        </span>
      ),
    },
    {
      key: 'ram',
      header: 'RAM',
      align: 'right',
      sortable: true,
      sortValue: (s) => s.ramMb,
      render: (s) => (
        <span className="font-mono tabular-nums text-secondary whitespace-nowrap">
          {s.status === 'running' ? formatMb(s.ramMb) : '—'}
        </span>
      ),
    },
    {
      key: 'uptime',
      header: 'Uptime',
      align: 'right',
      sortable: true,
      sortValue: (s) => s.uptimeSeconds,
      render: (s) => (
        <span className="font-mono tabular-nums text-secondary whitespace-nowrap">
          {s.status === 'running' ? formatDuration(s.uptimeSeconds) : '—'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (s) => (
        <div className="inline-flex items-center justify-end gap-1">
          {s.status === 'running' ? (
            <Button size="xs" variant="ghost" onClick={() => stopServer(s.id)} title="Stop server">
              <Square className="w-3.5 h-3.5 text-error" />
            </Button>
          ) : (
            <Button size="xs" variant="ghost" onClick={() => startServer(s.id)} title="Start server">
              <Play className="w-3.5 h-3.5 text-success" />
            </Button>
          )}
          <Button size="xs" variant="ghost" onClick={() => restartServer(s.id)} title="Restart server">
            <RotateCw className="w-3.5 h-3.5" />
          </Button>
          <ContextMenu
            triggerIcon={<MoreHorizontal className="w-3.5 h-3.5" />}
            triggerLabel="Server options"
            items={[
              {
                id: 'health',
                label: 'Run Health Check',
                icon: <HeartPulse className="w-3.5 h-3.5" />,
                onClick: () => checkServerHealth(s.id),
              },
              ...(s.status === 'running'
                ? [
                    {
                      id: 'force-stop',
                      label: 'Force Stop (SIGKILL)',
                      icon: <OctagonX className="w-3.5 h-3.5" />,
                      danger: true,
                      onClick: () => forceStopServer(s.id),
                    },
                  ]
                : []),
              {
                id: 'edit',
                label: 'Edit Configuration',
                icon: <Edit3 className="w-3.5 h-3.5" />,
                onClick: () => setEditingServer(s),
              },
              {
                id: 'logs',
                label: 'View in Logs',
                icon: <List className="w-3.5 h-3.5" />,
                onClick: () => setRoute('logs'),
              },
              {
                id: 'delete',
                label: 'Delete Server',
                icon: <Trash2 className="w-3.5 h-3.5" />,
                danger: true,
                onClick: () => {
                  if (selectedId === s.id) setSelectedId(null);
                  deleteServer(s.id);
                },
              },
            ]}
          />
        </div>
      ),
    },
  ];

  const mainContent = (
    <div className="space-y-4 min-w-0">
      {servers.length > 0 && (
        <FilterBar>
          <div className="flex flex-wrap items-center gap-2">
            <Tabs
              variant="segmented"
              activeId={statusFilter}
              onChange={(id) => setStatusFilter(id as typeof statusFilter)}
              tabs={[
                { id: 'all', label: 'All', count: servers.length },
                { id: 'running', label: 'Running', count: servers.filter((s) => s.status === 'running').length },
                { id: 'stopped', label: 'Stopped', count: servers.filter((s) => s.status === 'stopped').length },
                {
                  id: 'issue',
                  label: 'Issues',
                  count: servers.filter((s) => s.status === 'error' || s.status === 'warning').length,
                },
              ]}
            />
            <Select
              ariaLabel="Filter by group"
              value={groupFilter}
              onChange={setGroupFilter}
              options={[
                { value: 'all', label: 'All Groups' },
                ...groups.map((g) => ({ value: g.id, label: g.name })),
              ]}
              className="w-36"
            />
            <Select
              ariaLabel="Filter by runtime"
              value={runtimeFilter}
              onChange={setRuntimeFilter}
              options={[
                { value: 'all', label: 'All Runtimes' },
                ...ALL_RUNTIME_OPTIONS,
              ]}
              className="w-40"
            />
          </div>

          <div className="flex items-center gap-2">
            <SearchField
              value={search}
              onChange={setSearch}
              placeholder="Filter servers..."
              className="w-56"
            />
            <div className="apple-segment-group">
              <button
                type="button"
                aria-label="Table view"
                data-active={viewMode === 'table'}
                onClick={() => setViewMode('table')}
                className={`apple-segment-item p-1.5 cursor-pointer ${
                  viewMode === 'table' ? 'text-primary' : 'text-muted hover:text-primary'
                }`}
              >
                <List className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-label="Grid view"
                data-active={viewMode === 'grid'}
                onClick={() => setViewMode('grid')}
                className={`apple-segment-item p-1.5 cursor-pointer ${
                  viewMode === 'grid' ? 'text-primary' : 'text-muted hover:text-primary'
                }`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
            </div>
          </div>
        </FilterBar>
      )}

      {loading && servers.length === 0 ? (
        <DataTable
          data={[]}
          columns={columns}
          rowKey={(s) => s.id}
          loading={true}
        />
      ) : servers.length === 0 ? (
        <EmptyState
          icon={<Server className="w-5 h-5" />}
          title="No configured servers"
          description="Add a local Node.js, Python, Bun, Go, or custom server command to manage its lifecycle, inspect live metrics, and stream logs."
          primaryAction={
            <Button
              variant="primary"
              icon={<Plus className="w-4 h-4" />}
              onClick={() => setAddServerModalOpen(true)}
            >
              Add Server
            </Button>
          }
          secondaryAction={
            <Button
              variant="outline"
              icon={<Upload className="w-4 h-4" />}
              onClick={() => setImportConfigModalOpen(true)}
            >
              Import Configuration
            </Button>
          }
        />
      ) : viewMode === 'table' ? (
        <DataTable
          data={filtered}
          columns={selectedServer ? columns.filter((c) => c.key !== 'uptime') : columns}
          rowKey={(s) => s.id}
          selectedKey={selectedId}
          onRowClick={(s) => setSelectedId(s.id)}
          emptyState={
            <EmptyState
              icon={<Server className="w-5 h-5" />}
              title="No matching servers"
              description="Try clearing your search query or adjusting the status and runtime filters."
              primaryAction={
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSearch('');
                    setStatusFilter('all');
                    setGroupFilter('all');
                    setRuntimeFilter('all');
                  }}
                >
                  Reset Filters
                </Button>
              }
            />
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {filtered.map((s) => {
            const groupName = s.groupId ? groups.find((g) => g.id === s.groupId)?.name : null;
            return (
              <div
                key={s.id}
                className={`rounded-xl glass-card server-card-spring p-4 flex flex-col justify-between ${
                  selectedId === s.id
                    ? 'border-accent ring-1 ring-accent/25'
                    : 'border-border-subtle hover:border-border-strong'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId(s.id);
                    setInspectorTab('overview');
                  }}
                  className="w-full text-left cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="server-card-icon inline-flex shrink-0">
                        <RuntimeIcon runtime={s.runtime} />
                      </span>
                      <div className="min-w-0">
                        <div className="text-[14px] font-semibold text-primary truncate">{s.name}</div>
                        <div className="text-[12px] text-secondary truncate">
                          {RUNTIME_LABELS[s.runtime]}
                          {groupName ? ` · ${groupName}` : ''}
                        </div>
                      </div>
                    </div>
                    <StatusIndicator status={s.status} />
                  </div>

                  <div className="mt-3 text-[12px] font-mono text-primary/90 truncate">{s.command}</div>
                  <div className="mt-0.5 text-[11px] font-mono text-muted truncate">{s.cwd}</div>
                  {renderPartitionBadges(s)}
                  {gitStatusByServer[s.id] && (
                    <GitStatusBadges status={gitStatusByServer[s.id]} className="mt-1.5" />
                  )}
                </button>

                <div className="mt-4 pt-3 border-t border-border-subtle flex items-center justify-between gap-2 text-[12px]">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono tabular-nums text-secondary min-w-0">
                    <span>:{s.port || '—'}</span>
                    <span>{s.status === 'running' ? `${s.cpuPercent.toFixed(1)}%` : 'CPU —'}</span>
                    <span>
                      {s.status === 'running'
                        ? `${formatMb(s.ramMb)}`
                        : `${s.ramLimitMb || 1024} MB cap`}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      size="xs"
                      variant="ghost"
                      title="Open terminal for this server"
                      onClick={() => {
                        setSelectedId(s.id);
                        setInspectorTab('terminal');
                      }}
                    >
                      <TerminalIcon className="w-3.5 h-3.5" />
                    </Button>
                    {s.status === 'running' ? (
                      <Button size="xs" variant="secondary" onClick={() => stopServer(s.id)}>
                        Stop
                      </Button>
                    ) : (
                      <Button size="xs" variant="primary" onClick={() => startServer(s.id)}>
                        Start
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const inspector = selectedServer && (
    <div
      role="region"
      aria-label="Server inspector"
      className="rounded-xl glass-card flex flex-col h-full overflow-hidden"
    >
      <div className="flex items-start justify-between gap-3 px-4 py-3.5 border-b border-border-subtle">
        <div className="flex items-center gap-2.5 min-w-0">
          <RuntimeIcon runtime={selectedServer.runtime} />
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-primary truncate">{selectedServer.name}</h2>
            <div className="flex flex-wrap items-center gap-2 mt-0.5">
              <StatusIndicator status={selectedServer.status} />
              <span className="text-[12px] text-muted">· {RUNTIME_LABELS[selectedServer.runtime]}</span>
            </div>
            {gitStatusByServer[selectedServer.id] && (
              <GitStatusBadges status={gitStatusByServer[selectedServer.id]} className="mt-1.5" />
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setSelectedId(null)}
          aria-label="Close inspector"
          className="apple-btn apple-btn-ghost p-1.5 rounded-lg text-muted hover:text-primary cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="px-4 overflow-x-auto">
        <Tabs
          activeId={inspectorTab}
          onChange={(id) => setInspectorTab(id as typeof inspectorTab)}
          tabs={[
            { id: 'overview', label: 'Overview' },
            { id: 'terminal', label: 'Terminal' },
            { id: 'logs', label: 'Logs', count: selectedLogs.length },
            { id: 'partitions', label: 'Partitions' },
            { id: 'env', label: 'Env', count: selectedEnvs.length },
            { id: 'repo', label: 'Repo' },
          ]}
        />
      </div>

      <div className="p-4 space-y-4 overflow-y-auto flex-1">
        {inspectorTab === 'overview' && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              {selectedServer.status === 'running' ? (
                <>
                  <Button
                    size="sm"
                    variant="danger"
                    icon={<Square className="w-3.5 h-3.5" />}
                    onClick={() => stopServer(selectedServer.id)}
                  >
                    Stop
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    icon={<OctagonX className="w-3.5 h-3.5 text-error" />}
                    onClick={() => forceStopServer(selectedServer.id)}
                    title="Send SIGKILL immediately"
                  >
                    Force Stop
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Play className="w-3.5 h-3.5" />}
                  onClick={() => startServer(selectedServer.id)}
                >
                  Start
                </Button>
              )}
              <Button
                size="sm"
                variant="secondary"
                icon={<RotateCw className="w-3.5 h-3.5" />}
                onClick={() => restartServer(selectedServer.id)}
              >
                Restart
              </Button>
              <Button
                size="sm"
                variant="outline"
                icon={<HeartPulse className="w-3.5 h-3.5" />}
                onClick={() => checkServerHealth(selectedServer.id)}
              >
                Health
              </Button>
              <Button
                size="sm"
                variant="ghost"
                icon={<Edit3 className="w-3.5 h-3.5" />}
                onClick={() => setEditingServer(selectedServer)}
              >
                Edit
              </Button>
              <Button
                size="sm"
                variant="ghost"
                icon={<TerminalIcon className="w-3.5 h-3.5" />}
                onClick={() => setInspectorTab('terminal')}
              >
                Terminal
              </Button>
              {selectedServer.port && (
                <a
                  href={`http://localhost:${selectedServer.port}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[12px] font-mono font-medium text-accent hover:bg-hover transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>:{selectedServer.port}</span>
                </a>
              )}
            </div>

            <div className="rounded-lg border border-border-subtle bg-elevated/35 divide-y divide-border-subtle text-[13px]">
              <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                <span className="text-secondary">Command</span>
                <button
                  type="button"
                  onClick={() => copyText(selectedServer.command, 'Command')}
                  className="inline-flex items-center gap-1.5 font-mono text-[12px] text-primary hover:text-accent truncate max-w-[230px] cursor-pointer"
                >
                  <span className="truncate">{selectedServer.command}</span>
                  <Copy className="w-3 h-3 shrink-0 text-muted" />
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                <span className="text-secondary">Working Path</span>
                <button
                  type="button"
                  onClick={() => setRoute('files')}
                  className="inline-flex items-center gap-1.5 font-mono text-[12px] text-primary hover:text-accent cursor-pointer truncate max-w-[230px]"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-muted shrink-0" />
                  <span className="truncate">{selectedServer.cwd}</span>
                </button>
              </div>
              <div className="flex items-center justify-between px-3 py-2.5">
                <span className="text-secondary">Group</span>
                <span className="text-primary text-[12.5px]">
                  {selectedServer.groupId
                    ? groups.find((g) => g.id === selectedServer.groupId)?.name || 'Assigned'
                    : 'None'}
                </span>
              </div>
              <div className="flex items-center justify-between px-3 py-2.5">
                <span className="text-secondary">Port</span>
                <span className="font-mono tabular-nums text-primary">
                  {selectedServer.port || 'None'}
                </span>
              </div>
              <div className="flex items-center justify-between px-3 py-2.5">
                <span className="text-secondary">PID</span>
                <span className="font-mono tabular-nums text-primary">
                  {selectedServer.pid || '—'}
                </span>
              </div>
              <div className="flex items-center justify-between px-3 py-2.5">
                <span className="text-secondary">CPU / RAM</span>
                <span className="font-mono tabular-nums text-primary">
                  {selectedServer.status === 'running'
                    ? `${selectedServer.cpuPercent.toFixed(1)}% · ${formatMb(selectedServer.ramMb)} / ${selectedServer.ramLimitMb || 1024} MB`
                    : `Limit ${selectedServer.ramLimitMb || 1024} MB`}
                </span>
              </div>
              <div className="flex items-center justify-between px-3 py-2.5">
                <span className="text-secondary">Uptime</span>
                <span className="font-mono tabular-nums text-primary">
                  {selectedServer.status === 'running'
                    ? formatDuration(selectedServer.uptimeSeconds)
                    : '—'}
                </span>
              </div>
              <div className="flex items-center justify-between px-3 py-2.5">
                <span className="text-secondary">Restarts / Last Exit</span>
                <span className="font-mono tabular-nums text-primary">
                  {selectedServer.restartCount || 0} · {selectedServer.lastExitCode !== null && selectedServer.lastExitCode !== undefined ? `code ${selectedServer.lastExitCode}` : '—'}
                </span>
              </div>
              <div className="flex items-center justify-between px-3 py-2.5">
                <span className="text-secondary">Auto-restart</span>
                <Switch
                  checked={selectedServer.autoRestart}
                  onChange={(val) => updateServer(selectedServer.id, { autoRestart: val })}
                  ariaLabel="Toggle auto-restart"
                />
              </div>
            </div>

            {/* Headless & Direct CLI Commands */}
            <div className="rounded-lg border border-border-subtle bg-elevated/35 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-primary">Headless CLI & Quick Run</span>
                <span className="text-[11px] text-muted">MCP + Telegram alerts stay active</span>
              </div>
              <div className="space-y-1.5 font-mono text-[11px]">
                {[
                  {
                    label: 'Run headless (auto-start all)',
                    cmd: 'npm run headless:all',
                  },
                  {
                    label: 'Run headless (compiled ~143 MB RAM)',
                    cmd: 'npm run headless:prod',
                  },
                  {
                    label: 'Run this server directly',
                    cmd: selectedServer.cwd && selectedServer.cwd !== '.'
                      ? `cd ${selectedServer.cwd} && ${selectedServer.command}`
                      : selectedServer.command,
                  },
                ].map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => copyText(item.cmd, item.label)}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md border border-border-subtle bg-app hover:border-border-strong text-left cursor-pointer transition-colors"
                    title={`Copy: ${item.cmd}`}
                  >
                    <div className="min-w-0">
                      <div className="text-[10.5px] font-sans text-muted">{item.label}</div>
                      <div className="text-primary truncate mt-0.5">{item.cmd}</div>
                    </div>
                    <Copy className="w-3.5 h-3.5 text-muted shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {inspectorTab === 'terminal' && (
          <div className="space-y-2.5">
            <div className="text-[12px] text-secondary">
              Interactive shell scoped to <span className="font-mono text-primary">{selectedServer.cwd}</span>.
            </div>
            <ServerTerminalPanel
              server={selectedServer}
              fontSize={settings.terminal.fontSize || 13}
              onOpenFullTerminal={() => setRoute('terminal')}
            />
          </div>
        )}

        {inspectorTab === 'partitions' && (() => {
          const p = selectedServer.partitions || {};
          const hasAny = Boolean(p.redis?.enabled || p.database?.enabled || p.qdrant?.enabled || p.dataDir);
          return (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="xs"
                  variant="primary"
                  loading={partitionBusy}
                  icon={<Sparkles className="w-3 h-3" />}
                  onClick={() => void handleAutoIsolateSelected()}
                >
                  Auto-Isolate
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  loading={partitionBusy}
                  icon={<FolderPlus className="w-3 h-3" />}
                  onClick={() => void handleProvisionSelected(false)}
                >
                  Init Dirs
                </Button>
                {(p.redis?.enabled || p.qdrant?.enabled || p.database?.engine === 'mongodb') && (
                  <Button
                    size="xs"
                    variant="secondary"
                    loading={partitionBusy}
                    onClick={() => void handleProvisionSelected(true)}
                  >
                    + Companions
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="ghost"
                  icon={<Edit3 className="w-3 h-3" />}
                  onClick={() => setEditingServer(selectedServer)}
                >
                  Edit
                </Button>
              </div>

              {!hasAny ? (
                <div className="rounded-lg border border-dashed border-border-subtle p-5 text-center space-y-2">
                  <Layers className="w-5 h-5 text-muted mx-auto" />
                  <div className="text-[13px] font-medium text-primary">No isolated partitions</div>
                  <p className="text-[12px] text-secondary">
                    Auto-isolate to give this server its own Redis DB/prefix, Database schema/file, Qdrant collection prefix, and data folder.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5 text-[12px]">
                  {p.dataDir && (
                    <div className="rounded-lg border border-border-subtle bg-elevated/35 p-2.5">
                      <div className="text-[11px] text-muted">Data Directory</div>
                      <div className="font-mono text-primary break-all mt-0.5">{p.dataDir}</div>
                    </div>
                  )}

                  <div className="rounded-lg border border-border-subtle bg-elevated/35 p-2.5 space-y-1">
                    <div className="flex items-center gap-1.5 font-medium text-primary">
                      <Layers className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                      <span>Redis</span>
                    </div>
                    {p.redis?.enabled ? (
                      <div className="font-mono text-[11px] text-secondary break-all space-y-0.5">
                        <div>{p.redis.host}:{p.redis.port} / db{p.redis.dbIndex}</div>
                        <div className="text-muted">Prefix: {p.redis.keyPrefix}</div>
                      </div>
                    ) : (
                      <div className="text-[11px] text-muted">Disabled</div>
                    )}
                  </div>

                  <div className="rounded-lg border border-border-subtle bg-elevated/35 p-2.5 space-y-1">
                    <div className="flex items-center gap-1.5 font-medium text-primary">
                      <Database className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                      <span>Database</span>
                    </div>
                    {p.database?.enabled ? (
                      <div className="font-mono text-[11px] text-secondary break-all space-y-0.5">
                        <div>{p.database.engine} · {p.database.databaseName}</div>
                        <div className="text-muted">
                          {p.database.engine === 'sqlite'
                            ? p.database.filePath
                            : `${p.database.host}:${p.database.port} (schema: ${p.database.schema})`}
                        </div>
                      </div>
                    ) : (
                      <div className="text-[11px] text-muted">Disabled</div>
                    )}
                  </div>

                  <div className="rounded-lg border border-border-subtle bg-elevated/35 p-2.5 space-y-1">
                    <div className="flex items-center gap-1.5 font-medium text-primary">
                      <Layers className="w-4 h-4 text-pink-600 dark:text-pink-400" />
                      <span>Qdrant Vector DB</span>
                    </div>
                    {p.qdrant?.enabled ? (
                      <div className="font-mono text-[11px] text-secondary break-all space-y-0.5">
                        <div>{p.qdrant.host}:{p.qdrant.port} (gRPC {p.qdrant.grpcPort})</div>
                        <div className="text-muted">Prefix: {p.qdrant.collectionPrefix}*</div>
                      </div>
                    ) : (
                      <div className="text-[11px] text-muted">Disabled</div>
                    )}
                  </div>

                  {selectedPartitionEnvPreview.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      <div className="text-[11px] font-medium text-secondary">
                        Injected Partition Env Vars ({selectedPartitionEnvPreview.length})
                      </div>
                      <div className="rounded-lg border border-border-subtle bg-app p-2.5 font-mono text-[11px] max-h-48 overflow-y-auto space-y-1">
                        {selectedPartitionEnvPreview.map(([k, v]) => (
                          <div key={k} className="flex gap-1.5">
                            <span className="text-accent shrink-0">{k}=</span>
                            <span className="text-secondary break-all">{v}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })()}

        {inspectorTab === 'env' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[13px] text-secondary">
                Server-scoped variables ({selectedEnvs.length})
              </span>
              <Button size="xs" variant="secondary" onClick={() => setRoute('environments')}>
                Manage in Environments
              </Button>
            </div>
            {selectedEnvs.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border-subtle p-6 text-center text-[13px] text-muted">
                No server-specific environment variables configured. Global variables still apply.
              </div>
            ) : (
              <div className="rounded-lg border border-border-subtle divide-y divide-border-subtle">
                {selectedEnvs.map((ev) => (
                  <div key={ev.id} className="px-3 py-2 flex items-center justify-between gap-3">
                    <span className="font-mono text-[12px] text-primary">{ev.key}</span>
                    <span className="font-mono text-[12px] text-secondary truncate">
                      {ev.isSecret ? '••••••••' : ev.value}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {inspectorTab === 'repo' && (
          <div className="space-y-4">
            {repoLoading ? (
              <div className="rounded-lg border border-border-subtle px-3.5 py-2">
                <ListRowsSkeleton rows={4} compact />
              </div>
            ) : !repoData?.head.isRepo || !repoData.head.repoPath ? (
              <div className="rounded-lg border border-dashed border-border-subtle p-5 text-center space-y-3">
                <GitBranch className="w-5 h-5 text-muted mx-auto" />
                <div className="text-[13px] font-medium text-primary">No Git repository detected</div>
                <p className="text-[12px] text-secondary">
                  Working directory <span className="font-mono">{selectedServer.cwd}</span> is not inside a Git repository.
                </p>
                <Button size="xs" variant="secondary" onClick={() => setRoute('git')}>
                  Open Git Manager
                </Button>
              </div>
            ) : (
              <>
                <div className="rounded-lg border border-border-subtle bg-elevated/35 p-3.5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[12px] text-secondary">Linked Repository</div>
                      <div className="font-mono text-[12px] text-primary truncate mt-0.5">
                        {repoData.head.repoPath}
                      </div>
                    </div>
                    <Button
                      size="xs"
                      variant="ghost"
                      icon={<RefreshCw className="w-3.5 h-3.5" />}
                      onClick={() => void loadRepoLink(selectedServer.id)}
                      title="Refresh Git info"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[12px]">
                    <GitBranchSwitcher
                      repoPath={repoData.head.repoPath}
                      currentBranch={repoData.status?.branch || repoData.head.branch || 'HEAD'}
                      ahead={repoData.status?.ahead || 0}
                      behind={repoData.status?.behind || 0}
                      onSwitched={() => {
                        void loadRepoLink(selectedServer.id);
                        void refreshGitStatuses();
                      }}
                    />
                    {repoData.head.shortHash && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-elevated border border-border-subtle font-mono text-secondary">
                        <GitCommitHorizontal className="w-3 h-3 text-muted" />
                        {repoData.head.shortHash}
                      </span>
                    )}
                    <GitStatusBadges status={repoData.status} showBranch={false} />
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      size="xs"
                      variant="outline"
                      icon={<Download className="w-3.5 h-3.5" />}
                      loading={repoBusy}
                      onClick={handleQuickFetch}
                    >
                      Fetch
                    </Button>
                    <Button
                      size="xs"
                      variant="primary"
                      icon={<RefreshCw className="w-3.5 h-3.5" />}
                      loading={repoBusy}
                      onClick={handleQuickPull}
                    >
                      Pull
                    </Button>
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => setRoute('git')}
                    >
                      Open Git Manager
                    </Button>
                  </div>
                </div>

                <div className="rounded-lg border border-border-subtle px-3.5 py-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[13px] font-medium text-primary">Restart on Pull</div>
                    <div className="text-[12px] text-secondary">
                      Automatically restart this server whenever pulling updates this branch.
                    </div>
                  </div>
                  <Switch
                    checked={Boolean(repoData.link?.restartOnPull)}
                    onChange={(v) => void handleToggleRestartOnPull(v)}
                    ariaLabel="Toggle restart on pull"
                  />
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-semibold text-primary">
                      Crash vs Commit Comparison
                    </span>
                    <button
                      type="button"
                      onClick={() => setRoute('doctor')}
                      className="apple-btn apple-btn-ghost px-2 py-0.5 rounded-md text-[12px] text-[var(--accent-text)] cursor-pointer"
                    >
                      Open Incident Timeline
                    </button>
                  </div>
                  {repoData.incidents.length === 0 ? (
                    <div className="rounded-lg border border-border-subtle px-3 py-2.5 text-[12px] text-secondary">
                      No recent crash incidents recorded for this server.
                    </div>
                  ) : (
                    <div className="rounded-lg border border-border-subtle divide-y divide-border-subtle">
                      {repoData.incidents.slice(0, 4).map((inc) => {
                        const sameHead = Boolean(inc.commitHash && inc.commitHash === repoData.head.shortHash);
                        return (
                          <div key={inc.id} className="px-3 py-2 space-y-1">
                            <div className="flex items-center justify-between gap-2 text-[12px]">
                              <span className="inline-flex items-center gap-1.5 font-medium text-primary truncate">
                                <AlertTriangle className="w-3.5 h-3.5 text-warning shrink-0" />
                                <span className="truncate">{inc.title}</span>
                              </span>
                              <span className="font-mono text-[11px] text-muted shrink-0">
                                {inc.commitHash || 'no commit'}
                              </span>
                            </div>
                            <div className="text-[11px] text-secondary">
                              {inc.commitHash
                                ? sameHead
                                  ? `Occurred on current HEAD (${inc.commitHash})`
                                  : `Occurred on ${inc.commitHash} (HEAD is now ${repoData.head.shortHash || 'unknown'})`
                                : 'No commit hash captured on event'}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <div className="text-[13px] font-semibold text-primary">
                    Version Rollback
                  </div>
                  {repoData.commits.length === 0 ? (
                    <div className="rounded-lg border border-border-subtle px-3 py-2.5 text-[12px] text-secondary">
                      No commits found in repository history.
                    </div>
                  ) : (
                    <div className="rounded-lg border border-border-subtle divide-y divide-border-subtle max-h-60 overflow-y-auto">
                      {repoData.commits.slice(0, 8).map((c) => {
                        const isHead = c.shortHash === repoData.head.shortHash;
                        return (
                          <div key={c.hash} className="px-3 py-2 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-[12px] text-primary truncate">{c.subject}</div>
                              <div className="text-[11px] font-mono text-muted">
                                {c.shortHash}
                                {isHead ? ' (HEAD)' : ''}
                              </div>
                            </div>
                            {!isHead && (
                              <div className="flex items-center gap-1 shrink-0">
                                <Button
                                  size="xs"
                                  variant="outline"
                                  loading={repoBusy}
                                  onClick={() => void handleRollback(c.hash, 'checkout')}
                                  title="Checkout detached commit"
                                >
                                  Checkout
                                </Button>
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  icon={<RotateCcw className="w-3 h-3" />}
                                  loading={repoBusy}
                                  onClick={() => void handleRollback(c.hash, 'revert')}
                                  title="Revert commit safely"
                                >
                                  Revert
                                </Button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {inspectorTab === 'logs' && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-secondary">
                Live stdout & stderr ({filteredSelectedLogs.length})
              </span>
              <Button
                size="xs"
                variant="secondary"
                onClick={() => navigateToLogs({ source: 'servers', search: selectedServer.name })}
              >
                Open Full Logs
              </Button>
            </div>
            {logCommitOptions.length > 0 && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] text-secondary">Filter by commit</span>
                <Select
                  ariaLabel="Filter server logs by commit"
                  className="w-40"
                  value={logCommitFilter}
                  onChange={setLogCommitFilter}
                  options={[
                    { value: 'all', label: 'All commits' },
                    ...logCommitOptions.map((hash) => ({ value: hash, label: hash })),
                  ]}
                />
              </div>
            )}
            {filteredSelectedLogs.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border-subtle p-6 text-center text-[13px] text-muted">
                No logs recorded for this server yet. Start the server to stream output live.
              </div>
            ) : (
              <div className="rounded-lg border border-border-subtle bg-[#0c0d12] text-[#e4e4e7] p-2.5 font-mono text-[12px] space-y-1 max-h-96 overflow-y-auto">
                {filteredSelectedLogs.map((l) => (
                  <div key={l.id} className="flex gap-2">
                    <span className="text-[#71717a] shrink-0">
                      {formatTimestamp(l.timestamp, settings.logs.timestampFormat)}
                    </span>
                    {l.commitHash && (
                      <span className="text-[11px] px-1 rounded bg-white/10 text-[#d4d4d8] shrink-0">
                        {l.commitHash}
                      </span>
                    )}
                    <span
                      className={
                        l.level === 'ERROR'
                          ? 'text-rose-400 shrink-0'
                          : l.level === 'WARN'
                          ? 'text-amber-400 shrink-0'
                          : 'text-sky-400 shrink-0'
                      }
                    >
                      {l.level}
                    </span>
                    <span className="break-all">
                      <AnsiOutput text={l.message} />
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="page-title">Servers</h1>
          <p className="text-[14px] text-secondary mt-1">
            Configure, launch, and inspect local server runtimes and live process telemetry.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            variant="outline"
            icon={<TerminalIcon className="w-4 h-4" />}
            onClick={() => setQuickSshOpen(true)}
          >
            Quick SSH
          </Button>
          <Button
            variant="outline"
            icon={<Upload className="w-4 h-4" />}
            onClick={() => setImportConfigModalOpen(true)}
          >
            Import & Batch
          </Button>
          <Button
            variant="primary"
            icon={<Plus className="w-4 h-4" />}
            onClick={() => setAddServerModalOpen(true)}
          >
            Add Server
          </Button>
        </div>
      </div>

      <Tabs
        variant="segmented"
        activeId={pageSection}
        onChange={(id) => setPageSection(id as 'processes' | 'partitions' | 'docker')}
        tabs={[
          {
            id: 'processes',
            label: 'Managed Processes',
            icon: <Server className="w-3.5 h-3.5" />,
            count: servers.length,
          },
          {
            id: 'partitions',
            label: 'Partitions',
            icon: <Layers className="w-3.5 h-3.5" />,
            count: servers.filter(
              (s) => s.partitions?.redis?.enabled || s.partitions?.database?.enabled || s.partitions?.qdrant?.enabled
            ).length,
          },
          {
            id: 'docker',
            label: 'Docker & Compose',
            icon: <Box className="w-3.5 h-3.5" />,
          },
        ]}
      />

      {pageSection === 'docker' ? (
        <DockerPanel />
      ) : pageSection === 'partitions' ? (
        <PartitionsOverviewPanel />
      ) : selectedServer ? (
        <ResizableSplit left={mainContent} right={inspector} initialRightWidth={450} />
      ) : (
        mainContent
      )}

      <ServerFormDialog
        open={Boolean(editingServer)}
        onClose={() => setEditingServer(null)}
        editing={editingServer}
      />
      <QuickSshModal
        open={quickSshOpen}
        onClose={() => setQuickSshOpen(false)}
      />
    </div>
  );
}
