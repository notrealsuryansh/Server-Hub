import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Braces,
  CheckCircle2,
  Copy,
  Database,
  FileCode2,
  FolderSearch,
  Layers,
  Minimize2,
  Plus,
  Server,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import type {
  DatabasePartitionEngine,
  ManagedServer,
  ServerPartitionsConfig,
  ServerRuntime,
} from '../../shared/types';
import {
  draftsToJson,
  formatJsonString,
  minifyJsonString,
  parseImportPayload,
  validateJsonString,
  type BatchServerDraft,
} from '../../shared/configImport';
import { hasAnyPartitionEnabled, pickNextFreePort } from '../../shared/partitions';
import { api } from '../../lib/api';
import { useServerHub } from '../../context/ServerHubContext';
import { PartitionEditor } from '../servers/PartitionEditor';
import { Dialog } from '../ui/DialogAndMenu';
import { Button, Checkbox, Input, Select, Switch, Tabs } from '../ui/Primitives';
import { ALL_RUNTIME_OPTIONS } from '../ui/RuntimeIcon';
import { useToast } from '../ui/Toast';

const SAMPLE_PACKAGE_JSON = `{
  "name": "smartkhata-stack",
  "scripts": {
    "api": "uvicorn main:app --port 8000",
    "web": "vite --port 5173",
    "worker": "node worker.js",
    "build": "vite build"
  }
}`;

const SAMPLE_COMPOSE = `services:
  api:
    image: node:22-alpine
    command: node server.js
    ports:
      - "8000:8000"
  redis:
    image: redis:7-alpine
    ports:
      - "6379:6379"
  postgres:
    image: postgres:16-alpine
    ports:
      - "5432:5432"`;

const SAMPLE_PROCFILE = `web: node server.js --port 3000
api: python3 -m uvicorn main:app --port 8000
worker: node jobs/worker.js`;

function createEmptyDraft(idx: number, defaultCwd = '.', defaultAutoRestart = true): BatchServerDraft {
  return {
    key: `batch-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    selected: true,
    name: `Server ${idx + 1}`,
    runtime: 'node',
    command: 'node -e "setInterval(() => console.log(\'heartbeat\', new Date().toISOString()), 3000)"',
    cwd: defaultCwd || '.',
    port: null,
    autoRestart: defaultAutoRestart,
    ramLimitMb: 1024,
  };
}

const QUICK_SERVER_TEMPLATES: Array<{
  id: string;
  label: string;
  name: string;
  runtime: ServerRuntime;
  command: string;
  needsPort: boolean;
}> = [
  {
    id: 'node-http',
    label: 'Node HTTP',
    name: 'Node HTTP Server',
    runtime: 'node',
    command: 'node -e "const h=require(\'http\'),p=process.env.PORT||4000;h.createServer((_,r)=>r.end(\'ServerHub Node OK\')).listen(p,()=>console.log(\'Listening on http://localhost:\'+p))"',
    needsPort: true,
  },
  {
    id: 'vite',
    label: 'Vite Dev',
    name: 'Vite Dev Server',
    runtime: 'node',
    command: 'npm run dev',
    needsPort: true,
  },
  {
    id: 'python-http',
    label: 'Python HTTP',
    name: 'Python Static Server',
    runtime: 'python',
    command: 'python3 -m http.server 8080',
    needsPort: true,
  },
  {
    id: 'heartbeat',
    label: 'Test Heartbeat',
    name: 'Heartbeat Worker',
    runtime: 'node',
    command: 'node -e "setInterval(() => console.log(\'heartbeat\', new Date().toISOString()), 2500)"',
    needsPort: false,
  },
];

export function ServerFormDialog({
  open,
  onClose,
  editing,
}: {
  open: boolean;
  onClose: () => void;
  editing?: ManagedServer | null;
}) {
  const { servers, groups, settings, detectedRuntimes, saveServer, startServer, openServerCard } = useServerHub();
  const { pushToast } = useToast();

  const [name, setName] = useState('');
  const [runtime, setRuntime] = useState<ServerRuntime>('node');
  const [command, setCommand] = useState('');
  const [cwd, setCwd] = useState('.');
  const [workspaceDirs, setWorkspaceDirs] = useState<string[]>(['.']);
  const [port, setPort] = useState('');
  const [groupId, setGroupId] = useState('');
  const [ramLimitMb, setRamLimitMb] = useState('1024');
  const [autoRestart, setAutoRestart] = useState(settings.processManagement.defaultAutoRestart);
  const [partitions, setPartitions] = useState<ServerPartitionsConfig>({});
  const [showPartitions, setShowPartitions] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (editing) {
      setName(editing.name);
      setRuntime(editing.runtime);
      setCommand(editing.command);
      setCwd(editing.cwd);
      setPort(editing.port ? String(editing.port) : '');
      setGroupId(editing.groupId || '');
      setRamLimitMb(String(editing.ramLimitMb || 1024));
      setAutoRestart(editing.autoRestart);
      setPartitions(editing.partitions || {});
      setShowPartitions(hasAnyPartitionEnabled(editing.partitions));
    } else {
      setName('');
      setRuntime('node');
      setCommand('node -e "const h=require(\'http\'),p=process.env.PORT||4000;h.createServer((_,r)=>r.end(\'ServerHub Node OK\')).listen(p,()=>console.log(\'Listening on http://localhost:\'+p))"');
      setCwd(settings.general.defaultProjectsPath || '.');
      setPort('');
      setGroupId('');
      setRamLimitMb('1024');
      setAutoRestart(settings.processManagement.defaultAutoRestart);
      setPartitions({});
      setShowPartitions(false);
    }
    let cancelled = false;
    void api
      .listFiles('.')
      .then((res) => {
        if (cancelled) return;
        const dirs = res.entries
          .filter((e) => e.isDir)
          .map((e) => e.relativePath)
          .slice(0, 24);
        setWorkspaceDirs(['.', ...dirs]);
      })
      .catch(() => {
        if (!cancelled) setWorkspaceDirs(['.']);
      });
    return () => {
      cancelled = true;
    };
  }, [editing, open, settings]);

  const computeFreePort = () => {
    const used = new Set<number>([3000]);
    for (const s of servers) {
      if (editing && s.id === editing.id) continue;
      if (s.port) used.add(s.port);
    }
    return pickNextFreePort(used, 4000);
  };

  const handleAssignFreePort = () => {
    const free = computeFreePort();
    setPort(String(free));
    pushToast('info', `Assigned free port ${free}`);
  };

  const applyQuickTemplate = (tpl: (typeof QUICK_SERVER_TEMPLATES)[number]) => {
    setName(tpl.name);
    setRuntime(tpl.runtime);
    setCommand(tpl.command);
    if (tpl.needsPort && !port.trim()) {
      const free = computeFreePort();
      setPort(String(free));
      if (tpl.id === 'python-http') {
        setCommand(`python3 -m http.server ${free}`);
      }
    }
    setError('');
  };

  const submitServer = async (startImmediately: boolean) => {
    if (!name.trim()) {
      setError('Server name is required.');
      return;
    }
    if (!command.trim()) {
      setError('Launch command is required.');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      const saved = await saveServer({
        id: editing?.id,
        name: name.trim(),
        runtime,
        command: command.trim(),
        cwd: cwd.trim() || '.',
        port: port.trim() ? Number(port.trim()) : null,
        groupId: groupId || null,
        ramLimitMb: Number(ramLimitMb) || 1024,
        autoRestart,
        partitions,
      });
      if (startImmediately && saved?.id) {
        await startServer(saved.id);
        pushToast('success', 'Server created & started', saved.name);
        if (!editing) openServerCard(saved.id, 'logs');
      } else {
        pushToast('success', editing ? 'Server updated' : 'Server configured', name.trim());
        if (!editing && saved?.id) openServerCard(saved.id, 'overview');
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save server');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitServer(false);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth={showPartitions ? 'max-w-3xl' : 'max-w-xl'}
      title={editing ? `Edit ${editing.name}` : 'Add Server'}
      description="Configure a local process command to launch, monitor, and capture logs."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {!editing && (
            <Button
              variant="outline"
              loading={submitting}
              onClick={() => void submitServer(false)}
            >
              Save Only
            </Button>
          )}
          <Button
            variant="primary"
            loading={submitting}
            onClick={() => void submitServer(!editing)}
          >
            {editing ? 'Save Changes' : 'Create & Start'}
          </Button>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-lg border border-error/40 bg-error/10 px-3 py-2 text-[13px] text-error">
            {error}
          </div>
        )}
        {!editing && (
          <div className="space-y-1.5">
            <div className="text-[12px] font-medium text-secondary">Quick presets</div>
            <div className="flex flex-wrap items-center gap-1.5">
              {QUICK_SERVER_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => applyQuickTemplate(tpl)}
                  className="apple-btn apple-btn-outline h-7 px-2.5 rounded-lg text-[12px] text-primary cursor-pointer"
                >
                  {tpl.label}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <Input
            label="Server Name"
            placeholder="e.g. API Service"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <Select
            label="Runtime"
            value={runtime}
            onChange={(v) => setRuntime(v as ServerRuntime)}
            options={ALL_RUNTIME_OPTIONS}
          />
        </div>
        {(() => {
          const info = detectedRuntimes.find((r) => r.id === runtime);
          if (!info) return null;
          return (
            <div className="text-[12px] text-secondary flex items-center gap-2">
              <span
                className={`font-mono px-1.5 py-0.5 rounded border ${
                  info.available
                    ? 'border-success/30 bg-success/10 text-success'
                    : 'border-border-subtle bg-elevated text-muted'
                }`}
              >
                {info.available ? `Detected: ${info.version || info.binary}` : `Binary "${info.binary}" not found on PATH`}
              </span>
            </div>
          );
        })()}

        <Input
          label="Launch Command"
          mono
          placeholder="npm run dev, node server.js, or python3 -m http.server 8080"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          hint="Supports npm, npx, Windows .cmd shims, and shell operators (&&, |). Logs stream live immediately."
          required
        />

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-primary">Working Directory</span>
              {workspaceDirs.length > 1 && (
                <select
                  aria-label="Pick workspace folder"
                  value={workspaceDirs.includes(cwd) ? cwd : ''}
                  onChange={(e) => {
                    if (e.target.value) setCwd(e.target.value);
                  }}
                  className="max-w-[100px] text-[11px] font-mono text-accent bg-transparent cursor-pointer focus:outline-none"
                >
                  <option value="">Browse…</option>
                  {workspaceDirs.map((dir) => (
                    <option key={dir} value={dir}>
                      {dir}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <Input
              aria-label="Working Directory"
              mono
              placeholder="."
              value={cwd}
              onChange={(e) => setCwd(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-primary">Port</span>
              <button
                type="button"
                onClick={handleAssignFreePort}
                className="text-[11px] font-mono text-accent hover:underline cursor-pointer"
              >
                Free Port
              </button>
            </div>
            <Input
              aria-label="Port (Optional)"
              mono
              type="number"
              placeholder="Auto / 4000"
              value={port}
              onChange={(e) => setPort(e.target.value)}
            />
          </div>
          <Input
            label="RAM Target (MB)"
            mono
            type="number"
            value={ramLimitMb}
            onChange={(e) => setRamLimitMb(e.target.value)}
          />
        </div>

        <Select
          label="Project Group"
          value={groupId}
          onChange={setGroupId}
          options={[
            { value: '', label: 'Ungrouped' },
            ...groups.map((g) => ({ value: g.id, label: g.name })),
          ]}
        />

        <div className="flex items-center justify-between pt-2 border-t border-border-subtle">
          <div>
            <div className="text-[13px] font-medium text-primary">Auto-restart on unexpected exit</div>
            <div className="text-[12px] text-secondary">
              Automatically relaunch if the process exits with a non-zero code.
            </div>
          </div>
          <Switch checked={autoRestart} onChange={setAutoRestart} ariaLabel="Auto-restart" />
        </div>

        <div className="pt-2 border-t border-border-subtle space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 text-[13px] font-medium text-primary">
                <Database className="w-3.5 h-3.5 text-accent" />
                <span>Isolated Service Partitions (Redis, DB, Qdrant)</span>
              </div>
              <div className="text-[12px] text-secondary">
                Assign separate Redis DB/prefix, database schema/file, Qdrant collections, and data dir.
              </div>
            </div>
            <Switch
              checked={showPartitions}
              onChange={setShowPartitions}
              ariaLabel="Toggle isolated service partitions"
            />
          </div>
          {showPartitions && (
            <PartitionEditor
              serverName={name || editing?.name || 'server'}
              serverId={editing?.id}
              existingServers={servers}
              value={partitions}
              onChange={setPartitions}
            />
          )}
        </div>
      </form>
    </Dialog>
  );
}

type ModalTab = 'import' | 'batch' | 'formatter';

export function ImportConfigDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { groups, servers, settings, refreshAll, batchConfigureServers } = useServerHub();
  const { pushToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [tab, setTab] = useState<ModalTab>('import');
  const [sourceName, setSourceName] = useState('');
  const [rawSource, setRawSource] = useState('');
  const [importDrafts, setImportDrafts] = useState<BatchServerDraft[]>([]);
  const [batchDrafts, setBatchDrafts] = useState<BatchServerDraft[]>([]);

  const [groupMode, setGroupMode] = useState<'none' | 'existing' | 'new'>('none');
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [newGroupName, setNewGroupName] = useState('');
  const [autoAssignPorts, setAutoAssignPorts] = useState(true);
  const [isolatePartitions, setIsolatePartitions] = useState(true);
  const [partitionEngine, setPartitionEngine] = useState<DatabasePartitionEngine>('sqlite');
  const [includeRedis, setIncludeRedis] = useState(true);
  const [includeDatabase, setIncludeDatabase] = useState(true);
  const [includeQdrant, setIncludeQdrant] = useState(false);

  const [discoveredFiles, setDiscoveredFiles] = useState<
    Array<{
      relativePath: string;
      cwd: string;
      filename: string;
      format: string;
      suggestedGroupName: string;
      servers: BatchServerDraft[];
    }>
  >([]);
  const [scanningWorkspace, setScanningWorkspace] = useState(false);

  const [jsonEditor, setJsonEditor] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (batchDrafts.length === 0) {
      setBatchDrafts([
        createEmptyDraft(0, settings.general.defaultProjectsPath || '.', settings.processManagement.defaultAutoRestart),
        createEmptyDraft(1, settings.general.defaultProjectsPath || '.', settings.processManagement.defaultAutoRestart),
      ]);
    }
    if (!jsonEditor.trim()) {
      setJsonEditor(draftsToJson([], servers));
    }
  }, [batchDrafts.length, jsonEditor, open, servers, settings]);

  const parsedSource = useMemo(
    () => parseImportPayload(rawSource, sourceName, settings.general.defaultProjectsPath || '.'),
    [rawSource, settings.general.defaultProjectsPath, sourceName]
  );

  useEffect(() => {
    setImportDrafts(parsedSource.servers);
    if (parsedSource.suggestedGroupName && parsedSource.servers.length > 1) {
      setGroupMode('new');
      setNewGroupName(parsedSource.suggestedGroupName);
    }
  }, [parsedSource]);

  const jsonValidation = useMemo(() => validateJsonString(jsonEditor), [jsonEditor]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSourceName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      setRawSource(content);
      setError('');
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleScanWorkspace = async () => {
    setError('');
    setScanningWorkspace(true);
    try {
      const res = await api.discoverServers('.');
      setDiscoveredFiles(res.files);
      if (res.files.length === 0) {
        pushToast('info', 'No package.json, Procfile, or compose files found in workspace');
      } else {
        pushToast('success', `Discovered ${res.files.length} project config file${res.files.length === 1 ? '' : 's'}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Workspace scan failed');
    } finally {
      setScanningWorkspace(false);
    }
  };

  const loadDiscoveredFile = (file: (typeof discoveredFiles)[number]) => {
    setError('');
    setSourceName(file.filename);
    setImportDrafts(file.servers.map((s) => ({ ...s })));
    setRawSource(draftsToJson(file.servers));
    if (file.suggestedGroupName) {
      setGroupMode('new');
      setNewGroupName(file.suggestedGroupName);
    }
    pushToast('info', `Loaded ${file.relativePath}`, `${file.servers.length} service candidates`);
  };

  const handleFormatImportSource = (minify = false) => {
    setError('');
    try {
      const res = minify ? minifyJsonString(rawSource) : formatJsonString(rawSource, 2);
      setRawSource(res.formatted);
      pushToast('success', minify ? 'JSON minified' : 'JSON formatted');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Source is not valid JSON');
    }
  };

  const formatFormatterEditor = (indent: number, sortKeys = false, minify = false) => {
    setError('');
    try {
      const res = minify ? minifyJsonString(jsonEditor) : formatJsonString(jsonEditor, indent, sortKeys);
      setJsonEditor(res.formatted);
      pushToast('success', minify ? 'JSON minified' : `Formatted (${indent} spaces${sortKeys ? ', sorted' : ''})`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid JSON syntax');
    }
  };

  const updateDraft = (
    setter: React.Dispatch<React.SetStateAction<BatchServerDraft[]>>,
    key: string,
    patch: Partial<BatchServerDraft>
  ) => {
    setter((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  };

  const applyStackTemplate = (kind: 'fullstack' | 'python' | 'qdrant' | 'blank3') => {
    const cwd = settings.general.defaultProjectsPath || '.';
    if (kind === 'fullstack') {
      setBatchDrafts([
        {
          key: `tpl-api-${Date.now()}`,
          selected: true,
          name: 'Backend API',
          runtime: 'node',
          command: 'npm run dev',
          cwd,
          port: 4000,
          autoRestart: true,
          ramLimitMb: 1024,
        },
        {
          key: `tpl-web-${Date.now() + 1}`,
          selected: true,
          name: 'Frontend Vite',
          runtime: 'node',
          command: 'npx vite --port 5173',
          cwd,
          port: 5173,
          autoRestart: true,
          ramLimitMb: 1024,
        },
        {
          key: `tpl-redis-${Date.now() + 2}`,
          selected: true,
          name: 'Redis Cache',
          runtime: 'redis',
          command: 'redis-server --port 6379',
          cwd,
          port: 6379,
          autoRestart: true,
          ramLimitMb: 512,
        },
      ]);
      setGroupMode('new');
      setNewGroupName('Full-Stack App');
    } else if (kind === 'qdrant') {
      setBatchDrafts([
        {
          key: `tpl-q-api-${Date.now()}`,
          selected: true,
          name: 'RAG API',
          runtime: 'node',
          command: 'node server.js',
          cwd,
          port: 4100,
          autoRestart: true,
          ramLimitMb: 1024,
        },
        {
          key: `tpl-q-redis-${Date.now() + 1}`,
          selected: true,
          name: 'RAG Redis',
          runtime: 'redis',
          command: 'redis-server --port 6380',
          cwd,
          port: 6380,
          autoRestart: true,
          ramLimitMb: 512,
        },
        {
          key: `tpl-q-vec-${Date.now() + 2}`,
          selected: true,
          name: 'Qdrant Vector DB',
          runtime: 'qdrant',
          command: 'qdrant',
          cwd,
          port: 6333,
          autoRestart: true,
          ramLimitMb: 1024,
        },
        {
          key: `tpl-q-worker-${Date.now() + 3}`,
          selected: true,
          name: 'Embeddings Worker',
          runtime: 'node',
          command: 'node worker.js',
          cwd,
          port: null,
          autoRestart: true,
          ramLimitMb: 512,
        },
      ]);
      setGroupMode('new');
      setNewGroupName('Full-Stack + Qdrant');
      setIsolatePartitions(true);
      setIncludeRedis(true);
      setIncludeDatabase(true);
      setIncludeQdrant(true);
    } else if (kind === 'python') {
      setBatchDrafts([
        {
          key: `tpl-py-${Date.now()}`,
          selected: true,
          name: 'FastAPI Server',
          runtime: 'python',
          command: 'uvicorn main:app --reload --port 8000',
          cwd,
          port: 8000,
          autoRestart: true,
          ramLimitMb: 1024,
        },
        {
          key: `tpl-worker-${Date.now() + 1}`,
          selected: true,
          name: 'Async Worker',
          runtime: 'python',
          command: 'python3 worker.py',
          cwd,
          port: null,
          autoRestart: true,
          ramLimitMb: 512,
        },
        {
          key: `tpl-pg-${Date.now() + 2}`,
          selected: true,
          name: 'PostgreSQL DB',
          runtime: 'postgres',
          command: 'postgres -p 5432',
          cwd,
          port: 5432,
          autoRestart: true,
          ramLimitMb: 1024,
        },
      ]);
      setGroupMode('new');
      setNewGroupName('Python Microservices');
    } else {
      setBatchDrafts([
        createEmptyDraft(0, cwd, true),
        createEmptyDraft(1, cwd, true),
        createEmptyDraft(2, cwd, true),
      ]);
    }
  };

  const resolveGroupPayload = () => {
    if (groupMode === 'new' && newGroupName.trim()) {
      return { groupName: newGroupName.trim(), groupId: null };
    }
    if (groupMode === 'existing' && selectedGroupId) {
      return { groupId: selectedGroupId, groupName: undefined };
    }
    return { groupId: null, groupName: undefined };
  };

  const handleBatchSubmit = async (rows: BatchServerDraft[]) => {
    const selected = rows.filter((r) => r.selected && r.name.trim() && r.command.trim());
    if (selected.length === 0) {
      setError('Select at least one valid server with a name and launch command.');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      const grp = resolveGroupPayload();
      const res = await batchConfigureServers({
        servers: selected.map((s) => ({
          name: s.name.trim(),
          runtime: s.runtime,
          command: s.command.trim(),
          cwd: s.cwd.trim() || '.',
          port: s.port,
          autoRestart: s.autoRestart,
          ramLimitMb: s.ramLimitMb,
        })),
        autoAssignPorts,
        isolatePartitions,
        ...(isolatePartitions
          ? {
              partitionServices: {
                redis: includeRedis,
                database: includeDatabase,
                databaseEngine: partitionEngine,
                qdrant: includeQdrant,
              },
            }
          : {}),
        ...grp,
      });
      pushToast(
        'success',
        `Configured ${res.createdCount} server${res.createdCount === 1 ? '' : 's'}`,
        res.group
          ? `Assigned to group "${res.group.name}"${isolatePartitions ? ' with isolated partitions' : ''}`
          : isolatePartitions
            ? 'Isolated partitions assigned'
            : undefined
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Batch configuration failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleFullBackupImport = async (jsonStr: string) => {
    setError('');
    setSubmitting(true);
    try {
      const parsed = JSON.parse(jsonStr);
      await api.importConfig(parsed);
      await refreshAll();
      pushToast('success', 'Full ServerHub backup imported');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid JSON backup payload');
    } finally {
      setSubmitting(false);
    }
  };

  const handleApplyFormatterJson = async () => {
    setError('');
    const parsed = parseImportPayload(jsonEditor, 'config.json', settings.general.defaultProjectsPath || '.');
    if (parsed.hasFullBackup) {
      await handleFullBackupImport(jsonEditor);
      return;
    }
    if (parsed.servers.length === 0) {
      setError(parsed.warnings[0] || 'No servers or backup fields found in JSON.');
      return;
    }
    await handleBatchSubmit(parsed.servers);
  };

  const renderGroupSelector = () => (
    <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-border-subtle bg-elevated/35 p-3">
      <div className="flex items-center gap-1.5 text-[12px] font-medium text-secondary">
        <Layers className="w-3.5 h-3.5 text-accent" />
        <span>Group Assignment</span>
      </div>
      <Select
        ariaLabel="Group assignment mode"
        value={groupMode}
        onChange={(v) => setGroupMode(v as typeof groupMode)}
        options={[
          { value: 'none', label: 'No Group (Ungrouped)' },
          { value: 'new', label: 'Create New Group' },
          ...(groups.length > 0 ? [{ value: 'existing', label: 'Existing Group' }] : []),
        ]}
        className="w-44"
      />
      {groupMode === 'new' && (
        <input
          type="text"
          aria-label="New project group name"
          placeholder="New group name..."
          value={newGroupName}
          onChange={(e) => setNewGroupName(e.target.value)}
          className="h-9 flex-1 min-w-[180px] rounded-lg bg-elevated border border-border-subtle px-3 text-[13px] text-primary placeholder:text-muted focus:outline-none focus:border-accent"
        />
      )}
      {groupMode === 'existing' && (
        <Select
          ariaLabel="Existing project group"
          value={selectedGroupId || groups[0]?.id || ''}
          onChange={setSelectedGroupId}
          options={groups.map((g) => ({ value: g.id, label: g.name }))}
          className="w-48"
        />
      )}
    </div>
  );

  const renderIsolationControls = () => (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-elevated/25 px-3 py-2.5 text-[12px]">
      <div className="flex flex-wrap items-center gap-4">
        <Checkbox
          checked={autoAssignPorts}
          onChange={setAutoAssignPorts}
          label="Auto-assign unique free ports"
        />
        <Checkbox
          checked={isolatePartitions}
          onChange={setIsolatePartitions}
          label="Isolate service partitions per server"
        />
      </div>
      {isolatePartitions && (
        <div className="flex flex-wrap items-center gap-3">
          <Checkbox checked={includeRedis} onChange={setIncludeRedis} label="Redis" />
          <Checkbox checked={includeDatabase} onChange={setIncludeDatabase} label="DB" />
          {includeDatabase && (
            <Select
              ariaLabel="Default partition database engine"
              value={partitionEngine}
              onChange={(v) => setPartitionEngine(v as DatabasePartitionEngine)}
              options={[
                { value: 'sqlite', label: 'SQLite' },
                { value: 'postgres', label: 'Postgres' },
                { value: 'mysql', label: 'MySQL' },
                { value: 'mongodb', label: 'MongoDB' },
              ]}
              className="w-28"
            />
          )}
          <Checkbox checked={includeQdrant} onChange={setIncludeQdrant} label="Qdrant" />
        </div>
      )}
    </div>
  );

  const renderDraftRows = (
    rows: BatchServerDraft[],
    setter: React.Dispatch<React.SetStateAction<BatchServerDraft[]>>,
    allowRemove: boolean
  ) => (
    <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
      {rows.map((row, idx) => (
        <div
          key={row.key}
          className={`rounded-xl border p-3 space-y-2.5 transition-colors ${
            row.selected
              ? 'border-border-subtle bg-elevated/35'
              : 'border-border-subtle/50 bg-surface/40 opacity-65'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <Checkbox
              checked={row.selected}
              onChange={(val) => updateDraft(setter, row.key, { selected: val })}
              label={`#${idx + 1}`}
            />
            <input
              type="text"
              aria-label={`Server ${idx + 1} name`}
              placeholder="Server name"
              value={row.name}
              onChange={(e) => updateDraft(setter, row.key, { name: e.target.value })}
              className="h-8 flex-1 min-w-[140px] rounded-lg bg-app border border-border-subtle px-2.5 text-[13px] text-primary focus:outline-none focus:border-accent"
            />
            <Select
              ariaLabel={`Server ${idx + 1} runtime`}
              value={row.runtime}
              onChange={(val) => updateDraft(setter, row.key, { runtime: val as ServerRuntime })}
              options={ALL_RUNTIME_OPTIONS}
              className="w-32"
            />
            <input
              type="number"
              aria-label={`Server ${idx + 1} port`}
              placeholder="Port"
              value={row.port ?? ''}
              onChange={(e) =>
                updateDraft(setter, row.key, {
                  port: e.target.value.trim() ? Number(e.target.value) : null,
                })
              }
              className="h-8 w-22 rounded-lg bg-app border border-border-subtle px-2.5 font-mono text-[12px] text-primary focus:outline-none focus:border-accent"
            />
            <div className="flex items-center gap-1.5 ml-auto">
              <span className="text-[11px] text-muted">Auto</span>
              <Switch
                checked={row.autoRestart}
                onChange={(val) => updateDraft(setter, row.key, { autoRestart: val })}
                ariaLabel={`Auto-restart server ${idx + 1}`}
              />
              {allowRemove && rows.length > 1 && (
                <button
                  type="button"
                  aria-label={`Remove row ${idx + 1}`}
                  onClick={() => setter((prev) => prev.filter((r) => r.key !== row.key))}
                  className="apple-btn apple-btn-ghost p-1.5 rounded-lg text-muted hover:text-error hover:bg-error/10 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="text"
              aria-label={`Server ${idx + 1} command`}
              placeholder="Launch command"
              value={row.command}
              onChange={(e) => updateDraft(setter, row.key, { command: e.target.value })}
              className="sm:col-span-8 h-8 rounded-lg bg-app border border-border-subtle px-2.5 font-mono text-[12px] text-primary focus:outline-none focus:border-accent"
            />
            <input
              type="text"
              aria-label={`Server ${idx + 1} working directory`}
              placeholder="Working dir (.)"
              value={row.cwd}
              onChange={(e) => updateDraft(setter, row.key, { cwd: e.target.value })}
              className="sm:col-span-4 h-8 rounded-lg bg-app border border-border-subtle px-2.5 font-mono text-[12px] text-primary focus:outline-none focus:border-accent"
            />
          </div>

          {row.sourceLabel && (
            <div className="text-[11px] font-mono text-muted truncate">{row.sourceLabel}</div>
          )}
        </div>
      ))}
    </div>
  );

  const selectedImportCount = importDrafts.filter((d) => d.selected).length;
  const selectedBatchCount = batchDrafts.filter((d) => d.selected && d.name.trim() && d.command.trim()).length;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth="max-w-4xl"
      title="Import & Multi-Server Configurator"
      description="Import package.json, docker-compose, Procfile, or JSON backups, configure multiple servers at once, and format JSON."
      footer={
        tab === 'import' ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            {parsedSource.hasFullBackup && (
              <Button
                variant="outline"
                loading={submitting}
                onClick={() => handleFullBackupImport(rawSource)}
              >
                Restore Full Backup
              </Button>
            )}
            <Button
              variant="primary"
              loading={submitting}
              disabled={selectedImportCount === 0}
              onClick={() => handleBatchSubmit(importDrafts)}
            >
              Configure {selectedImportCount} Server{selectedImportCount === 1 ? '' : 's'}
            </Button>
          </>
        ) : tab === 'batch' ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="outline"
              icon={<Braces className="w-3.5 h-3.5" />}
              onClick={() => {
                setJsonEditor(draftsToJson(batchDrafts));
                setTab('formatter');
              }}
            >
              View Formatted JSON
            </Button>
            <Button
              variant="primary"
              loading={submitting}
              disabled={selectedBatchCount === 0}
              onClick={() => handleBatchSubmit(batchDrafts)}
            >
              Create {selectedBatchCount} Server{selectedBatchCount === 1 ? '' : 's'}
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="outline"
              disabled={!jsonValidation.valid}
              onClick={() => {
                const parsed = parseImportPayload(jsonEditor, 'config.json', settings.general.defaultProjectsPath || '.');
                if (parsed.servers.length === 0) {
                  setError('No server entries detected inside this JSON.');
                  return;
                }
                setBatchDrafts(parsed.servers);
                setTab('batch');
                pushToast('info', `Loaded ${parsed.servers.length} servers into Batch Builder`);
              }}
            >
              Edit in Batch Builder
            </Button>
            <Button
              variant="primary"
              loading={submitting}
              disabled={!jsonValidation.valid}
              onClick={handleApplyFormatterJson}
            >
              Apply JSON Config
            </Button>
          </>
        )
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Tabs
            variant="segmented"
            activeId={tab}
            onChange={(id) => {
              setError('');
              setTab(id as ModalTab);
            }}
            tabs={[
              { id: 'import', label: 'Import File / package.json', icon: <Upload className="w-3.5 h-3.5" /> },
              { id: 'batch', label: 'Batch Configure', icon: <Server className="w-3.5 h-3.5" />, count: batchDrafts.length },
              { id: 'formatter', label: 'JSON Formatter', icon: <Braces className="w-3.5 h-3.5" /> },
            ]}
          />
        </div>

        {error && (
          <div className="rounded-lg border border-error/40 bg-error/10 px-3 py-2 text-[13px] text-error">
            {error}
          </div>
        )}

        {tab === 'import' && (
          <div className="space-y-3.5">
            {/* Actions Bar */}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                loading={scanningWorkspace}
                icon={<FolderSearch className="w-3.5 h-3.5" />}
                onClick={handleScanWorkspace}
              >
                Scan Workspace
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                aria-label="Upload config file"
                accept=".json,.yml,.yaml,Procfile,.txt"
                onChange={handleFileUpload}
                className="hidden"
              />
              <Button
                size="sm"
                variant="outline"
                icon={<Upload className="w-3.5 h-3.5" />}
                onClick={() => fileInputRef.current?.click()}
              >
                Upload File
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  setSourceName('package.json');
                  setRawSource(SAMPLE_PACKAGE_JSON);
                }}
              >
                Sample package.json
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  setSourceName('docker-compose.yml');
                  setRawSource(SAMPLE_COMPOSE);
                }}
              >
                Sample docker-compose
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  setSourceName('Procfile');
                  setRawSource(SAMPLE_PROCFILE);
                }}
              >
                Sample Procfile
              </Button>
            </div>

            {/* Discovered Project Configs */}
            {discoveredFiles.length > 0 && (
              <div className="rounded-xl border border-border-subtle bg-elevated/35 p-3 space-y-2">
                <div className="text-[12px] font-medium text-secondary">
                  Discovered Workspace Configs ({discoveredFiles.length})
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-32 overflow-y-auto">
                  {discoveredFiles.map((f) => (
                    <div
                      key={f.relativePath}
                      className="flex items-center justify-between gap-2 rounded-lg glass-card px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-[12px] text-primary truncate">{f.relativePath}</div>
                        <div className="text-[11px] text-muted">
                          {f.servers.length} script{f.servers.length === 1 ? '' : 's'} ({f.format})
                        </div>
                      </div>
                      <Button size="xs" variant="secondary" onClick={() => loadDiscoveredFile(f)}>
                        Load
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Source Input + Inline JSON Format */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label htmlFor="import-source-input" className="text-[13px] font-medium text-primary">
                  Paste package.json, docker-compose.yml, Procfile, or ServerHub JSON
                </label>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="ghost"
                    icon={<Braces className="w-3 h-3" />}
                    disabled={!rawSource.trim()}
                    onClick={() => handleFormatImportSource(false)}
                  >
                    Format JSON
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    icon={<Minimize2 className="w-3 h-3" />}
                    disabled={!rawSource.trim()}
                    onClick={() => handleFormatImportSource(true)}
                  >
                    Minify
                  </Button>
                </div>
              </div>
              <textarea
                id="import-source-input"
                rows={6}
                value={rawSource}
                onChange={(e) => setRawSource(e.target.value)}
                placeholder='{"name": "my-app", "scripts": {"dev": "vite --port 5173", "api": "node server.js --port 4000"}}'
                className="w-full rounded-xl bg-app border border-border-subtle p-3 font-mono text-[12px] text-primary placeholder:text-muted focus:outline-none focus:border-accent"
              />
            </div>

            {parsedSource.warnings.length > 0 && rawSource.trim() && (
              <div className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-[12px] text-warning">
                {parsedSource.warnings[0]}
              </div>
            )}

            {/* Parsed Multi-Server Preview */}
            {importDrafts.length > 0 && (
              <div className="space-y-3 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-primary">
                    <FileCode2 className="w-4 h-4 text-accent" />
                    <span>
                      Parsed Servers ({selectedImportCount} of {importDrafts.length} selected)
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-elevated border border-border-subtle font-mono text-[11px] font-normal text-secondary">
                      {parsedSource.format}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() =>
                        setImportDrafts((prev) =>
                          prev.map((r) => ({ ...r, selected: selectedImportCount < prev.length }))
                        )
                      }
                    >
                      {selectedImportCount < importDrafts.length ? 'Select All' : 'Deselect All'}
                    </Button>
                  </div>
                </div>

                {renderGroupSelector()}
                {renderIsolationControls()}
                {renderDraftRows(importDrafts, setImportDrafts, false)}
              </div>
            )}
          </div>
        )}

        {tab === 'batch' && (
          <div className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Plus className="w-3.5 h-3.5" />}
                  onClick={() =>
                    setBatchDrafts((prev) => [
                      ...prev,
                      createEmptyDraft(
                        prev.length,
                        settings.general.defaultProjectsPath || '.',
                        settings.processManagement.defaultAutoRestart
                      ),
                    ])
                  }
                >
                  Add Server Row
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  icon={<SlidersHorizontal className="w-3.5 h-3.5" />}
                  onClick={() => applyStackTemplate('fullstack')}
                >
                  Full-Stack Trio
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => applyStackTemplate('python')}
                >
                  Python Stack
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  icon={<Sparkles className="w-3.5 h-3.5" />}
                  onClick={() => applyStackTemplate('qdrant')}
                >
                  Full-Stack + Qdrant
                </Button>
              </div>
              <span className="text-[12px] text-secondary font-mono tabular-nums">
                {selectedBatchCount} ready to create
              </span>
            </div>

            {renderGroupSelector()}
            {renderIsolationControls()}
            {renderDraftRows(batchDrafts, setBatchDrafts, true)}
          </div>
        )}

        {tab === 'formatter' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Braces className="w-3.5 h-3.5" />}
                  onClick={() => formatFormatterEditor(2, false, false)}
                >
                  Format (2 Spaces)
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => formatFormatterEditor(4, false, false)}
                >
                  Format (4 Spaces)
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => formatFormatterEditor(2, true, false)}
                >
                  Sort Keys
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  icon={<Minimize2 className="w-3.5 h-3.5" />}
                  onClick={() => formatFormatterEditor(2, false, true)}
                >
                  Minify
                </Button>
              </div>

              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setJsonEditor(draftsToJson([], servers))}
                >
                  Load Current Servers
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Copy className="w-3.5 h-3.5" />}
                  onClick={() => {
                    navigator.clipboard?.writeText(jsonEditor);
                    pushToast('info', 'Formatted JSON copied');
                  }}
                >
                  Copy
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-elevated/40 px-3 py-2 text-[12px]">
              <div className="flex items-center gap-2">
                {jsonValidation.valid ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
                    <span className="text-primary font-medium">Valid JSON</span>
                    {jsonValidation.kind && (
                      <span className="text-secondary font-mono">{jsonValidation.kind}</span>
                    )}
                  </>
                ) : (
                  <>
                    <XCircle className="w-4 h-4 text-error shrink-0" />
                    <span className="text-error font-mono">{jsonValidation.error}</span>
                  </>
                )}
              </div>
              <span className="font-mono text-muted tabular-nums">
                {jsonEditor ? `${jsonEditor.split('\n').length} lines, ${jsonEditor.length} chars` : '0 chars'}
              </span>
            </div>

            <div>
              <label htmlFor="json-formatter-editor" className="block text-[13px] font-medium text-primary mb-1.5">
                JSON Editor
              </label>
              <textarea
                id="json-formatter-editor"
                rows={13}
                value={jsonEditor}
                onChange={(e) => setJsonEditor(e.target.value)}
                placeholder='{"servers": [{"name": "API", "runtime": "node", "command": "npm run dev", "port": 3000}]}'
                className="w-full rounded-xl bg-app border border-border-subtle p-3.5 font-mono text-[12px] leading-5 text-primary placeholder:text-muted focus:outline-none focus:border-accent"
              />
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
