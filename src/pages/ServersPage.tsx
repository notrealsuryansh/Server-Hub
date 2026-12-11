import { useMemo, useState } from 'react';
import {
  Copy,
  Edit3,
  ExternalLink,
  FolderOpen,
  HeartPulse,
  LayoutGrid,
  List,
  MoreHorizontal,
  OctagonX,
  Play,
  Plus,
  RotateCw,
  Server,
  Square,
  Terminal as TerminalIcon,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { ManagedServer } from '../shared/types';
import { formatDuration, formatMb, formatTimestamp } from '../lib/format';
import { useServerHub } from '../context/ServerHubContext';
import { ServerFormDialog } from '../components/modals/ServerModals';
import { DataTable, type Column } from '../components/ui/DataTable';
import { ContextMenu, ResizableSplit } from '../components/ui/DialogAndMenu';
import {
  Button,
  EmptyState,
  FilterBar,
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
  } = useServerHub();
  const { pushToast } = useToast();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'running' | 'stopped' | 'issue'>('all');
  const [groupFilter, setGroupFilter] = useState('all');
  const [runtimeFilter, setRuntimeFilter] = useState('all');
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<'overview' | 'env' | 'logs'>('overview');
  const [editingServer, setEditingServer] = useState<ManagedServer | null>(null);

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

  const selectedLogs = useMemo(
    () => (selectedServer ? logs.filter((l) => l.serverId === selectedServer.id).slice(-50) : []),
    [logs, selectedServer]
  );

  const selectedEnvs = useMemo(
    () => (selectedServer ? envVars.filter((v) => v.scope === selectedServer.id) : []),
    [envVars, selectedServer]
  );

  const copyText = (text: string, label: string) => {
    navigator.clipboard?.writeText(text);
    pushToast('info', `${label} copied`);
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
      render: (s) => <span className="font-mono tabular-nums text-secondary">{s.port || '—'}</span>,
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
        <span className="font-mono tabular-nums text-secondary">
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
        <span className="font-mono tabular-nums text-secondary">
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
        <span className="font-mono tabular-nums text-secondary">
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
            <div className="inline-flex items-center p-0.5 rounded-lg bg-surface border border-border-subtle">
              <button
                type="button"
                aria-label="Table view"
                onClick={() => setViewMode('table')}
                className={`p-1.5 rounded-md cursor-pointer ${
                  viewMode === 'table' ? 'bg-elevated text-primary' : 'text-muted hover:text-primary'
                }`}
              >
                <List className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-label="Grid view"
                onClick={() => setViewMode('grid')}
                className={`p-1.5 rounded-md cursor-pointer ${
                  viewMode === 'grid' ? 'bg-elevated text-primary' : 'text-muted hover:text-primary'
                }`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
            </div>
          </div>
        </FilterBar>
      )}

      {servers.length === 0 ? (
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
          columns={columns}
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
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filtered.map((s) => (
            <div
              key={s.id}
              className={`rounded-xl border p-4 bg-surface transition-colors ${
                selectedId === s.id
                  ? 'border-accent'
                  : 'border-border-subtle hover:border-border-strong'
              }`}
            >
              <button
                type="button"
                onClick={() => setSelectedId(s.id)}
                className="w-full text-left cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <RuntimeIcon runtime={s.runtime} />
                    <div className="min-w-0">
                      <div className="text-[14px] font-semibold text-primary truncate">{s.name}</div>
                      <div className="text-[12px] text-secondary">{RUNTIME_LABELS[s.runtime]}</div>
                    </div>
                  </div>
                  <StatusIndicator status={s.status} />
                </div>

                <div className="mt-3 text-[12px] font-mono text-muted truncate">{s.command}</div>
              </button>

              <div className="mt-4 pt-3 border-t border-border-subtle flex items-center justify-between text-[12px]">
                <div className="flex items-center gap-3 font-mono tabular-nums text-secondary">
                  <span>Port {s.port || '—'}</span>
                  <span>CPU {s.status === 'running' ? `${s.cpuPercent.toFixed(1)}%` : '—'}</span>
                  <span>RAM {s.status === 'running' ? formatMb(s.ramMb) : '—'}</span>
                </div>
                <div className="flex items-center gap-1">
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
          ))}
        </div>
      )}
    </div>
  );

  const inspector = selectedServer && (
    <div className="rounded-xl border border-border-subtle bg-surface flex flex-col h-full overflow-hidden">
      <div className="flex items-start justify-between gap-3 px-4 py-3.5 border-b border-border-subtle">
        <div className="flex items-center gap-2.5 min-w-0">
          <RuntimeIcon runtime={selectedServer.runtime} />
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-primary truncate">{selectedServer.name}</h2>
            <div className="flex items-center gap-2 mt-0.5">
              <StatusIndicator status={selectedServer.status} />
              <span className="text-[12px] text-muted">· {RUNTIME_LABELS[selectedServer.runtime]}</span>
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setSelectedId(null)}
          aria-label="Close inspector"
          className="p-1 rounded-md text-muted hover:text-primary hover:bg-hover cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="px-4">
        <Tabs
          activeId={inspectorTab}
          onChange={(id) => setInspectorTab(id as typeof inspectorTab)}
          tabs={[
            { id: 'overview', label: 'Overview' },
            { id: 'env', label: 'Environment', count: selectedEnvs.length },
            { id: 'logs', label: 'Logs', count: selectedLogs.length },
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
                onClick={() => setRoute('terminal')}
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
                  className="inline-flex items-center gap-1.5 font-mono text-[12px] text-primary hover:text-accent cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-muted" />
                  <span>{selectedServer.cwd}</span>
                </button>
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
                    ? `${selectedServer.cpuPercent.toFixed(1)}% · ${formatMb(selectedServer.ramMb)}`
                    : '—'}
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
                <span className="text-secondary">Auto-restart</span>
                <Switch
                  checked={selectedServer.autoRestart}
                  onChange={(val) => updateServer(selectedServer.id, { autoRestart: val })}
                  ariaLabel="Toggle auto-restart"
                />
              </div>
            </div>
          </>
        )}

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

        {inspectorTab === 'logs' && (
          <div className="space-y-2">
            {selectedLogs.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border-subtle p-6 text-center text-[13px] text-muted">
                No logs recorded for this server yet.
              </div>
            ) : (
              <div className="rounded-lg border border-border-subtle bg-app p-2.5 font-mono text-[12px] space-y-1 max-h-80 overflow-y-auto">
                {selectedLogs.map((l) => (
                  <div key={l.id} className="flex gap-2">
                    <span className="text-muted shrink-0">
                      {formatTimestamp(l.timestamp, settings.logs.timestampFormat)}
                    </span>
                    <span
                      className={
                        l.level === 'ERROR'
                          ? 'text-error'
                          : l.level === 'WARN'
                          ? 'text-warning'
                          : 'text-accent'
                      }
                    >
                      {l.level}
                    </span>
                    <span className="text-primary break-all">{l.message}</span>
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
        <div className="flex items-center gap-2.5">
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

      {selectedServer ? (
        <ResizableSplit left={mainContent} right={inspector} initialRightWidth={390} />
      ) : (
        mainContent
      )}

      <ServerFormDialog
        open={Boolean(editingServer)}
        onClose={() => setEditingServer(null)}
        editing={editingServer}
      />
    </div>
  );
}
