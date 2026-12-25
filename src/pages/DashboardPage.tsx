import { useMemo } from 'react';
import {
  Activity,
  AlertTriangle,
  Cpu,
  Download,
  HardDrive,
  MemoryStick,
  Play,
  Plus,
  RotateCw,
  ScrollText,
  Server,
  Square,
  Terminal,
  Upload,
} from 'lucide-react';
import { formatDuration, formatMb, formatTimestamp } from '../lib/format';
import { useServerHub } from '../context/ServerHubContext';
import { TelemetryChart } from '../components/charts/TelemetryChart';
import { DataTable, type Column } from '../components/ui/DataTable';
import {
  Button,
  EmptyState,
  ListRowsSkeleton,
  StatCardsSkeleton,
  StatusIndicator,
} from '../components/ui/Primitives';
import { RuntimeIcon } from '../components/ui/RuntimeIcon';
import { GitStatusBadges } from '../components/servers/GitStatusBadges';
import { useServerGitStatuses } from '../hooks/useServerGitStatuses';
import type { ManagedServer } from '../shared/types';

export function DashboardPage() {
  const {
    loading,
    metrics,
    metricsHistory,
    servers,
    groups,
    alerts,
    activities,
    logs,
    settings,
    setRoute,
    openServerCard,
    setAddServerModalOpen,
    setImportConfigModalOpen,
    startServer,
    stopServer,
    restartServer,
    updateStatus,
    updateBannerDismissed,
    openUpdateWizard,
    dismissUpdateBanner,
  } = useServerHub();
  const { statusByServerId: gitStatusByServer } = useServerGitStatuses(
    servers,
    settings.integrations.gitIntegration
  );

  const runningCount = servers.filter((s) => s.status === 'running').length;
  const stoppedCount = servers.filter((s) => s.status === 'stopped').length;
  const errorCount = servers.filter((s) => s.status === 'error' || s.status === 'warning').length;
  const unackedAlerts = alerts.filter((a) => !a.acknowledged).length;

  const recentPoints = useMemo(() => metricsHistory.slice(-40), [metricsHistory]);
  const timestamps = useMemo(() => recentPoints.map((p) => p.timestamp), [recentPoints]);
  const chartSeries = useMemo(
    () => [
      {
        id: 'cpu',
        label: 'CPU',
        color: settings.appearance.accentColor || '#FF2D55',
        values: recentPoints.map((p) => p.cpuPercent),
      },
      {
        id: 'ram',
        label: 'Memory',
        color: '#38BDF8',
        values: recentPoints.map((p) => p.ramPercent),
      },
    ],
    [recentPoints, settings.appearance.accentColor]
  );

  const serverColumns = useMemo<Column<ManagedServer>[]>(
    () => [
      {
        key: 'name',
        header: 'Server',
        render: (s) => (
          <div className="flex items-center gap-2.5 min-w-0">
            <RuntimeIcon runtime={s.runtime} size="sm" />
            <div className="min-w-0">
              <div className="font-medium text-primary truncate">{s.name}</div>
              <div className="text-[11px] font-mono text-muted truncate">{s.command}</div>
            </div>
          </div>
        ),
      },
      {
        key: 'port',
        header: 'Port',
        render: (s) => <span className="font-mono tabular-nums text-secondary">{s.port || '—'}</span>,
      },
      {
        key: 'status',
        header: 'Status',
        render: (s) => <StatusIndicator status={s.status} />,
      },
      {
        key: 'cpu',
        header: 'CPU',
        align: 'right',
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
        render: (s) => (
          <span className="font-mono tabular-nums text-secondary">
            {s.status === 'running' ? formatMb(s.ramMb) : '—'}
          </span>
        ),
      },
      {
        key: 'actions',
        header: 'Controls',
        align: 'right',
        render: (s) => (
          <div className="inline-flex items-center justify-end gap-1">
            {s.status === 'running' ? (
              <Button size="xs" variant="ghost" onClick={() => stopServer(s.id)} title="Stop">
                <Square className="w-3.5 h-3.5 text-error" />
              </Button>
            ) : (
              <Button size="xs" variant="ghost" onClick={() => startServer(s.id)} title="Start">
                <Play className="w-3.5 h-3.5 text-success" />
              </Button>
            )}
            <Button size="xs" variant="ghost" onClick={() => restartServer(s.id)} title="Restart">
              <RotateCw className="w-3.5 h-3.5" />
            </Button>
          </div>
        ),
      },
    ],
    [restartServer, startServer, stopServer]
  );

  const tailLogs = useMemo(() => logs.slice(-14), [logs]);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="page-title">Dashboard</h1>
          <p className="text-[14px] text-secondary mt-1">
            Live host telemetry, configured servers, recent activity, and operational logs.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Button
            variant="outline"
            icon={<Upload className="w-4 h-4" />}
            onClick={() => setImportConfigModalOpen(true)}
          >
            Import Config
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

      {/* Update Available Banner */}
      {updateStatus?.status === 'available' && !updateBannerDismissed && (
        <div className="rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-fill)]/12 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-[var(--accent-fill)]/20 border border-[var(--accent)]/35 flex items-center justify-center text-[var(--accent-text)] shrink-0 mt-0.5">
              <Download className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <div className="text-[13px] font-semibold text-primary">
                ServerHub v{updateStatus.latestVersion} is ready to install
              </div>
              <div className="text-[12px] text-secondary mt-0.5">
                Current version: v{updateStatus.currentVersion} · Automatically backs up <span className="font-mono">~/.serverhub</span> before updating.
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button size="xs" variant="ghost" onClick={dismissUpdateBanner}>
              Later
            </Button>
            <Button
              size="xs"
              variant="primary"
              icon={<Download className="w-3.5 h-3.5" />}
              onClick={() => openUpdateWizard({ autoStart: true })}
            >
              Update Now
            </Button>
          </div>
        </div>
      )}

      {/* Real Host & Fleet Operational Strip */}
      {loading && !metrics ? (
        <StatCardsSkeleton count={4} columnsClassName="grid-cols-1 sm:grid-cols-2 xl:grid-cols-4" />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
          <div className="rounded-xl glass-card p-4">
            <div className="flex items-center justify-between text-[12px] text-secondary mb-2">
              <span>Host CPU</span>
              <Cpu className="w-5 h-5 text-accent" />
            </div>
            <div className="text-[22px] font-semibold font-mono tabular-nums text-primary">
              {metrics ? `${metrics.cpuPercent.toFixed(1)}%` : '—'}
            </div>
            <div className="text-[12px] text-muted mt-1 font-mono tabular-nums">
              {metrics
                ? metrics.loadAvg
                  ? `${metrics.cpuCores} cores, load ${metrics.loadAvg[0].toFixed(2)}`
                  : `${metrics.cpuCores} cores`
                : 'Sampling CPU...'}
            </div>
          </div>

          <div className="rounded-xl glass-card p-4">
            <div className="flex items-center justify-between text-[12px] text-secondary mb-2">
              <span>Host Memory</span>
              <MemoryStick className="w-5 h-5 text-sky-600 dark:text-sky-400" />
            </div>
            <div className="text-[22px] font-semibold font-mono tabular-nums text-primary">
              {metrics ? `${metrics.ramPercent.toFixed(1)}%` : '—'}
            </div>
            <div className="text-[12px] text-muted mt-1 font-mono tabular-nums">
              {metrics
                ? `${formatMb(metrics.ramUsedMb)} / ${formatMb(metrics.ramTotalMb)}`
                : 'Sampling memory...'}
            </div>
          </div>

          <div className="rounded-xl glass-card p-4">
            <div className="flex items-center justify-between text-[12px] text-secondary mb-2">
              <span>Disk & Uptime</span>
              <HardDrive className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            </div>
            <div className="text-[22px] font-semibold font-mono tabular-nums text-primary">
              {metrics ? `${metrics.diskPercent.toFixed(0)}%` : '—'}
            </div>
            <div className="text-[12px] text-muted mt-1 font-mono tabular-nums">
              {metrics
                ? `${metrics.diskUsedGb} / ${metrics.diskTotalGb} GB, up ${formatDuration(metrics.uptimeSeconds)}`
                : 'Inspecting filesystem...'}
            </div>
          </div>

          <div className="rounded-xl glass-card p-4">
            <div className="flex items-center justify-between text-[12px] text-secondary mb-2">
              <span>Managed Servers</span>
              <Server className="w-4 h-4 text-secondary" />
            </div>
            <div className="text-[22px] font-semibold font-mono tabular-nums text-primary">
              {servers.length}
            </div>
            <div className="flex items-center gap-2 text-[12px] text-muted mt-1 font-mono tabular-nums">
              <span className="text-success">{runningCount} running</span>
              <span>·</span>
              <span>{stoppedCount} stopped</span>
              {errorCount > 0 && (
                <>
                  <span>·</span>
                  <span className="text-error">{errorCount} issue</span>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Host Telemetry Chart + Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-stretch">
        <div className="lg:col-span-2">
          <TelemetryChart
            title="Host Resource Utilization"
            subtitle={metrics ? `${metrics.hostname} (${metrics.platform} ${metrics.arch})` : 'Live OS telemetry'}
            timestamps={timestamps}
            maxY={100}
            unit="%"
            height={210}
            loading={loading && recentPoints.length === 0}
            series={chartSeries}
          />
        </div>

        <div className="rounded-xl glass-card p-4 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h2 className="section-title">Recent Activity</h2>
            <Button size="xs" variant="ghost" onClick={() => setRoute('alerts')}>
              {`Alerts (${unackedAlerts})`}
            </Button>
          </div>

          {loading && activities.length === 0 ? (
            <ListRowsSkeleton rows={4} compact />
          ) : activities.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-8 text-[13px] text-muted">
              <Activity className="w-5 h-5 mb-2 text-muted" />
              <p>No server lifecycle events recorded yet.</p>
              <p className="text-[12px] mt-0.5">Add or launch a server to track events.</p>
            </div>
          ) : (
            <div className="space-y-2.5 overflow-y-auto max-h-[210px] pr-1">
              {activities.slice(0, 8).map((act) => (
                <div
                  key={act.id}
                  className="flex items-start justify-between gap-3 py-1.5 border-b border-border-subtle last:border-b-0"
                >
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-primary truncate">{act.title}</div>
                    <div className="text-[12px] font-mono text-muted truncate">{act.detail}</div>
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-muted shrink-0">
                    {formatTimestamp(act.timestamp, settings.logs.timestampFormat)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Configured Servers Overview */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="section-title">Configured Servers</h2>
          {servers.length > 0 && (
            <Button size="xs" variant="ghost" onClick={() => setRoute('servers')}>
              Manage Servers
            </Button>
          )}
        </div>

        {loading && servers.length === 0 ? (
          <DataTable
            data={[]}
            columns={serverColumns}
            rowKey={(s) => s.id}
            loading={true}
          />
        ) : servers.length === 0 ? (
          <EmptyState
            icon={<Server className="w-5 h-5" />}
            title="No servers configured yet"
            description="ServerHub starts clean with live host telemetry active. Add a local process command or import an existing ServerHub configuration to begin."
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
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {servers.map((s) => {
              const groupName = s.groupId ? groups.find((g) => g.id === s.groupId)?.name : null;
              const p = s.partitions;
              return (
                <div
                  key={s.id}
                  className="rounded-xl glass-card server-card-spring hover:border-border-strong p-4 flex flex-col justify-between"
                >
                  <button
                    type="button"
                    onClick={() => openServerCard(s.id, 'overview')}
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
                            {s.cwd}
                            {groupName ? ` · ${groupName}` : ''}
                          </div>
                        </div>
                      </div>
                      <StatusIndicator status={s.status} />
                    </div>

                    <div className="mt-3 text-[12px] font-mono text-primary/90 truncate">{s.command}</div>

                    {gitStatusByServer[s.id] && (
                      <GitStatusBadges status={gitStatusByServer[s.id]} className="mt-2" />
                    )}

                    {(p?.redis?.enabled || p?.database?.enabled || p?.qdrant?.enabled) && (
                      <div className="flex flex-wrap items-center gap-1 mt-2">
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
                    )}
                  </button>

                  <div className="mt-4 pt-3 border-t border-border-subtle flex items-center justify-between gap-2 text-[12px]">
                    <div className="flex items-center gap-2.5 font-mono tabular-nums text-secondary min-w-0">
                      <span>:{s.port || '—'}</span>
                      <span>{s.status === 'running' ? `${s.cpuPercent.toFixed(1)}%` : 'CPU —'}</span>
                      <span>{s.status === 'running' ? formatMb(s.ramMb) : 'RAM —'}</span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        size="xs"
                        variant="ghost"
                        title="Open terminal"
                        onClick={() => openServerCard(s.id, 'terminal')}
                      >
                        <Terminal className="w-3.5 h-3.5" />
                      </Button>
                      {s.status === 'running' ? (
                        <Button size="xs" variant="ghost" onClick={() => stopServer(s.id)} title="Stop">
                          <Square className="w-3.5 h-3.5 text-error" />
                        </Button>
                      ) : (
                        <Button size="xs" variant="ghost" onClick={() => startServer(s.id)} title="Start">
                          <Play className="w-3.5 h-3.5 text-success" />
                        </Button>
                      )}
                      <Button size="xs" variant="ghost" onClick={() => restartServer(s.id)} title="Restart">
                        <RotateCw className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Live Log Tail */}
      <section className="rounded-xl glass-card overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border-subtle">
          <div className="flex items-center gap-2">
            <ScrollText className="w-4 h-4 text-secondary" />
            <h2 className="section-title">Live Log Stream</h2>
            {unackedAlerts > 0 && (
              <span className="inline-flex items-center gap-1 text-[12px] text-warning ml-2">
                <AlertTriangle className="w-3.5 h-3.5" />
                {unackedAlerts} unacknowledged
              </span>
            )}
          </div>
          <Button size="xs" variant="ghost" onClick={() => setRoute('logs')}>
            Open Log Viewer
          </Button>
        </div>

        {loading && tailLogs.length === 0 ? (
          <div className="px-4 py-2">
            <ListRowsSkeleton rows={4} compact />
          </div>
        ) : tailLogs.length === 0 ? (
          <div className="px-4 py-8 text-center text-[13px] text-muted">
            No server log lines captured yet. Start a configured server to stream stdout and stderr in real time.
          </div>
        ) : (
          <div className="p-3 font-mono text-[13px] leading-6 space-y-0.5 max-h-60 overflow-y-auto bg-app/50">
            {tailLogs.map((l) => {
              const lvlColor =
                l.level === 'ERROR'
                  ? 'text-error'
                  : l.level === 'WARN'
                  ? 'text-warning'
                  : l.level === 'DEBUG'
                  ? 'text-muted'
                  : 'text-[var(--accent-text)]';
              return (
                <div key={l.id} className="flex items-baseline gap-2.5 px-1.5 rounded hover:bg-hover/50">
                  <span className="text-muted tabular-nums shrink-0 text-[12px]">
                    {formatTimestamp(l.timestamp, settings.logs.timestampFormat)}
                  </span>
                  <span className="text-secondary shrink-0 w-28 truncate text-[12px]">
                    {l.serverName}
                  </span>
                  <span className={`font-medium shrink-0 w-12 text-[12px] ${lvlColor}`}>{l.level}</span>
                  <span className="text-primary break-all">{l.message}</span>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
