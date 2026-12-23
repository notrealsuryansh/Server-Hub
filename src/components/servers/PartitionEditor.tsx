import { useMemo, useState } from 'react';
import { Database, Layers, Plus, Sparkles, Trash2 } from 'lucide-react';
import type {
  CustomPartitionEntry,
  DatabasePartitionEngine,
  ManagedServer,
  ServerPartitionsConfig,
} from '../../shared/types';
import {
  allocateServerPartitions,
  buildPartitionEnvVars,
  DEFAULT_SERVICE_PORTS,
  slugifyPartitionDir,
  slugifyPartitionKey,
} from '../../shared/partitions';
import { Button, Input, Select, Switch } from '../ui/Primitives';

interface PartitionEditorProps {
  serverName: string;
  serverId?: string;
  existingServers: ManagedServer[];
  value: ServerPartitionsConfig;
  onChange: (next: ServerPartitionsConfig) => void;
}

export function PartitionEditor({
  serverName,
  serverId,
  existingServers,
  value,
  onChange,
}: PartitionEditorProps) {
  const [showEnvPreview, setShowEnvPreview] = useState(false);
  const slug = slugifyPartitionDir(serverName || 'server');
  const keySlug = slugifyPartitionKey(serverName || 'server');
  const dataDir = value.dataDir || `data/partitions/${slug}`;

  const envPreview = useMemo(
    () =>
      buildPartitionEnvVars(
        {
          id: serverId || 'preview',
          name: serverName || 'server',
          port: null,
          partitions: value,
        },
        { maskSecrets: true }
      ),
    [serverId, serverName, value]
  );

  const handleAutoAllocate = () => {
    const next = allocateServerPartitions(serverName || 'server', existingServers, {
      serverId,
      redis: value.redis?.enabled ?? true,
      database: value.database?.enabled ?? true,
      databaseEngine: value.database?.engine || 'sqlite',
      qdrant: value.qdrant?.enabled ?? true,
      existing: { ...value, dataDir: '' },
    });
    onChange(next);
  };

  const toggleRedis = (enabled: boolean) => {
    if (enabled && !value.redis) {
      const alloc = allocateServerPartitions(serverName || 'server', existingServers, {
        serverId,
        redis: true,
        database: false,
        qdrant: false,
        existing: value,
      });
      onChange({ ...value, isolatedDataDir: true, dataDir: value.dataDir || alloc.dataDir, redis: alloc.redis });
      return;
    }
    onChange({
      ...value,
      isolatedDataDir: enabled ? true : value.isolatedDataDir,
      redis: {
        host: value.redis?.host || '127.0.0.1',
        port: value.redis?.port || 6379,
        dbIndex: value.redis?.dbIndex ?? 0,
        keyPrefix: value.redis?.keyPrefix || `srv:${slug}:`,
        password: value.redis?.password || '',
        storagePath: value.redis?.storagePath || `${dataDir}/redis`,
        enabled,
      },
    });
  };

  const toggleDatabase = (enabled: boolean) => {
    if (enabled && !value.database) {
      const alloc = allocateServerPartitions(serverName || 'server', existingServers, {
        serverId,
        redis: false,
        database: true,
        databaseEngine: 'sqlite',
        qdrant: false,
        existing: value,
      });
      onChange({ ...value, isolatedDataDir: true, dataDir: value.dataDir || alloc.dataDir, database: alloc.database });
      return;
    }
    onChange({
      ...value,
      isolatedDataDir: enabled ? true : value.isolatedDataDir,
      database: {
        engine: value.database?.engine || 'sqlite',
        host: value.database?.host || '127.0.0.1',
        port: value.database?.port ?? 0,
        databaseName: value.database?.databaseName || `srv_${keySlug}`,
        schema: value.database?.schema || `srv_${keySlug}`,
        username: value.database?.username || '',
        password: value.database?.password || '',
        filePath: value.database?.filePath || `${dataDir}/db/app.sqlite`,
        enabled,
      },
    });
  };

  const toggleQdrant = (enabled: boolean) => {
    if (enabled && !value.qdrant) {
      const alloc = allocateServerPartitions(serverName || 'server', existingServers, {
        serverId,
        redis: false,
        database: false,
        qdrant: true,
        existing: value,
      });
      onChange({ ...value, isolatedDataDir: true, dataDir: value.dataDir || alloc.dataDir, qdrant: alloc.qdrant });
      return;
    }
    onChange({
      ...value,
      isolatedDataDir: enabled ? true : value.isolatedDataDir,
      qdrant: {
        host: value.qdrant?.host || '127.0.0.1',
        port: value.qdrant?.port || 6333,
        grpcPort: value.qdrant?.grpcPort || 6334,
        collectionPrefix: value.qdrant?.collectionPrefix || `srv_${keySlug}_`,
        apiKey: value.qdrant?.apiKey || '',
        storagePath: value.qdrant?.storagePath || `${dataDir}/qdrant`,
        enabled,
      },
    });
  };

  const addCustomService = () => {
    const next: CustomPartitionEntry = {
      id: `custom-${Date.now()}`,
      label: 'MinIO',
      envPrefix: 'MINIO',
      host: '127.0.0.1',
      port: 9000,
      namespace: slug,
      storagePath: `${dataDir}/minio`,
    };
    onChange({
      ...value,
      isolatedDataDir: true,
      custom: [...(value.custom || []), next],
    });
  };

  const updateCustom = (id: string, patch: Partial<CustomPartitionEntry>) => {
    onChange({
      ...value,
      custom: (value.custom || []).map((c) => (c.id === id ? { ...c, ...patch } : c)),
    });
  };

  const removeCustom = (id: string) => {
    onChange({
      ...value,
      custom: (value.custom || []).filter((c) => c.id !== id),
    });
  };

  const envEntries = Object.entries(envPreview);

  return (
    <div className="space-y-3 rounded-xl border border-border-subtle bg-elevated/25 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[13px] font-semibold text-primary">Isolated Service Partitions</div>
          <div className="text-[11px] text-secondary">
            Give this server its own Redis DB/prefix, Database schema/file, Qdrant collection, and data folder.
          </div>
        </div>
        <Button
          type="button"
          size="xs"
          variant="secondary"
          icon={<Sparkles className="w-3 h-3" />}
          onClick={handleAutoAllocate}
        >
          Auto-Assign Unique
        </Button>
      </div>

      {/* Isolated Data Dir */}
      <Input
        label="Isolated Data Directory"
        mono
        value={value.dataDir || ''}
        placeholder={`data/partitions/${slug}`}
        onChange={(e) =>
          onChange({
            ...value,
            isolatedDataDir: true,
            dataDir: e.target.value,
          })
        }
      />

      {/* Redis Partition */}
      <div className="rounded-lg border border-border-subtle bg-surface/60 p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-rose-600 dark:text-rose-400" />
            <span className="text-[13px] font-medium text-primary">Redis Partition</span>
          </div>
          <Switch
            checked={Boolean(value.redis?.enabled)}
            onChange={toggleRedis}
            ariaLabel="Toggle Redis partition"
          />
        </div>
        {value.redis?.enabled && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
            <Input
              label="Host"
              mono
              value={value.redis.host}
              onChange={(e) => onChange({ ...value, redis: { ...value.redis!, host: e.target.value } })}
            />
            <Input
              label="Port"
              mono
              type="number"
              value={String(value.redis.port)}
              onChange={(e) => onChange({ ...value, redis: { ...value.redis!, port: Number(e.target.value) || 6379 } })}
            />
            <Input
              label="DB Index (0–15)"
              mono
              type="number"
              min={0}
              max={15}
              value={String(value.redis.dbIndex)}
              onChange={(e) =>
                onChange({
                  ...value,
                  redis: { ...value.redis!, dbIndex: Math.min(15, Math.max(0, Number(e.target.value) || 0)) },
                })
              }
            />
            <Input
              label="Key Prefix"
              mono
              value={value.redis.keyPrefix}
              onChange={(e) => onChange({ ...value, redis: { ...value.redis!, keyPrefix: e.target.value } })}
            />
          </div>
        )}
      </div>

      {/* Database Partition */}
      <div className="rounded-lg border border-border-subtle bg-surface/60 p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span className="text-[13px] font-medium text-primary">Database Partition</span>
          </div>
          <Switch
            checked={Boolean(value.database?.enabled)}
            onChange={toggleDatabase}
            ariaLabel="Toggle Database partition"
          />
        </div>
        {value.database?.enabled && (
          <div className="space-y-2.5 pt-1">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <Select
                label="Engine"
                value={value.database.engine}
                onChange={(v) => {
                  const engine = v as DatabasePartitionEngine;
                  onChange({
                    ...value,
                    database: {
                      ...value.database!,
                      engine,
                      port: DEFAULT_SERVICE_PORTS[engine],
                    },
                  });
                }}
                options={[
                  { value: 'sqlite', label: 'SQLite (Local File)' },
                  { value: 'postgres', label: 'PostgreSQL' },
                  { value: 'mysql', label: 'MySQL' },
                  { value: 'mongodb', label: 'MongoDB' },
                ]}
              />
              <Input
                label="Database Name"
                mono
                value={value.database.databaseName}
                onChange={(e) =>
                  onChange({ ...value, database: { ...value.database!, databaseName: e.target.value } })
                }
              />
              <Input
                label="Schema / Namespace"
                mono
                value={value.database.schema}
                onChange={(e) => onChange({ ...value, database: { ...value.database!, schema: e.target.value } })}
              />
            </div>
            {value.database.engine === 'sqlite' ? (
              <Input
                label="SQLite File Path"
                mono
                value={value.database.filePath || ''}
                onChange={(e) => onChange({ ...value, database: { ...value.database!, filePath: e.target.value } })}
              />
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <Input
                  label="Host"
                  mono
                  value={value.database.host}
                  onChange={(e) => onChange({ ...value, database: { ...value.database!, host: e.target.value } })}
                />
                <Input
                  label="Port"
                  mono
                  type="number"
                  value={String(value.database.port || DEFAULT_SERVICE_PORTS[value.database.engine])}
                  onChange={(e) =>
                    onChange({
                      ...value,
                      database: { ...value.database!, port: Number(e.target.value) || DEFAULT_SERVICE_PORTS[value.database!.engine] },
                    })
                  }
                />
                <Input
                  label="Username"
                  mono
                  value={value.database.username || ''}
                  onChange={(e) => onChange({ ...value, database: { ...value.database!, username: e.target.value } })}
                />
                <Input
                  label="Password"
                  mono
                  type="password"
                  value={value.database.password || ''}
                  onChange={(e) => onChange({ ...value, database: { ...value.database!, password: e.target.value } })}
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Qdrant Vector DB Partition */}
      <div className="rounded-lg border border-border-subtle bg-surface/60 p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-pink-600 dark:text-pink-400" />
            <span className="text-[13px] font-medium text-primary">Qdrant Vector DB Partition</span>
          </div>
          <Switch
            checked={Boolean(value.qdrant?.enabled)}
            onChange={toggleQdrant}
            ariaLabel="Toggle Qdrant partition"
          />
        </div>
        {value.qdrant?.enabled && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
            <Input
              label="Host"
              mono
              value={value.qdrant.host}
              onChange={(e) => onChange({ ...value, qdrant: { ...value.qdrant!, host: e.target.value } })}
            />
            <Input
              label="HTTP Port"
              mono
              type="number"
              value={String(value.qdrant.port)}
              onChange={(e) => onChange({ ...value, qdrant: { ...value.qdrant!, port: Number(e.target.value) || 6333 } })}
            />
            <Input
              label="Collection Prefix"
              mono
              value={value.qdrant.collectionPrefix}
              onChange={(e) =>
                onChange({ ...value, qdrant: { ...value.qdrant!, collectionPrefix: e.target.value } })
              }
            />
            <Input
              label="Storage Path"
              mono
              value={value.qdrant.storagePath || ''}
              onChange={(e) => onChange({ ...value, qdrant: { ...value.qdrant!, storagePath: e.target.value } })}
            />
          </div>
        )}
      </div>

      {/* Custom Partitions */}
      {(value.custom || []).length > 0 && (
        <div className="space-y-2">
          {(value.custom || []).map((c) => (
            <div key={c.id} className="rounded-lg border border-border-subtle bg-surface/60 p-2.5 grid grid-cols-2 sm:grid-cols-12 gap-2 items-end">
              <div className="sm:col-span-3">
                <Input
                  label="Service"
                  value={c.label}
                  onChange={(e) => updateCustom(c.id, { label: e.target.value })}
                />
              </div>
              <div className="sm:col-span-2">
                <Input
                  label="Env Prefix"
                  mono
                  value={c.envPrefix}
                  onChange={(e) => updateCustom(c.id, { envPrefix: e.target.value.toUpperCase() })}
                />
              </div>
              <div className="sm:col-span-2">
                <Input
                  label="Port"
                  mono
                  type="number"
                  value={String(c.port)}
                  onChange={(e) => updateCustom(c.id, { port: Number(e.target.value) || 0 })}
                />
              </div>
              <div className="sm:col-span-4">
                <Input
                  label="Namespace / Bucket"
                  mono
                  value={c.namespace}
                  onChange={(e) => updateCustom(c.id, { namespace: e.target.value })}
                />
              </div>
              <div className="sm:col-span-1 flex justify-end">
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => removeCustom(c.id)}
                  title="Remove custom partition"
                >
                  <Trash2 className="w-3.5 h-3.5 text-error" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <Button type="button" size="xs" variant="outline" icon={<Plus className="w-3 h-3" />} onClick={addCustomService}>
          Add Custom Service Partition
        </Button>
        {envEntries.length > 0 && (
          <button
            type="button"
            onClick={() => setShowEnvPreview((v) => !v)}
            className="text-[12px] font-mono text-accent hover:underline cursor-pointer"
          >
            {showEnvPreview ? 'Hide' : 'Preview'} {envEntries.length} injected env vars
          </button>
        )}
      </div>

      {showEnvPreview && envEntries.length > 0 && (
        <div className="rounded-lg border border-border-subtle bg-app p-2.5 font-mono text-[11px] max-h-40 overflow-y-auto space-y-1">
          {envEntries.map(([k, v]) => (
            <div key={k} className="flex gap-2">
              <span className="text-accent shrink-0">{k}=</span>
              <span className="text-secondary break-all">{v}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
