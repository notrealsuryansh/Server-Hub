import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type {
  AppSettings,
  DatabasePartitionEngine,
  EnvVariable,
  HostMetricsSnapshot,
  ManagedServer,
  McpLogEntry,
  McpPermissions,
  McpToolSummary,
  RemoteServer,
  ServerGroup,
} from '../src/shared/types';
import {
  allocateServerPartitions,
  buildPartitionEnvVars,
  detectPartitionCollisions,
  normalizePartitionsConfig,
  pickNextFreePort,
} from '../src/shared/partitions';
import {
  createWorkspaceDirectory,
  listWorkspaceDirectory,
  readWorkspaceFile,
  resolveSafeWorkspacePath,
  WORKSPACE_ROOT,
  writeWorkspaceFile,
} from './fileService';
import { orderServersByDependencies, type ProcessManager } from './processManager';
import { batchSaveServers, discoverWorkspaceConfigs } from './importDiscovery';
import {
  fetchAgentHealth,
  fetchAgentSnapshot,
  probeRemoteTcp,
  validateAgentUrl,
  validateRemoteHost,
} from './remoteService';
import { detectInstalledRuntimes } from './runtimeDetector';
import type { LocalStore } from './store';
import { killOsProcess, listActivePorts, listOsProcesses } from './systemMetrics';
import type { TerminalService } from './terminalService';
import { runServerDoctor } from './doctorService';
import { commitGitChanges, discoverGitRepos, getRepoStatus } from './gitService';
import { executeApiRequest } from './apiClientService';

export interface McpDeps {
  store: LocalStore;
  processManager: ProcessManager;
  terminalService: TerminalService;
  getLatestMetrics: () => HostMetricsSnapshot;
  broadcastEvent: (event: string, data: unknown) => void;
}

interface InternalTool extends McpToolSummary {
  handler: (args: Record<string, unknown>, deps: McpDeps) => Promise<unknown>;
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function execShellBounded(
  command: string,
  cwdRel = '.',
  timeoutMs = 15000
): Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean; cwd: string }> {
  const cwd = resolveSafeWorkspacePath(cwdRel || '.');
  if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
    throw new Error(`Working directory does not exist inside workspace: ${cwdRel}`);
  }
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const shellBin = isWin ? process.env.ComSpec || 'cmd.exe' : '/bin/bash';
    const shellArgs = isWin ? ['/d', '/s', '/c', command] : ['-lc', command];
    const child = spawn(shellBin, shellArgs, {
      cwd,
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const cap = 32768;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, Math.min(30000, Math.max(1000, timeoutMs)));

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < cap) stdout += chunk.toString('utf8').slice(0, cap - stdout.length);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < cap) stderr += chunk.toString('utf8').slice(0, cap - stderr.length);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code, stdout, stderr, timedOut, cwd });
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ exitCode: 1, stdout, stderr: err.message, timedOut: false, cwd });
    });
  });
}

const TOOLS: InternalTool[] = [
  // Host & Diagnostics
  {
    name: 'get_host_metrics',
    category: 'Telemetry',
    permission: 'readTelemetry',
    description: 'Read live host CPU, RAM, disk, network throughput, load average, and runtime versions.',
    inputSchema: { type: 'object', properties: {} },
    handler: async (_args, deps) => deps.getLatestMetrics(),
  },
  {
    name: 'get_metrics_history',
    category: 'Telemetry',
    permission: 'readTelemetry',
    description: 'Fetch historical host resource telemetry samples over a time window.',
    inputSchema: {
      type: 'object',
      properties: {
        minutes: { type: 'number', description: 'Lookback window in minutes (1-1440)', default: 30 },
      },
    },
    handler: async (args, deps) => {
      const minutes = Math.min(1440, Math.max(1, Number(args.minutes) || 30));
      return { minutes, points: deps.store.getMetricsHistory(minutes) };
    },
  },
  {
    name: 'list_processes',
    category: 'Processes',
    permission: 'readTelemetry',
    description: 'List active OS processes with PID, PPID, CPU%, RAM MB, and command.',
    inputSchema: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Optional filter substring for process name or command' },
        limit: { type: 'number', description: 'Max processes to return (default 40)', default: 40 },
      },
    },
    handler: async (args, deps) => {
      const procs = await listOsProcesses(deps.processManager.getManagedPidMap());
      const q = typeof args.search === 'string' ? args.search.trim().toLowerCase() : '';
      const filtered = q
        ? procs.filter((p) => p.name.toLowerCase().includes(q) || p.command.toLowerCase().includes(q) || String(p.pid) === q)
        : procs;
      const limit = Math.min(200, Math.max(1, Number(args.limit) || 40));
      return { total: filtered.length, processes: filtered.slice(0, limit) };
    },
  },
  {
    name: 'kill_process',
    category: 'Processes',
    permission: 'manageServers',
    description: 'Safely terminate a non-protected OS process by PID using SIGTERM or SIGKILL.',
    inputSchema: {
      type: 'object',
      required: ['pid'],
      properties: {
        pid: { type: 'number', description: 'Process ID to signal' },
        signal: { type: 'string', enum: ['SIGTERM', 'SIGKILL'], default: 'SIGTERM' },
      },
    },
    handler: async (args) => {
      const pid = Number(args.pid);
      const signal = args.signal === 'SIGKILL' ? 'SIGKILL' : 'SIGTERM';
      const res = killOsProcess(pid, signal);
      if (!res.ok) throw new Error(res.error || 'Failed to signal process');
      return { ok: true, pid, signal };
    },
  },
  {
    name: 'list_ports',
    category: 'Ports',
    permission: 'readTelemetry',
    description: 'List active listening TCP/UDP sockets, owning processes, and detected server port conflicts.',
    inputSchema: { type: 'object', properties: {} },
    handler: async (_args, deps) => {
      const servers = deps.processManager.listServers().map((s) => ({ id: s.id, port: s.port, pid: s.pid }));
      const ports = await listActivePorts(servers);
      return { ports };
    },
  },

  // Servers & Lifecycle
  {
    name: 'list_servers',
    category: 'Servers',
    permission: 'readTelemetry',
    description: 'List all configured ServerHub servers with live running status, PID, CPU, RAM, and uptime.',
    inputSchema: { type: 'object', properties: {} },
    handler: async (_args, deps) => ({ servers: deps.processManager.listServers() }),
  },
  {
    name: 'create_or_update_server',
    category: 'Servers',
    permission: 'manageServers',
    description: 'Register a new managed server or update an existing server configuration.',
    inputSchema: {
      type: 'object',
      required: ['name', 'command'],
      properties: {
        id: { type: 'string', description: 'Optional existing server ID to update' },
        name: { type: 'string', description: 'Display name of the server' },
        runtime: {
          type: 'string',
          enum: [
            'node', 'python', 'bun', 'deno', 'go', 'rust', 'java', 'php', 'dotnet', 'ruby',
            'ollama', 'redis', 'postgres', 'mysql', 'mongodb', 'sqlite', 'qdrant',
            'nginx', 'powershell', 'bash', 'docker', 'custom',
          ],
          default: 'custom',
        },
        command: { type: 'string', description: 'Launch command (executed directly without shell)' },
        cwd: { type: 'string', description: 'Working directory relative to workspace', default: '.' },
        port: { type: 'number', description: 'Optional TCP port number' },
        autoPort: { type: 'boolean', description: 'Auto-assign next free port if omitted or conflicting' },
        groupId: { type: 'string', description: 'Optional group ID' },
        autoRestart: { type: 'boolean', default: true },
        ramLimitMb: { type: 'number', default: 1024 },
        autoPartition: { type: 'boolean', description: 'Auto-allocate isolated Redis/Database/Qdrant partitions' },
        partitions: { type: 'object', description: 'Optional explicit ServerPartitionsConfig object' },
      },
    },
    handler: async (args, deps) => {
      const name = String(args.name || '').trim();
      const command = String(args.command || '').trim();
      if (!name || !command) throw new Error('name and command are required');
      const cwd = String(args.cwd || '.').trim() || '.';
      const resolved = resolveSafeWorkspacePath(cwd);
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
        throw new Error(`Working directory does not exist in workspace: ${cwd}`);
      }
      const allExisting = deps.store.listServerConfigs();
      const existing = typeof args.id === 'string'
        ? allExisting.find((s) => s.id === args.id)
        : undefined;
      const usedPorts = new Set<number>([3000]);
      for (const s of allExisting) {
        if (s.port && s.id !== existing?.id) usedPorts.add(s.port);
      }
      let port = args.port !== undefined && args.port !== null && String(args.port) !== '' ? Number(args.port) : (existing?.port ?? null);
      if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535)) {
        throw new Error('port must be an integer between 1 and 65535');
      }
      if (args.autoPort && (port === null || usedPorts.has(port))) {
        port = pickNextFreePort(usedPorts, port || 4100);
      }
      const now = new Date().toISOString();
      const id = existing?.id || (typeof args.id === 'string' && args.id ? args.id : crypto.randomUUID());
      let partitions = args.partitions !== undefined
        ? normalizePartitionsConfig(args.partitions)
        : normalizePartitionsConfig(existing?.partitions || {});
      if (args.autoPartition) {
        partitions = allocateServerPartitions(
          name,
          allExisting.map((s) => ({ id: s.id, name: s.name, port: s.port, partitions: s.partitions })),
          {
            serverId: id,
            redis: partitions.redis?.enabled ?? true,
            database: partitions.database?.enabled ?? true,
            databaseEngine: partitions.database?.engine || 'sqlite',
            qdrant: partitions.qdrant?.enabled ?? true,
            existing: partitions,
          }
        );
      }
      const nextGroupId = args.groupId !== undefined ? (args.groupId ? String(args.groupId) : null) : (existing?.groupId ?? null);
      deps.store.upsertServerConfig({
        id,
        name,
        runtime: (args.runtime as ManagedServer['runtime']) || existing?.runtime || 'custom',
        command,
        cwd,
        port,
        groupId: nextGroupId,
        autoRestart: args.autoRestart !== undefined ? Boolean(args.autoRestart) : (existing?.autoRestart ?? true),
        ramLimitMb: args.ramLimitMb !== undefined ? Number(args.ramLimitMb) || 1024 : (existing?.ramLimitMb ?? 1024),
        partitions,
        createdAt: existing?.createdAt || now,
        updatedAt: now,
      });
      deps.store.syncGroupForServer(id, nextGroupId);
      deps.store.addActivity({
        id: crypto.randomUUID(),
        type: 'config',
        title: `MCP configured ${name}`,
        detail: `${command} (${cwd})`,
        timestamp: now,
      });
      const servers = deps.processManager.listServers();
      deps.broadcastEvent('servers', servers);
      deps.broadcastEvent('groups', deps.store.listGroups());
      return { server: servers.find((s) => s.id === id) };
    },
  },
  {
    name: 'discover_workspace_configs',
    category: 'Servers',
    permission: 'readTelemetry',
    description: 'Scan workspace directories for package.json, Procfile, docker-compose.yml, pyproject.toml, and go.mod to discover runnable servers.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative workspace subdirectory to scan', default: '.' },
      },
    },
    handler: async (args) => {
      const target = typeof args.path === 'string' ? args.path : '.';
      return discoverWorkspaceConfigs(target);
    },
  },
  {
    name: 'batch_configure_servers',
    category: 'Servers',
    permission: 'manageServers',
    description: 'Configure multiple managed servers at once with optional auto-ports, isolated Redis/DB/Qdrant partitions, and group assignment.',
    inputSchema: {
      type: 'object',
      required: ['servers'],
      properties: {
        servers: {
          type: 'array',
          items: { type: 'object' },
          description: 'Array of server configs { name, command, runtime?, cwd?, port?, autoRestart?, ramLimitMb?, partitions? }',
        },
        groupName: { type: 'string', description: 'Optional group name to create/assign all servers into' },
        groupId: { type: 'string', description: 'Optional existing group ID' },
        autoAssignPorts: { type: 'boolean', default: true },
        isolatePartitions: { type: 'boolean', default: false },
        partitionServices: {
          type: 'object',
          properties: {
            redis: { type: 'boolean' },
            database: { type: 'boolean' },
            databaseEngine: { type: 'string', enum: ['sqlite', 'postgres', 'mysql', 'mongodb'] },
            qdrant: { type: 'boolean' },
          },
        },
      },
    },
    handler: async (args, deps) => {
      const servers = Array.isArray(args.servers) ? (args.servers as Array<Partial<ManagedServer>>) : [];
      const ps = args.partitionServices && typeof args.partitionServices === 'object'
        ? (args.partitionServices as { redis?: boolean; database?: boolean; databaseEngine?: DatabasePartitionEngine; qdrant?: boolean })
        : undefined;
      return batchSaveServers(
        {
          servers,
          groupId: typeof args.groupId === 'string' ? args.groupId : null,
          groupName: typeof args.groupName === 'string' ? args.groupName : undefined,
          autoAssignPorts: args.autoAssignPorts !== undefined ? Boolean(args.autoAssignPorts) : false,
          isolatePartitions: Boolean(args.isolatePartitions),
          partitionServices: ps,
        },
        {
          store: deps.store,
          processManager: deps.processManager,
          broadcastEvent: deps.broadcastEvent,
        }
      );
    },
  },
  {
    name: 'control_server',
    category: 'Servers',
    permission: 'manageServers',
    description: 'Start, stop, force-stop (SIGKILL), restart, or check TCP health of a configured ServerHub server.',
    inputSchema: {
      type: 'object',
      required: ['serverId', 'action'],
      properties: {
        serverId: { type: 'string', description: 'Managed server ID' },
        action: { type: 'string', enum: ['start', 'stop', 'force-stop', 'restart', 'health'] },
      },
    },
    handler: async (args, deps) => {
      const serverId = String(args.serverId || '');
      const action = String(args.action || '');
      if (action === 'start') {
        const res = deps.processManager.startServer(serverId);
        if (!res.ok) throw new Error(res.error || 'Failed to start server');
      } else if (action === 'stop') {
        const res = await deps.processManager.stopServer(serverId);
        if (!res.ok) throw new Error(res.error || 'Failed to stop server');
      } else if (action === 'force-stop') {
        const res = deps.processManager.forceStopServer(serverId);
        if (!res.ok) throw new Error(res.error || 'Failed to force-stop server');
      } else if (action === 'restart') {
        const res = await deps.processManager.restartServer(serverId);
        if (!res.ok) throw new Error(res.error || 'Failed to restart server');
      } else if (action === 'health') {
        return deps.processManager.checkServerHealth(serverId);
      } else {
        throw new Error('action must be start, stop, force-stop, restart, or health');
      }
      return { ok: true, server: deps.processManager.listServers().find((s) => s.id === serverId) };
    },
  },
  {
    name: 'detect_runtimes',
    category: 'Telemetry',
    permission: 'readTelemetry',
    description: 'Detect installed server runtimes (Node.js, Python, Bun, Deno, Go, Rust, Java, PHP, .NET, Ruby, Ollama, Redis, Postgres, MySQL, Nginx, PowerShell, Bash, Docker) and versions on the host.',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => ({ runtimes: await detectInstalledRuntimes(true) }),
  },
  {
    name: 'delete_server',
    category: 'Servers',
    permission: 'manageServers',
    description: 'Stop (if running) and delete a managed server configuration.',
    inputSchema: {
      type: 'object',
      required: ['serverId'],
      properties: { serverId: { type: 'string' } },
    },
    handler: async (args, deps) => {
      const serverId = String(args.serverId || '');
      await deps.processManager.deleteServer(serverId);
      deps.broadcastEvent('servers', deps.processManager.listServers());
      return { ok: true, serverId };
    },
  },

  // Groups
  {
    name: 'list_groups',
    category: 'Groups',
    permission: 'readTelemetry',
    description: 'List all project service groups and their assigned servers.',
    inputSchema: { type: 'object', properties: {} },
    handler: async (_args, deps) => ({ groups: deps.store.listGroups() }),
  },
  {
    name: 'create_group',
    category: 'Groups',
    permission: 'manageServers',
    description: 'Create or update a project service group and sync server memberships.',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        description: { type: 'string', default: '' },
        rootPath: { type: 'string', default: '.' },
        serverIds: { type: 'array', items: { type: 'string' }, default: [] },
        dependencies: { type: 'array', items: { type: 'object' }, default: [] },
      },
    },
    handler: async (args, deps) => {
      const name = String(args.name || '').trim();
      if (!name) throw new Error('Group name is required');
      const id = typeof args.id === 'string' && args.id ? args.id : crypto.randomUUID();
      const existing = deps.store.listGroups().find((g) => g.id === id);
      const serverIds = Array.isArray(args.serverIds) ? Array.from(new Set(args.serverIds.map(String))) : (existing?.serverIds ?? []);
      const group: ServerGroup = {
        id,
        name,
        description: args.description !== undefined ? String(args.description).trim() : (existing?.description ?? ''),
        rootPath: args.rootPath !== undefined ? String(args.rootPath).trim() || '.' : (existing?.rootPath ?? '.'),
        serverIds,
        dependencies: Array.isArray(args.dependencies)
          ? (args.dependencies as ServerGroup['dependencies'])
          : (existing?.dependencies ?? []),
        createdAt: existing?.createdAt || new Date().toISOString(),
      };
      deps.store.upsertGroup(group);
      deps.store.syncServerGroupMemberships(group.id, serverIds);
      deps.broadcastEvent('groups', deps.store.listGroups());
      deps.broadcastEvent('servers', deps.processManager.listServers());
      return { group };
    },
  },
  {
    name: 'control_group',
    category: 'Groups',
    permission: 'manageServers',
    description: 'Start, stop, or restart all servers belonging to a project group.',
    inputSchema: {
      type: 'object',
      required: ['groupId', 'action'],
      properties: {
        groupId: { type: 'string' },
        action: { type: 'string', enum: ['start', 'stop', 'restart'] },
      },
    },
    handler: async (args, deps) => {
      const action = String(args.action || '');
      if (action !== 'start' && action !== 'stop' && action !== 'restart') {
        throw new Error('action must be start, stop, or restart');
      }
      const group = deps.store.listGroups().find((g) => g.id === String(args.groupId || ''));
      if (!group) throw new Error('Group not found');
      const rawMembers = deps.processManager
        .listServers()
        .filter((s) => s.groupId === group.id || group.serverIds.includes(s.id));
      const settings = deps.store.getSettings();
      const members = settings.processManagement.respectDependencies
        ? orderServersByDependencies(rawMembers, group.dependencies, action === 'stop')
        : rawMembers;
      const results: Array<{ serverId: string; name: string; ok: boolean; error?: string }> = [];
      for (const m of members) {
        if (action === 'start') {
          const r = deps.processManager.startServer(m.id);
          results.push({ serverId: m.id, name: m.name, ok: r.ok, error: r.error });
        } else if (action === 'stop') {
          const r = await deps.processManager.stopServer(m.id);
          results.push({ serverId: m.id, name: m.name, ok: r.ok, error: r.error });
        } else {
          const r = await deps.processManager.restartServer(m.id);
          results.push({ serverId: m.id, name: m.name, ok: r.ok, error: r.error });
        }
      }
      deps.broadcastEvent('servers', deps.processManager.listServers());
      return {
        ok: results.every((r) => r.ok),
        groupId: group.id,
        affectedServers: members.map((m) => m.id),
        results,
      };
    },
  },
  {
    name: 'delete_group',
    category: 'Groups',
    permission: 'manageServers',
    description: 'Delete a project service group.',
    inputSchema: {
      type: 'object',
      required: ['groupId'],
      properties: { groupId: { type: 'string' } },
    },
    handler: async (args, deps) => {
      deps.store.deleteGroup(String(args.groupId || ''));
      deps.broadcastEvent('groups', deps.store.listGroups());
      deps.broadcastEvent('servers', deps.processManager.listServers());
      return { ok: true };
    },
  },

  // Logs & Alerts
  {
    name: 'query_logs',
    category: 'Logs & Alerts',
    permission: 'readTelemetry',
    description: 'Query recent server and system logs with optional server, severity level, and text filtering (secrets redacted).',
    inputSchema: {
      type: 'object',
      properties: {
        serverId: { type: 'string', default: 'all' },
        level: { type: 'string', enum: ['ALL', 'INFO', 'WARN', 'ERROR', 'DEBUG'], default: 'ALL' },
        search: { type: 'string' },
        limit: { type: 'number', default: 100 },
      },
    },
    handler: async (args, deps) => {
      const serverId = typeof args.serverId === 'string' ? args.serverId : 'all';
      const limit = Math.min(500, Math.max(1, Number(args.limit) || 100));
      let logs = deps.processManager.getLogs({ serverId, limit: 500 });
      if (typeof args.level === 'string' && args.level !== 'ALL') {
        logs = logs.filter((l) => l.level === args.level);
      }
      if (typeof args.search === 'string' && args.search.trim()) {
        const q = args.search.trim().toLowerCase();
        logs = logs.filter((l) => l.message.toLowerCase().includes(q) || l.serverName.toLowerCase().includes(q));
      }
      return { count: logs.slice(-limit).length, logs: logs.slice(-limit) };
    },
  },
  {
    name: 'clear_logs',
    category: 'Logs & Alerts',
    permission: 'manageServers',
    description: 'Clear captured logs for all servers or a specific serverId.',
    inputSchema: {
      type: 'object',
      properties: { serverId: { type: 'string', default: 'all' } },
    },
    handler: async (args, deps) => {
      deps.processManager.clearLogs(typeof args.serverId === 'string' ? args.serverId : 'all');
      return { ok: true };
    },
  },
  {
    name: 'list_alerts',
    category: 'Logs & Alerts',
    permission: 'readTelemetry',
    description: 'List system/server alerts and recent operational activity events.',
    inputSchema: { type: 'object', properties: {} },
    handler: async (_args, deps) => ({
      alerts: deps.store.listAlerts(),
      activities: deps.store.listActivities(30),
    }),
  },
  {
    name: 'acknowledge_alerts',
    category: 'Logs & Alerts',
    permission: 'manageServers',
    description: 'Acknowledge a single alert by alertId or acknowledge all unacknowledged alerts.',
    inputSchema: {
      type: 'object',
      properties: {
        alertId: { type: 'string' },
        all: { type: 'boolean', default: false },
      },
    },
    handler: async (args, deps) => {
      if (args.all) deps.store.acknowledgeAllAlerts();
      else if (typeof args.alertId === 'string' && args.alertId) deps.store.acknowledgeAlert(args.alertId);
      else throw new Error('Provide alertId or set all: true');
      return { alerts: deps.store.listAlerts() };
    },
  },

  // Workspace Files
  {
    name: 'list_files',
    category: 'Files',
    permission: 'manageFiles',
    description: 'List files and subdirectories inside the ServerHub workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path inside workspace', default: '.' },
      },
    },
    handler: async (args) => listWorkspaceDirectory(typeof args.path === 'string' ? args.path : '.'),
  },
  {
    name: 'read_file',
    category: 'Files',
    permission: 'manageFiles',
    description: 'Read the contents of a text file inside the workspace.',
    inputSchema: {
      type: 'object',
      required: ['path'],
      properties: { path: { type: 'string', description: 'Relative file path inside workspace' } },
    },
    handler: async (args) => readWorkspaceFile(String(args.path || '')),
  },
  {
    name: 'write_file',
    category: 'Files',
    permission: 'manageFiles',
    description: 'Create or overwrite a text file inside the workspace.',
    inputSchema: {
      type: 'object',
      required: ['path', 'content'],
      properties: {
        path: { type: 'string', description: 'Relative file path inside workspace' },
        content: { type: 'string', description: 'File contents to write' },
      },
    },
    handler: async (args) => {
      if (typeof args.content !== 'string') throw new Error('content must be a string');
      writeWorkspaceFile(String(args.path || ''), args.content);
      return { ok: true, path: args.path };
    },
  },
  {
    name: 'create_directory',
    category: 'Files',
    permission: 'manageFiles',
    description: 'Create a directory inside the workspace.',
    inputSchema: {
      type: 'object',
      required: ['path'],
      properties: { path: { type: 'string' } },
    },
    handler: async (args) => {
      createWorkspaceDirectory(String(args.path || ''));
      return { ok: true, path: args.path };
    },
  },

  // Terminal & Shell
  {
    name: 'run_shell_command',
    category: 'Shell',
    permission: 'runShell',
    description: 'Execute a bash command inside the ServerHub workspace and capture stdout, stderr, and exitCode.',
    inputSchema: {
      type: 'object',
      required: ['command'],
      properties: {
        command: { type: 'string', description: 'Shell command to execute' },
        cwd: { type: 'string', description: 'Working directory relative to workspace', default: '.' },
        timeoutMs: { type: 'number', description: 'Timeout in milliseconds (max 30000)', default: 15000 },
      },
    },
    handler: async (args) => {
      const command = String(args.command || '').trim();
      if (!command) throw new Error('command is required');
      const cwd = typeof args.cwd === 'string' ? args.cwd : '.';
      const timeoutMs = Number(args.timeoutMs) || 15000;
      return execShellBounded(command, cwd, timeoutMs);
    },
  },
  {
    name: 'list_terminal_sessions',
    category: 'Shell',
    permission: 'runShell',
    description: 'List active interactive terminal sessions in ServerHub.',
    inputSchema: { type: 'object', properties: {} },
    handler: async (_args, deps) => ({
      cwd: WORKSPACE_ROOT,
      sessions: deps.terminalService.listSessions(),
    }),
  },

  // Remotes & Environments
  {
    name: 'list_remotes',
    category: 'Remotes & Env',
    permission: 'readTelemetry',
    description: 'List saved remote SSH server profiles and last probed latency.',
    inputSchema: { type: 'object', properties: {} },
    handler: async (_args, deps) => ({ remotes: deps.store.listRemotes() }),
  },
  {
    name: 'add_and_probe_remote',
    category: 'Remotes & Env',
    permission: 'manageRemotesAndEnv',
    description:
      'Save a remote server profile (mode: "agent" for live CPU/RAM/disk/process/port telemetry or "ssh" for TCP ping) and immediately probe it.',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string' },
        mode: { type: 'string', enum: ['ssh', 'agent'], default: 'ssh' },
        agentUrl: { type: 'string', description: 'Required when mode="agent", e.g. http://192.168.1.50:9109' },
        agentToken: { type: 'string', description: 'Required Bearer token when mode="agent"' },
        host: { type: 'string', description: 'Required when mode="ssh"' },
        port: { type: 'number', default: 22 },
        username: { type: 'string', default: 'ubuntu' },
        keyPath: { type: 'string', default: '~/.ssh/id_ed25519' },
        osLabel: { type: 'string', default: 'Linux' },
        notes: { type: 'string', default: '' },
      },
    },
    handler: async (args, deps) => {
      const name = String(args.name || '').trim();
      if (!name) throw new Error('name is required');
      const mode = args.mode === 'agent' ? 'agent' : 'ssh';
      const settings = deps.store.getSettings();

      if (mode === 'agent') {
        const rawUrl = String(args.agentUrl || '').trim();
        const urlCheck = validateAgentUrl(rawUrl);
        if (!urlCheck.ok || !urlCheck.url || !urlCheck.normalized) {
          throw new Error(urlCheck.error || 'Valid agentUrl is required');
        }
        const token = String(args.agentToken || '').trim();
        if (!token) throw new Error('agentToken is required when mode="agent"');
        const parsed = urlCheck.url;
        const derivedHost = parsed.hostname.replace(/^\[|\]$/g, '');
        const derivedPort = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80;
        const health = await fetchAgentHealth(urlCheck.normalized, settings.remoteAccess.timeoutMs);
        let status: RemoteServer['status'] = health.status;
        let latencyMs = health.latencyMs;
        let osLabel = String(args.osLabel || health.os || 'Linux').trim();
        let agentVersion = health.version ?? null;
        let agentRssBytes = health.rssBytes ?? null;
        let agentRuntime = health.runtime ?? null;
        let probeError = health.error;

        if (health.status === 'online') {
          const snap = await fetchAgentSnapshot(urlCheck.normalized, token, settings.remoteAccess.timeoutMs);
          if (snap.ok && snap.snapshot) {
            osLabel = snap.snapshot.os || osLabel;
            agentVersion = snap.snapshot.agent?.version || agentVersion;
            agentRssBytes = snap.snapshot.agent?.rssBytes ?? agentRssBytes;
            agentRuntime = snap.snapshot.agent?.runtime || agentRuntime;
            latencyMs = snap.latencyMs ?? latencyMs;
            probeError = undefined;
          } else {
            probeError = snap.error;
            if (snap.statusCode === 401 || snap.statusCode === 403) status = 'offline';
          }
        }

        const remote: RemoteServer = {
          id: crypto.randomUUID(),
          name,
          host: derivedHost,
          port: derivedPort,
          username: 'agent',
          keyPath: '',
          osLabel,
          status,
          latencyMs,
          lastCheckedAt: new Date().toISOString(),
          tags: [],
          notes: String(args.notes || ''),
          mode: 'agent',
          agentUrl: urlCheck.normalized,
          agentToken: token,
          agentVersion,
          agentRssBytes,
          agentRuntime,
        };
        deps.store.upsertRemote(remote);
        const safeRemote = deps.store.listRemotes().find((r) => r.id === remote.id);
        return { remote: safeRemote, probeError };
      }

      const host = String(args.host || '').trim();
      const port = Number(args.port) || 22;
      const valid = validateRemoteHost(host, port);
      if (!valid.ok) throw new Error(valid.error);
      const probe = await probeRemoteTcp(host, port, settings.remoteAccess.timeoutMs);
      const remote: RemoteServer = {
        id: crypto.randomUUID(),
        name,
        host,
        port,
        username: String(args.username || settings.remoteAccess.defaultUser).trim(),
        keyPath: String(args.keyPath || settings.remoteAccess.defaultKeyPath).trim(),
        osLabel: String(args.osLabel || 'Linux').trim(),
        status: probe.status,
        latencyMs: probe.latencyMs,
        lastCheckedAt: new Date().toISOString(),
        tags: [],
        notes: String(args.notes || ''),
        mode: 'ssh',
        agentUrl: '',
      };
      deps.store.upsertRemote(remote);
      return { remote, probeError: probe.error };
    },
  },
  {
    name: 'probe_remote',
    category: 'Remotes & Env',
    permission: 'manageRemotesAndEnv',
    description: 'Probe connectivity and latency for an existing remote server ID (supports both SSH TCP ping and Agent snapshot check).',
    inputSchema: {
      type: 'object',
      required: ['remoteId'],
      properties: { remoteId: { type: 'string' } },
    },
    handler: async (args, deps) => {
      const remote = deps.store.listRemotes().find((r) => r.id === String(args.remoteId || ''));
      if (!remote) throw new Error('Remote server not found');
      const timeoutMs = deps.store.getSettings().remoteAccess.timeoutMs;
      if (remote.mode === 'agent' && remote.agentUrl) {
        const token = deps.store.getRemoteAgentToken(remote.id);
        const snap = await fetchAgentSnapshot(remote.agentUrl, token, timeoutMs);
        const updated: RemoteServer = {
          ...remote,
          status: snap.ok ? 'online' : 'offline',
          latencyMs: snap.latencyMs,
          lastCheckedAt: new Date().toISOString(),
          osLabel: snap.snapshot?.os || remote.osLabel,
          agentVersion: snap.snapshot?.agent?.version || remote.agentVersion,
          agentRssBytes: snap.snapshot?.agent?.rssBytes ?? remote.agentRssBytes,
          agentRuntime: snap.snapshot?.agent?.runtime || remote.agentRuntime,
        };
        deps.store.upsertRemote(updated);
        const safeRemote = deps.store.listRemotes().find((r) => r.id === remote.id) || updated;
        return { remote: safeRemote, probeError: snap.error, agentRssBytes: safeRemote.agentRssBytes };
      }

      const probe = await probeRemoteTcp(remote.host, remote.port, timeoutMs);
      const updated: RemoteServer = {
        ...remote,
        status: probe.status,
        latencyMs: probe.latencyMs,
        lastCheckedAt: new Date().toISOString(),
      };
      deps.store.upsertRemote(updated);
      return { remote: updated, probeError: probe.error };
    },
  },
  {
    name: 'get_remote_snapshot',
    category: 'Remotes & Env',
    permission: 'readTelemetry',
    description:
      'Fetch live CPU, RAM, swap, disk, network, processes, listening ports, and agent RAM footprint from a connected Lightweight Agent remote server.',
    inputSchema: {
      type: 'object',
      required: ['remoteId'],
      properties: {
        remoteId: { type: 'string', description: 'Remote server ID from list_remotes' },
      },
    },
    handler: async (args, deps) => {
      const remote = deps.store.listRemotes().find((r) => r.id === String(args.remoteId || ''));
      if (!remote) throw new Error('Remote server not found');
      if (remote.mode !== 'agent' || !remote.agentUrl) {
        throw new Error('Remote server is SSH-only. Add or connect a Lightweight Agent node to fetch live snapshots.');
      }
      const token = deps.store.getRemoteAgentToken(remote.id);
      const timeoutMs = Math.max(deps.store.getSettings().remoteAccess.timeoutMs, 4500);
      const result = await fetchAgentSnapshot(remote.agentUrl, token, timeoutMs);
      if (!result.ok || !result.snapshot) {
        deps.store.upsertRemote({
          ...remote,
          status: 'offline',
          latencyMs: result.latencyMs,
          lastCheckedAt: new Date().toISOString(),
        });
        throw new Error(result.error || 'Unable to fetch telemetry from remote agent.');
      }
      deps.store.upsertRemote({
        ...remote,
        status: 'online',
        latencyMs: result.latencyMs,
        lastCheckedAt: new Date().toISOString(),
        osLabel: result.snapshot.os || remote.osLabel,
        agentVersion: result.snapshot.agent?.version || remote.agentVersion,
        agentRssBytes: result.snapshot.agent?.rssBytes ?? remote.agentRssBytes,
        agentRuntime: result.snapshot.agent?.runtime || remote.agentRuntime,
      });
      return {
        remote: deps.store.listRemotes().find((r) => r.id === remote.id),
        snapshot: result.snapshot,
      };
    },
  },
  {
    name: 'list_env_vars',
    category: 'Remotes & Env',
    permission: 'readTelemetry',
    description: 'List environment variables (secret values are always masked in MCP output).',
    inputSchema: {
      type: 'object',
      properties: { scope: { type: 'string', description: 'Optional scope: global or serverId' } },
    },
    handler: async (args, deps) => {
      const scope = typeof args.scope === 'string' ? args.scope : undefined;
      const vars = deps.store.listEnvVars(scope).map((v) => ({
        ...v,
        value: v.isSecret ? '••••••••' : v.value,
      }));
      return { variables: vars };
    },
  },
  {
    name: 'set_env_var',
    category: 'Remotes & Env',
    permission: 'manageRemotesAndEnv',
    description: 'Create or update an environment variable for global scope or a specific server.',
    inputSchema: {
      type: 'object',
      required: ['key', 'value'],
      properties: {
        scope: { type: 'string', default: 'global' },
        key: { type: 'string' },
        value: { type: 'string' },
        isSecret: { type: 'boolean', default: false },
      },
    },
    handler: async (args, deps) => {
      const key = String(args.key || '').trim();
      if (!key || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
        throw new Error('Valid key required (letters, numbers, underscores)');
      }
      const item: EnvVariable = {
        id: crypto.randomUUID(),
        scope: String(args.scope || 'global'),
        key,
        value: String(args.value ?? ''),
        isSecret: Boolean(args.isSecret),
        updatedAt: new Date().toISOString(),
      };
      deps.store.upsertEnvVar(item);
      return { ok: true, id: item.id, scope: item.scope, key: item.key, isSecret: item.isSecret };
    },
  },

  // Settings
  {
    name: 'get_settings',
    category: 'Settings',
    permission: 'readTelemetry',
    description: 'Read current ServerHub workspace settings and SQLite database storage statistics.',
    inputSchema: { type: 'object', properties: {} },
    handler: async (_args, deps) => ({
      settings: deps.store.getSettings(),
      storage: deps.store.getStorageStats(),
    }),
  },
  {
    name: 'update_settings',
    category: 'Settings',
    permission: 'manageSettings',
    description: 'Update sections of ServerHub settings (appearance, general, processManagement, logs, metrics, notifications).',
    inputSchema: {
      type: 'object',
      properties: {
        appearance: { type: 'object' },
        general: { type: 'object' },
        processManagement: { type: 'object' },
        logs: { type: 'object' },
        metrics: { type: 'object' },
        notifications: { type: 'object' },
      },
    },
    handler: async (args, deps) => {
      const cur = deps.store.getSettings();
      const next: AppSettings = {
        ...cur,
        general: { ...cur.general, ...((args.general as Partial<AppSettings['general']>) || {}) },
        appearance: { ...cur.appearance, ...((args.appearance as Partial<AppSettings['appearance']>) || {}) },
        processManagement: {
          ...cur.processManagement,
          ...((args.processManagement as Partial<AppSettings['processManagement']>) || {}),
        },
        logs: { ...cur.logs, ...((args.logs as Partial<AppSettings['logs']>) || {}) },
        metrics: { ...cur.metrics, ...((args.metrics as Partial<AppSettings['metrics']>) || {}) },
        notifications: {
          ...cur.notifications,
          ...((args.notifications as Partial<AppSettings['notifications']>) || {}),
          telegram: {
            ...cur.notifications.telegram,
            ...(((args.notifications as Partial<AppSettings['notifications']>)?.telegram) || {}),
          },
        },
      };
      const saved = deps.store.saveSettings(next);
      deps.broadcastEvent('settings', saved);
      return { settings: saved };
    },
  },

  // Doctor, Incidents, Git & API Client
  {
    name: 'run_server_doctor',
    category: 'Diagnostics',
    permission: 'readTelemetry',
    description: 'Run ServerHub Doctor checks across runtimes, dependencies, ports, environment variables, and recent crashes.',
    inputSchema: { type: 'object', properties: {} },
    handler: async (_args, deps) =>
      runServerDoctor({
        store: deps.store,
        processManager: deps.processManager,
        broadcastEvent: deps.broadcastEvent,
      }),
  },
  {
    name: 'list_incidents',
    category: 'Diagnostics',
    permission: 'readTelemetry',
    description: 'Fetch chronological crash and launch-failure incidents with Git commit metadata and log excerpts.',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'number', default: 30 } },
    },
    handler: async (args, deps) => ({
      incidents: deps.store.listIncidents(Math.min(100, Math.max(1, Number(args.limit) || 30))),
    }),
  },
  {
    name: 'git_status',
    category: 'Git',
    permission: 'readTelemetry',
    description: 'Discover Git repositories in the workspace or inspect working tree status for a repository path.',
    inputSchema: {
      type: 'object',
      properties: { repoPath: { type: 'string', description: 'Optional relative repository path' } },
    },
    handler: async (args, deps) => {
      if (typeof args.repoPath === 'string' && args.repoPath.trim()) {
        const repoPath = args.repoPath.trim();
        try {
          const status = await getRepoStatus(repoPath);
          return { isRepo: true, ...status, repoPath: status.repoPath || repoPath };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (/not a git repository/i.test(msg)) {
            return { isRepo: false, repoPath, branch: null, changes: [], message: 'Directory is not a Git repository.' };
          }
          throw err;
        }
      }
      return { repos: await discoverGitRepos(deps.processManager.listServers()) };
    },
  },
  {
    name: 'git_commit',
    category: 'Git',
    permission: 'manageFiles',
    description: 'Commit staged changes inside a workspace Git repository.',
    inputSchema: {
      type: 'object',
      required: ['message'],
      properties: {
        repoPath: { type: 'string', default: '.' },
        message: { type: 'string' },
      },
    },
    handler: async (args, deps) => {
      const settings = deps.store.getSettings().git;
      return commitGitChanges(typeof args.repoPath === 'string' ? args.repoPath : '.', {
        message: String(args.message || ''),
        authorName: settings.defaultAuthorName,
        authorEmail: settings.defaultAuthorEmail,
      });
    },
  },
  {
    name: 'send_api_request',
    category: 'API Client',
    permission: 'manageRemotesAndEnv',
    description: 'Execute an HTTP request from ServerHub with Environment variable interpolation.',
    inputSchema: {
      type: 'object',
      required: ['url'],
      properties: {
        method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'], default: 'GET' },
        url: { type: 'string' },
        bodyText: { type: 'string', default: '' },
        headers: { type: 'object', description: 'Optional key-value HTTP headers' },
        params: { type: 'object', description: 'Optional key-value query parameters' },
        envScope: { type: 'string', default: 'global' },
      },
    },
    handler: async (args, deps) => {
      const toKvRows = (raw: unknown) =>
        raw && typeof raw === 'object' && !Array.isArray(raw)
          ? Object.entries(raw as Record<string, unknown>).map(([key, value], idx) => ({
              id: `kv-${idx}`,
              enabled: true,
              key,
              value: String(value ?? ''),
            }))
          : [];
      return executeApiRequest(
        {
          name: 'MCP Request',
          method: (args.method as 'GET') || 'GET',
          url: String(args.url || ''),
          params: toKvRows(args.params),
          headers: toKvRows(args.headers),
          bodyMode: args.bodyText ? 'json' : 'none',
          bodyText: typeof args.bodyText === 'string' ? args.bodyText : '',
          auth: { type: 'none' },
          envScope: typeof args.envScope === 'string' ? args.envScope : 'global',
        },
        deps.store
      );
    },
  },
  {
    name: 'list_webhooks',
    category: 'API Client',
    permission: 'readTelemetry',
    description: 'List captured incoming webhook payloads received on /api/webhooks/ingest.',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'number', default: 30 } },
    },
    handler: async (args, deps) => ({
      webhooks: deps.store.listWebhooks(Math.min(100, Math.max(1, Number(args.limit) || 30))),
    }),
  },

  // Isolated Service Partitions & MCP Self-Diagnosis
  {
    name: 'list_partitions',
    category: 'Partitions',
    permission: 'readTelemetry',
    description: 'List isolated Redis, Database, Qdrant, and custom service partitions across all servers along with any collision warnings.',
    inputSchema: { type: 'object', properties: {} },
    handler: async (_args, deps) => {
      const servers = deps.processManager.listServers();
      return {
        partitions: servers.map((s) => ({
          serverId: s.id,
          serverName: s.name,
          port: s.port,
          groupId: s.groupId,
          partitions: s.partitions || {},
          envPreview: buildPartitionEnvVars(s, { maskSecrets: true }),
        })),
        collisions: detectPartitionCollisions(servers),
      };
    },
  },
  {
    name: 'configure_server_partitions',
    category: 'Partitions',
    permission: 'manageServers',
    description: 'Auto-allocate or update isolated Redis, Database (SQLite/Postgres/MySQL/MongoDB), and Qdrant partitions for a server.',
    inputSchema: {
      type: 'object',
      required: ['serverId'],
      properties: {
        serverId: { type: 'string' },
        autoAllocate: { type: 'boolean', default: true },
        redis: { type: 'boolean' },
        database: { type: 'boolean' },
        databaseEngine: { type: 'string', enum: ['sqlite', 'postgres', 'mysql', 'mongodb'] },
        qdrant: { type: 'boolean' },
        partitions: { type: 'object' },
      },
    },
    handler: async (args, deps) => {
      const serverId = String(args.serverId || '');
      const all = deps.store.listServerConfigs();
      const target = all.find((s) => s.id === serverId);
      if (!target) throw new Error('Server not found');
      const nextPartitions = args.autoAllocate !== false
        ? allocateServerPartitions(
            target.name,
            all.map((s) => ({ id: s.id, name: s.name, port: s.port, partitions: s.partitions })),
            {
              serverId,
              redis: args.redis !== undefined ? Boolean(args.redis) : target.partitions?.redis?.enabled ?? true,
              database: args.database !== undefined ? Boolean(args.database) : target.partitions?.database?.enabled ?? true,
              databaseEngine: (args.databaseEngine as DatabasePartitionEngine) || target.partitions?.database?.engine || 'sqlite',
              qdrant: args.qdrant !== undefined ? Boolean(args.qdrant) : target.partitions?.qdrant?.enabled ?? false,
              existing: args.partitions ? normalizePartitionsConfig(args.partitions) : target.partitions,
            }
          )
        : normalizePartitionsConfig(args.partitions || target.partitions || {});
      deps.store.upsertServerConfig({ ...target, partitions: nextPartitions, updatedAt: new Date().toISOString() });
      const servers = deps.processManager.listServers();
      deps.broadcastEvent('servers', servers);
      const updated = servers.find((s) => s.id === serverId);
      return {
        server: updated,
        envPreview: updated ? buildPartitionEnvVars(updated, { maskSecrets: true }) : {},
        collisions: detectPartitionCollisions(servers),
      };
    },
  },
  {
    name: 'diagnose_mcp',
    category: 'Diagnostics',
    permission: 'readTelemetry',
    description: 'Run a full self-diagnosis of the MCP gateway, tool registry, resources, prompts, permissions, and partition health.',
    inputSchema: { type: 'object', properties: {} },
    handler: async (_args, deps) => {
      const cfg = deps.store.getMcpConfig();
      const servers = deps.processManager.listServers();
      const collisions = detectPartitionCollisions(servers);
      const groups = deps.store.listGroups();
      const orphanedGroupRefs = groups.reduce(
        (acc, g) => acc + g.serverIds.filter((id) => !servers.some((s) => s.id === id)).length,
        0
      );
      return {
        ok: true,
        enabled: cfg.enabled,
        requireAuth: cfg.requireAuth,
        permissions: cfg.permissions,
        toolCount: TOOLS.length,
        enabledToolCount: TOOLS.filter((t) => cfg.permissions[t.permission]).length,
        resourceCount: RESOURCES.length,
        promptCount: PROMPTS.length,
        serverCount: servers.length,
        groupCount: groups.length,
        orphanedGroupRefs,
        partitionCollisions: collisions.length,
        collisions,
      };
    },
  },
];

const RESOURCES = [
  { uri: 'serverhub://metrics/host', name: 'Host Telemetry', description: 'Live OS CPU, RAM, disk, and network snapshot', mimeType: 'application/json' },
  { uri: 'serverhub://servers', name: 'Managed Servers', description: 'Configured servers and live process status', mimeType: 'application/json' },
  { uri: 'serverhub://groups', name: 'Service Groups', description: 'Project stacks and service groupings', mimeType: 'application/json' },
  { uri: 'serverhub://logs/recent', name: 'Recent Logs', description: 'Latest 100 operational log lines (secrets redacted)', mimeType: 'application/json' },
  { uri: 'serverhub://ports', name: 'Listening Ports', description: 'Active TCP/UDP ports and conflicts', mimeType: 'application/json' },
  { uri: 'serverhub://alerts', name: 'Alerts & Activity', description: 'System alerts and recent activity feed', mimeType: 'application/json' },
  { uri: 'serverhub://settings', name: 'Workspace Settings', description: 'Current ServerHub settings and DB storage stats', mimeType: 'application/json' },
];

const PROMPTS = [
  {
    name: 'diagnose_server_health',
    description: 'Inspect host metrics, managed servers, recent error logs, and open ports to diagnose system health.',
    arguments: [{ name: 'serverName', description: 'Optional server name to focus on', required: false }],
  },
  {
    name: 'inspect_port_conflicts',
    description: 'Check active listening sockets against configured server ports and identify conflicts.',
    arguments: [],
  },
  {
    name: 'bootstrap_service_stack',
    description: 'Inspect workspace files and register managed servers + service group automatically.',
    arguments: [{ name: 'stackName', description: 'Name for the project group', required: true }],
  },
];

export function listMcpToolSummaries(): McpToolSummary[] {
  return TOOLS.map(({ name, category, permission, description, inputSchema }) => ({
    name,
    category,
    permission,
    description,
    inputSchema,
  }));
}

export function verifyMcpBearerToken(authHeader: string | undefined, expectedToken: string): boolean {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const provided = authHeader.slice('Bearer '.length).trim();
  if (!provided || !expectedToken) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expectedToken);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function executeMcpToolDirect(
  toolName: string,
  args: Record<string, unknown>,
  deps: McpDeps,
  clientName = 'ServerHub Playground'
) {
  const started = Date.now();
  const cfg = deps.store.getMcpConfig();
  const tool = TOOLS.find((t) => t.name === toolName);
  if (!tool) {
    throw new Error(`Unknown MCP tool: ${toolName}`);
  }
  if (!cfg.permissions[tool.permission]) {
    const entry: McpLogEntry = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      clientName,
      method: 'tools/call',
      toolName,
      status: 'denied',
      durationMs: Date.now() - started,
      summary: `Permission denied for scope ${tool.permission}`,
    };
    deps.store.addMcpLog(entry);
    deps.broadcastEvent('mcp_log', entry);
    throw new Error(`Permission "${tool.permission}" is disabled in MCP settings.`);
  }

  try {
    const result = await tool.handler(args || {}, deps);
    const entry: McpLogEntry = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      clientName,
      method: 'tools/call',
      toolName,
      status: 'ok',
      durationMs: Date.now() - started,
      summary: `Executed ${toolName}`,
    };
    deps.store.addMcpLog(entry);
    deps.broadcastEvent('mcp_log', entry);
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Tool execution error';
    const entry: McpLogEntry = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      clientName,
      method: 'tools/call',
      toolName,
      status: 'error',
      durationMs: Date.now() - started,
      summary: message.slice(0, 180),
    };
    deps.store.addMcpLog(entry);
    deps.broadcastEvent('mcp_log', entry);
    throw err;
  }
}

export async function handleMcpJsonRpc(
  rawReq: JsonRpcRequest,
  deps: McpDeps,
  clientName = 'External AI Client'
): Promise<Record<string, unknown> | null> {
  const started = Date.now();
  const id = rawReq.id ?? null;
  const method = String(rawReq.method || '');
  const params = (rawReq.params && typeof rawReq.params === 'object' ? rawReq.params : {}) as Record<string, unknown>;
  const isNotification = rawReq.id === undefined && method.startsWith('notifications/');

  const recordLog = (status: McpLogEntry['status'], toolName: string | null, summary: string) => {
    const entry: McpLogEntry = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      clientName,
      method,
      toolName,
      status,
      durationMs: Date.now() - started,
      summary,
    };
    deps.store.addMcpLog(entry);
    deps.broadcastEvent('mcp_log', entry);
  };

  try {
    if (method === 'notifications/initialized' || isNotification) {
      return null;
    }

    if (method === 'initialize') {
      const clientInfo = params.clientInfo as { name?: string; version?: string } | undefined;
      const resolvedClient = clientInfo?.name ? `${clientInfo.name}${clientInfo.version ? ` ${clientInfo.version}` : ''}` : clientName;
      recordLog('ok', null, `Initialized MCP session (${resolvedClient})`);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : '2025-03-26',
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
            prompts: { listChanged: false },
          },
          serverInfo: { name: 'serverhub-mcp', version: '1.0.0' },
          instructions: 'ServerHub MCP exposes live host metrics, server lifecycle control, groups, logs, ports, processes, workspace files, shell execution, remotes, environments, and settings.',
        },
      };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      const cfg = deps.store.getMcpConfig();
      const allowedTools = TOOLS.filter((t) => cfg.permissions[t.permission]).map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
      }));
      recordLog('ok', null, `Listed ${allowedTools.length} tools`);
      return { jsonrpc: '2.0', id, result: { tools: allowedTools } };
    }

    if (method === 'tools/call') {
      const toolName = String(params.name || '');
      const args = (params.arguments && typeof params.arguments === 'object' ? params.arguments : {}) as Record<string, unknown>;
      try {
        const output = await executeMcpToolDirect(toolName, args, deps, clientName);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
            isError: false,
          },
        };
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: err instanceof Error ? err.message : 'Tool error' }],
            isError: true,
          },
        };
      }
    }

    if (method === 'resources/list') {
      return { jsonrpc: '2.0', id, result: { resources: RESOURCES } };
    }

    if (method === 'resources/read') {
      const uri = String(params.uri || '');
      const cfg = deps.store.getMcpConfig();
      if (!cfg.permissions.readTelemetry) {
        recordLog('denied', null, `Resource access denied: ${uri}`);
        return { jsonrpc: '2.0', id, error: { code: -32001, message: 'readTelemetry permission is disabled' } };
      }
      let data: unknown;
      if (uri === 'serverhub://metrics/host') data = deps.getLatestMetrics();
      else if (uri === 'serverhub://servers') data = deps.processManager.listServers();
      else if (uri === 'serverhub://groups') data = deps.store.listGroups();
      else if (uri === 'serverhub://logs/recent') data = deps.processManager.getLogs({ serverId: 'all', limit: 100 });
      else if (uri === 'serverhub://ports') {
        const s = deps.processManager.listServers().map((x) => ({ id: x.id, port: x.port, pid: x.pid }));
        data = await listActivePorts(s);
      } else if (uri === 'serverhub://alerts') {
        data = { alerts: deps.store.listAlerts(), activities: deps.store.listActivities(30) };
      } else if (uri === 'serverhub://settings') {
        data = { settings: deps.store.getSettings(), storage: deps.store.getStorageStats() };
      } else {
        return { jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown resource URI: ${uri}` } };
      }
      recordLog('ok', null, `Read resource ${uri}`);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }],
        },
      };
    }

    if (method === 'prompts/list') {
      return { jsonrpc: '2.0', id, result: { prompts: PROMPTS } };
    }

    if (method === 'prompts/get') {
      const name = String(params.name || '');
      const args = (params.arguments || {}) as Record<string, string>;
      let text = '';
      if (name === 'diagnose_server_health') {
        text = `Inspect ServerHub health${args.serverName ? ` focusing on "${args.serverName}"` : ''}: call get_host_metrics, list_servers, query_logs(level="ERROR"), and list_alerts. Summarize issues and propose corrective actions.`;
      } else if (name === 'inspect_port_conflicts') {
        text = 'Call list_ports and list_servers to verify every configured port matches its live process PID and check for port collisions.';
      } else if (name === 'bootstrap_service_stack') {
        text = `Inspect workspace files with list_files and read_file(path="package.json"), then register services using create_or_update_server and organize them under group "${args.stackName || 'Core Stack'}" with create_group.`;
      } else {
        return { jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown prompt: ${name}` } };
      }
      return {
        jsonrpc: '2.0',
        id,
        result: {
          description: PROMPTS.find((p) => p.name === name)?.description,
          messages: [{ role: 'user', content: { type: 'text', text } }],
        },
      };
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Internal MCP error';
    recordLog('error', null, message);
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message },
    };
  }
}

export function getMcpCapabilitiesMeta() {
  return {
    tools: listMcpToolSummaries(),
    resources: RESOURCES,
    prompts: PROMPTS,
  };
}
