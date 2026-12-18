import { useCallback, useEffect, useState } from 'react';
import {
  Box,
  Download,
  Layers,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
  ScrollText,
  Square,
  Trash2,
} from 'lucide-react';
import type { DockerContainerInfo, DockerOverview } from '../../shared/types';
import { api } from '../../lib/api';
import { Dialog } from '../ui/DialogAndMenu';
import { Button, EmptyState, Skeleton, StatusIndicator } from '../ui/Primitives';
import { useToast } from '../ui/Toast';

export function DockerPanel() {
  const { pushToast } = useToast();
  const [overview, setOverview] = useState<DockerOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [logsTarget, setLogsTarget] = useState<DockerContainerInfo | null>(null);
  const [containerLogs, setContainerLogs] = useState('');
  const [loadingLogs, setLoadingLogs] = useState(false);

  const loadDocker = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const res = await api.getDockerOverview();
      setOverview(res);
    } catch (err) {
      pushToast('error', 'Failed to inspect Docker', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadDocker(false);
  }, [loadDocker]);

  const handleContainerAction = async (
    container: DockerContainerInfo,
    action: 'start' | 'stop' | 'restart' | 'pause' | 'unpause' | 'remove'
  ) => {
    setBusyKey(`c:${container.id}:${action}`);
    try {
      const res = await api.dockerContainerAction(container.id, action);
      setOverview(res.overview);
      pushToast('success', `Container ${container.name}: ${action}`, res.output || undefined);
    } catch (err) {
      pushToast(
        'error',
        `Docker ${action} failed`,
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleComposeAction = async (
    action: 'up' | 'down' | 'restart' | 'pull',
    project?: string,
    composeFile?: string | null
  ) => {
    setBusyKey(`s:${project || composeFile}:${action}`);
    try {
      const res = await api.dockerComposeAction({
        action,
        project,
        composeFile: composeFile || undefined,
      });
      setOverview(res.overview);
      pushToast(
        'success',
        `Compose ${action}: ${project || composeFile || 'stack'}`,
        res.output || undefined
      );
    } catch (err) {
      pushToast(
        'error',
        `Compose ${action} failed`,
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setBusyKey(null);
    }
  };

  const openLogs = async (container: DockerContainerInfo) => {
    setLogsTarget(container);
    setLoadingLogs(true);
    try {
      const res = await api.getDockerContainerLogs(container.id, 300);
      setContainerLogs(res.logs || 'No container logs available.');
    } catch (err) {
      setContainerLogs(err instanceof Error ? err.message : 'Failed to fetch logs');
    } finally {
      setLoadingLogs(false);
    }
  };

  if (loading && !overview) {
    return (
      <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-3">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Daemon Status Banner */}
      <div className="rounded-xl border border-border-subtle bg-surface px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-elevated border border-border-subtle flex items-center justify-center text-[var(--accent-text)] shrink-0">
            <Box className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[14px] font-semibold text-primary">Docker Engine</span>
              <StatusIndicator
                status={overview?.daemonRunning ? 'online' : 'offline'}
                label={overview?.daemonRunning ? 'Daemon Ready' : 'Daemon Unavailable'}
              />
              {overview?.version && (
                <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-elevated border border-border-subtle text-secondary">
                  v{overview.version}
                </span>
              )}
            </div>
            <p className="text-[12px] text-secondary truncate mt-0.5">
              {overview?.daemonRunning
                ? `${overview.containers.length} container(s), ${overview.stacks.length} Compose stack(s), ${overview.images.length} local image(s)`
                : overview?.error || 'Install Docker Desktop / Docker Engine or start the daemon to manage containers here.'}
            </p>
          </div>
        </div>

        <Button
          size="sm"
          variant="outline"
          icon={<RefreshCw className="w-3.5 h-3.5" />}
          loading={loading}
          onClick={() => void loadDocker(false)}
        >
          Refresh Docker
        </Button>
      </div>

      {!overview?.daemonRunning ? (
        <EmptyState
          icon={<Box className="w-5 h-5" />}
          title="Docker daemon is not reachable"
          description={
            overview?.error ||
            'Start Docker Desktop or ensure your user has access to the Docker socket (/var/run/docker.sock), then click Refresh Docker.'
          }
          primaryAction={
            <Button
              variant="primary"
              icon={<RefreshCw className="w-4 h-4" />}
              onClick={() => void loadDocker(false)}
            >
              Retry Connection
            </Button>
          }
        />
      ) : (
        <>
          {/* Compose Stacks */}
          {overview.stacks.length > 0 && (
            <section className="space-y-2.5">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-[var(--accent-text)]" />
                <h2 className="text-[15px] font-semibold text-primary">Compose Stacks</h2>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {overview.stacks.map((stack) => (
                  <div
                    key={`${stack.project}-${stack.composeFile || ''}`}
                    className="rounded-xl border border-border-subtle bg-surface p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[14px] font-semibold text-primary truncate">
                          {stack.project}
                        </div>
                        <div className="text-[11px] font-mono text-muted truncate mt-0.5">
                          {stack.composeFile || 'Discovered via Docker labels'}
                        </div>
                      </div>
                      <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-elevated border border-border-subtle text-secondary shrink-0">
                        {stack.runningCount}/{stack.totalCount} running
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="xs"
                        variant="primary"
                        icon={<Play className="w-3 h-3" />}
                        loading={busyKey === `s:${stack.project || stack.composeFile}:up`}
                        onClick={() => void handleComposeAction('up', stack.project, stack.composeFile)}
                      >
                        Up
                      </Button>
                      <Button
                        size="xs"
                        variant="secondary"
                        icon={<RotateCw className="w-3 h-3" />}
                        loading={busyKey === `s:${stack.project || stack.composeFile}:restart`}
                        onClick={() => void handleComposeAction('restart', stack.project, stack.composeFile)}
                      >
                        Restart
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        icon={<Download className="w-3 h-3" />}
                        loading={busyKey === `s:${stack.project || stack.composeFile}:pull`}
                        onClick={() => void handleComposeAction('pull', stack.project, stack.composeFile)}
                      >
                        Pull
                      </Button>
                      <Button
                        size="xs"
                        variant="danger"
                        icon={<Square className="w-3 h-3" />}
                        loading={busyKey === `s:${stack.project || stack.composeFile}:down`}
                        onClick={() => void handleComposeAction('down', stack.project, stack.composeFile)}
                      >
                        Down
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Containers Table */}
          <section className="space-y-2.5">
            <h2 className="text-[15px] font-semibold text-primary">
              Containers ({overview.containers.length})
            </h2>
            {overview.containers.length === 0 ? (
              <EmptyState
                icon={<Box className="w-5 h-5" />}
                title="No Docker containers found"
                description="Create a container or run a Docker Compose stack to monitor and control containers from ServerHub."
              />
            ) : (
              <div className="rounded-xl border border-border-subtle bg-surface overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-border-subtle text-[12px] text-secondary">
                      <th className="py-2.5 px-4 font-medium">Container</th>
                      <th className="py-2.5 px-4 font-medium">Image</th>
                      <th className="py-2.5 px-4 font-medium">State</th>
                      <th className="py-2.5 px-4 font-medium">Ports</th>
                      <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle text-[13px]">
                    {overview.containers.map((c) => {
                      const isRunning = c.state === 'running';
                      const isPaused = c.state === 'paused';
                      return (
                        <tr key={c.id} className="hover:bg-hover/35 transition-colors">
                          <td className="py-2.5 px-4">
                            <div className="font-medium text-primary">{c.name}</div>
                            <div className="text-[11px] font-mono text-muted">
                              {c.id.slice(0, 12)}
                              {c.composeProject ? ` · ${c.composeProject}` : ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 font-mono text-[12px] text-secondary max-w-[220px] truncate">
                            {c.image}
                          </td>
                          <td className="py-2.5 px-4">
                            <StatusIndicator
                              status={
                                isRunning
                                  ? 'running'
                                  : isPaused
                                  ? 'warning'
                                  : c.state === 'dead'
                                  ? 'error'
                                  : 'stopped'
                              }
                              label={c.status || c.state}
                            />
                          </td>
                          <td className="py-2.5 px-4 font-mono text-[12px] text-secondary max-w-[200px] truncate">
                            {c.ports || '—'}
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <div className="inline-flex items-center justify-end gap-1">
                              {isRunning ? (
                                <>
                                  <Button
                                    size="xs"
                                    variant="ghost"
                                    loading={busyKey === `c:${c.id}:stop`}
                                    onClick={() => void handleContainerAction(c, 'stop')}
                                    title="Stop container"
                                  >
                                    <Square className="w-3.5 h-3.5 text-error" />
                                  </Button>
                                  <Button
                                    size="xs"
                                    variant="ghost"
                                    loading={busyKey === `c:${c.id}:pause`}
                                    onClick={() => void handleContainerAction(c, 'pause')}
                                    title="Pause container"
                                  >
                                    <Pause className="w-3.5 h-3.5 text-warning" />
                                  </Button>
                                </>
                              ) : isPaused ? (
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  loading={busyKey === `c:${c.id}:unpause`}
                                  onClick={() => void handleContainerAction(c, 'unpause')}
                                  title="Unpause container"
                                >
                                  <Play className="w-3.5 h-3.5 text-success" />
                                </Button>
                              ) : (
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  loading={busyKey === `c:${c.id}:start`}
                                  onClick={() => void handleContainerAction(c, 'start')}
                                  title="Start container"
                                >
                                  <Play className="w-3.5 h-3.5 text-success" />
                                </Button>
                              )}
                              <Button
                                size="xs"
                                variant="ghost"
                                loading={busyKey === `c:${c.id}:restart`}
                                onClick={() => void handleContainerAction(c, 'restart')}
                                title="Restart container"
                              >
                                <RotateCw className="w-3.5 h-3.5" />
                              </Button>
                              <Button
                                size="xs"
                                variant="ghost"
                                onClick={() => void openLogs(c)}
                                title="View container logs"
                              >
                                <ScrollText className="w-3.5 h-3.5" />
                              </Button>
                              <Button
                                size="xs"
                                variant="ghost"
                                loading={busyKey === `c:${c.id}:remove`}
                                onClick={() => void handleContainerAction(c, 'remove')}
                                title="Remove container"
                              >
                                <Trash2 className="w-3.5 h-3.5 text-error" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Local Images */}
          {overview.images.length > 0 && (
            <section className="space-y-2.5">
              <h2 className="text-[15px] font-semibold text-primary">
                Images ({overview.images.length})
              </h2>
              <div className="rounded-xl border border-border-subtle bg-surface overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-border-subtle text-[12px] text-secondary">
                      <th className="py-2 px-4 font-medium">Repository</th>
                      <th className="py-2 px-4 font-medium">Tag</th>
                      <th className="py-2 px-4 font-medium">Image ID</th>
                      <th className="py-2 px-4 font-medium">Size</th>
                      <th className="py-2 px-4 font-medium">Created</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle text-[12px]">
                    {overview.images.map((img, idx) => (
                      <tr key={`${img.id}-${img.tag}-${idx}`} className="hover:bg-hover/35">
                        <td className="py-2 px-4 font-mono text-primary">{img.repository}</td>
                        <td className="py-2 px-4 font-mono text-secondary">{img.tag}</td>
                        <td className="py-2 px-4 font-mono text-muted">{img.id.slice(0, 12)}</td>
                        <td className="py-2 px-4 font-mono text-secondary">{img.size}</td>
                        <td className="py-2 px-4 text-muted">{img.createdSince}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}

      <Dialog
        open={Boolean(logsTarget)}
        onClose={() => setLogsTarget(null)}
        title={logsTarget ? `Logs: ${logsTarget.name}` : 'Container Logs'}
        description={logsTarget ? `${logsTarget.image} (${logsTarget.id.slice(0, 12)})` : undefined}
        maxWidth="max-w-3xl"
        footer={
          logsTarget && (
            <>
              <Button
                size="sm"
                variant="outline"
                icon={<RefreshCw className="w-3.5 h-3.5" />}
                loading={loadingLogs}
                onClick={() => void openLogs(logsTarget)}
              >
                Refresh Logs
              </Button>
              <Button size="sm" variant="primary" onClick={() => setLogsTarget(null)}>
                Close
              </Button>
            </>
          )
        }
      >
        <pre className="rounded-xl border border-border-subtle bg-app p-3.5 font-mono text-[12px] text-primary max-h-[55vh] overflow-y-auto whitespace-pre-wrap break-words m-0">
          {loadingLogs ? 'Loading container output...' : containerLogs}
        </pre>
      </Dialog>
    </div>
  );
}
