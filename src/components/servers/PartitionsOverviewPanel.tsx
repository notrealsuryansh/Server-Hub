import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Database, FolderPlus, Layers, RefreshCw, Sparkles } from 'lucide-react';
import type { DatabasePartitionEngine, PartitionCollision, ServerPartitionsConfig } from '../../shared/types';
import { api } from '../../lib/api';
import { useServerHub } from '../../context/ServerHubContext';
import { Button, EmptyState, Select, StatusIndicator } from '../ui/Primitives';
import { RuntimeIcon } from '../ui/RuntimeIcon';
import { useToast } from '../ui/Toast';

interface PartitionRow {
  serverId: string;
  serverName: string;
  runtime: string;
  status: 'running' | 'stopped' | 'warning' | 'error';
  port: number | null;
  groupId: string | null;
  partitions: ServerPartitionsConfig;
  envPreview: Record<string, string>;
  requiredDirs: string[];
}

export function PartitionsOverviewPanel() {
  const { servers, groups, refreshAll } = useServerHub();
  const { pushToast } = useToast();
  const [rows, setRows] = useState<PartitionRow[]>([]);
  const [collisions, setCollisions] = useState<PartitionCollision[]>([]);
  const [busy, setBusy] = useState(false);
  const [defaultEngine, setDefaultEngine] = useState<DatabasePartitionEngine>('sqlite');

  const load = useCallback(async () => {
    try {
      const res = await api.listPartitions();
      setRows(res.partitions as PartitionRow[]);
      setCollisions(res.collisions);
    } catch (err) {
      pushToast('error', 'Failed to load partitions', err instanceof Error ? err.message : undefined);
    }
  }, [pushToast]);

  useEffect(() => {
    void load();
  }, [load, servers.length]);

  const handleAutoIsolateAll = async () => {
    setBusy(true);
    try {
      const res = await api.autoIsolatePartitions({
        redis: true,
        database: true,
        databaseEngine: defaultEngine,
        qdrant: true,
      });
      await refreshAll();
      await load();
      pushToast(
        'success',
        `Isolated ${res.updatedCount} server partition${res.updatedCount === 1 ? '' : 's'}`,
        res.collisions.length === 0 ? 'Zero Redis / DB / Qdrant collisions.' : `${res.collisions.length} collision(s) remain.`
      );
    } catch (err) {
      pushToast('error', 'Auto-isolation failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleProvision = async (serverId: string, serverName: string, createCompanions: boolean) => {
    setBusy(true);
    try {
      const res = await api.provisionServerPartitions(serverId, createCompanions);
      await refreshAll();
      await load();
      pushToast(
        'success',
        `Provisioned ${serverName}`,
        createCompanions && res.createdCompanions.length > 0
          ? `Created ${res.createdCompanions.length} companion service(s) + ${res.createdDirs.length} dir(s).`
          : `Created ${res.createdDirs.length} isolated partition dir(s).`
      );
    } catch (err) {
      pushToast('error', 'Provision failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface p-4">
        <div className="flex items-center gap-3 min-w-0">
          {collisions.length === 0 ? (
            <CheckCircle2 className="w-5 h-5 text-success shrink-0" />
          ) : (
            <AlertTriangle className="w-5 h-5 text-warning shrink-0" />
          )}
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-primary">
              {collisions.length === 0
                ? 'All Server Partitions Isolated'
                : `${collisions.length} Partition Collision${collisions.length === 1 ? '' : 's'} Detected`}
            </div>
            <div className="text-[12px] text-secondary">
              Each server gets its own Redis DB/prefix, Database name/schema/file, Qdrant collection prefix, and data folder injected automatically on launch.
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            ariaLabel="Default database engine for auto-isolation"
            value={defaultEngine}
            onChange={(v) => setDefaultEngine(v as DatabasePartitionEngine)}
            options={[
              { value: 'sqlite', label: 'SQLite' },
              { value: 'postgres', label: 'PostgreSQL' },
              { value: 'mysql', label: 'MySQL' },
              { value: 'mongodb', label: 'MongoDB' },
            ]}
            className="w-32"
          />
          <Button
            size="sm"
            variant="primary"
            loading={busy}
            icon={<Sparkles className="w-3.5 h-3.5" />}
            onClick={handleAutoIsolateAll}
          >
            Auto-Isolate All
          </Button>
          <Button size="sm" variant="ghost" icon={<RefreshCw className="w-3.5 h-3.5" />} onClick={load}>
            Refresh
          </Button>
        </div>
      </div>

      {collisions.length > 0 && (
        <div className="rounded-xl border border-warning/40 bg-warning/10 p-3.5 space-y-1.5">
          {collisions.map((c) => (
            <div key={c.id} className="text-[12px] text-warning flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>{c.message}</span>
            </div>
          ))}
        </div>
      )}

      {rows.length === 0 ? (
        <EmptyState
          icon={<Layers className="w-5 h-5" />}
          title="No servers configured yet"
          description="Add servers first, then auto-isolate Redis, Database, and Qdrant partitions per server."
        />
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
          {rows.map((row) => {
            const grp = groups.find((g) => g.id === row.groupId);
            const p = row.partitions || {};
            const hasAny = Boolean(p.redis?.enabled || p.database?.enabled || p.qdrant?.enabled || p.dataDir);
            return (
              <div
                key={row.serverId}
                className="rounded-xl border border-border-subtle bg-surface p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <RuntimeIcon runtime={row.runtime as Parameters<typeof RuntimeIcon>[0]['runtime']} size="sm" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[14px] font-semibold text-primary truncate">{row.serverName}</span>
                        <StatusIndicator status={row.status} />
                      </div>
                      <div className="text-[11px] font-mono text-muted">
                        Port {row.port || '—'}{grp ? ` · Group: ${grp.name}` : ''}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      size="xs"
                      variant="outline"
                      loading={busy}
                      icon={<FolderPlus className="w-3 h-3" />}
                      onClick={() => handleProvision(row.serverId, row.serverName, false)}
                      title="Create isolated partition folders on disk"
                    >
                      Init Dirs
                    </Button>
                    {(p.redis?.enabled || p.qdrant?.enabled || p.database?.engine === 'mongodb') && (
                      <Button
                        size="xs"
                        variant="secondary"
                        loading={busy}
                        onClick={() => handleProvision(row.serverId, row.serverName, true)}
                        title="Create dedicated Redis / Qdrant / MongoDB servers in the same group"
                      >
                        + Companions
                      </Button>
                    )}
                  </div>
                </div>

                {!hasAny ? (
                  <div className="rounded-lg border border-dashed border-border-subtle px-3 py-2.5 text-[12px] text-muted flex items-center justify-between gap-2">
                    <span>No isolated partitions assigned yet.</span>
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await api.autoPartitionServer(row.serverId, {
                            redis: true,
                            database: true,
                            databaseEngine: defaultEngine,
                            qdrant: true,
                          });
                          await refreshAll();
                          await load();
                          pushToast('success', `Partitions isolated for ${row.serverName}`);
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      Isolate Now
                    </Button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[12px]">
                    <div className="rounded-lg border border-border-subtle bg-elevated/35 p-2.5 space-y-1">
                      <div className="flex items-center gap-1.5 font-medium text-primary">
                        <Layers className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                        <span>Redis</span>
                      </div>
                      {p.redis?.enabled ? (
                        <div className="font-mono text-[11px] text-secondary space-y-0.5 break-all">
                          <div>{p.redis.host}:{p.redis.port}/db{p.redis.dbIndex}</div>
                          <div className="text-muted">{p.redis.keyPrefix}</div>
                        </div>
                      ) : (
                        <div className="text-[11px] text-muted">Disabled</div>
                      )}
                    </div>

                    <div className="rounded-lg border border-border-subtle bg-elevated/35 p-2.5 space-y-1">
                      <div className="flex items-center gap-1.5 font-medium text-primary">
                        <Database className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                        <span>Database</span>
                      </div>
                      {p.database?.enabled ? (
                        <div className="font-mono text-[11px] text-secondary space-y-0.5 break-all">
                          <div>{p.database.engine} · {p.database.databaseName}</div>
                          <div className="text-muted truncate">
                            {p.database.engine === 'sqlite' ? p.database.filePath : `${p.database.host}:${p.database.port}`}
                          </div>
                        </div>
                      ) : (
                        <div className="text-[11px] text-muted">Disabled</div>
                      )}
                    </div>

                    <div className="rounded-lg border border-border-subtle bg-elevated/35 p-2.5 space-y-1">
                      <div className="flex items-center gap-1.5 font-medium text-primary">
                        <Layers className="w-3.5 h-3.5 text-pink-600 dark:text-pink-400" />
                        <span>Qdrant</span>
                      </div>
                      {p.qdrant?.enabled ? (
                        <div className="font-mono text-[11px] text-secondary space-y-0.5 break-all">
                          <div>{p.qdrant.host}:{p.qdrant.port}</div>
                          <div className="text-muted">{p.qdrant.collectionPrefix}*</div>
                        </div>
                      ) : (
                        <div className="text-[11px] text-muted">Disabled</div>
                      )}
                    </div>
                  </div>
                )}

                {p.dataDir && (
                  <div className="text-[11px] font-mono text-muted truncate">
                    Dir: {p.dataDir} · {Object.keys(row.envPreview || {}).length} injected env vars
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
