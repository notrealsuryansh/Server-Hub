import type {
  ActivityItem,
  AlertItem,
  AppSettings,
  DetectedRuntimeInfo,
  EnvVariable,
  FileEntry,
  HostMetricsSnapshot,
  LogEntry,
  ManagedServer,
  McpConfig,
  McpLogEntry,
  McpToolSummary,
  PortInfo,
  ProcessInfo,
  RemoteServer,
  ServerGroup,
  StorageStats,
} from '../shared/types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  getMetrics: () => request<{ current: HostMetricsSnapshot }>('/api/metrics'),
  getMetricsHistory: (minutes = 60) =>
    request<{
      points: Array<{
        timestamp: string;
        cpuPercent: number;
        ramUsedMb: number;
        ramTotalMb: number;
        ramPercent: number;
        diskPercent: number;
        networkRxKbps: number;
        networkTxKbps: number;
      }>;
    }>(`/api/metrics/history?minutes=${minutes}`),

  listServers: () => request<{ servers: ManagedServer[] }>('/api/servers'),
  saveServer: (server: Partial<ManagedServer>) =>
    request<{ server: ManagedServer; servers: ManagedServer[] }>('/api/servers', {
      method: 'POST',
      body: JSON.stringify(server),
    }),
  discoverServers: (dirPath = '.') =>
    request<{
      baseRelative: string;
      files: Array<{
        relativePath: string;
        cwd: string;
        filename: string;
        format: string;
        suggestedGroupName: string;
        servers: Array<{
          key: string;
          selected: boolean;
          name: string;
          runtime: ManagedServer['runtime'];
          command: string;
          cwd: string;
          port: number | null;
          autoRestart: boolean;
          ramLimitMb: number;
          sourceLabel?: string;
        }>;
        warnings: string[];
      }>;
    }>(`/api/servers/discover?path=${encodeURIComponent(dirPath)}`),
  batchSaveServers: (payload: {
    servers: Array<Partial<ManagedServer>>;
    groupId?: string | null;
    groupName?: string;
    groupDescription?: string;
  }) =>
    request<{
      createdCount: number;
      createdIds: string[];
      group: ServerGroup | null;
      servers: ManagedServer[];
      groups: ServerGroup[];
    }>('/api/servers/batch', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateServer: (id: string, patch: Partial<ManagedServer>) =>
    request<{ server: ManagedServer; servers: ManagedServer[] }>(`/api/servers/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteServer: (id: string) =>
    request<{ ok: boolean; servers: ManagedServer[] }>(`/api/servers/${id}`, { method: 'DELETE' }),
  startServer: (id: string) =>
    request<{ ok: boolean; servers: ManagedServer[] }>(`/api/servers/${id}/start`, { method: 'POST' }),
  stopServer: (id: string) =>
    request<{ ok: boolean; servers: ManagedServer[] }>(`/api/servers/${id}/stop`, { method: 'POST' }),
  restartServer: (id: string) =>
    request<{ ok: boolean; servers: ManagedServer[] }>(`/api/servers/${id}/restart`, { method: 'POST' }),
  forceStopServer: (id: string) =>
    request<{ ok: boolean; servers: ManagedServer[] }>(`/api/servers/${id}/force-stop`, { method: 'POST' }),
  checkServerHealth: (id: string) =>
    request<{ ok: boolean; healthy: boolean; status: string; latencyMs: number | null; detail: string }>(
      `/api/servers/${id}/health`,
      { method: 'POST' }
    ),
  detectRuntimes: (refresh = false) =>
    request<{ runtimes: DetectedRuntimeInfo[] }>(`/api/runtimes${refresh ? '?refresh=1' : ''}`),
  getOllamaStatus: () =>
    request<{ reachable: boolean; url: string; models: string[]; error?: string }>('/api/ai/ollama/status'),
  analyzeLogsWithAi: (payload: { serverId?: string; mode: 'errors' | 'stacktrace' | 'summary'; model?: string }) =>
    request<{
      source: 'ollama' | 'deterministic';
      ollamaReachable: boolean;
      ollamaError?: string;
      modelUsed: string | null;
      deterministic: {
        totalAnalyzed: number;
        errorCount: number;
        warningCount: number;
        affectedServers: Array<{ serverName: string; errors: number; warnings: number; lastError?: string }>;
        hints: string[];
      };
      analysis: string | null;
    }>('/api/ai/ollama/analyze', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getGitStatus: () =>
    request<{ available: boolean; branch: string | null; changes: string[] }>('/api/git/status'),

  listGroups: () => request<{ groups: ServerGroup[] }>('/api/groups'),
  saveGroup: (group: Partial<ServerGroup>) =>
    request<{ group: ServerGroup; groups: ServerGroup[] }>('/api/groups', {
      method: 'POST',
      body: JSON.stringify(group),
    }),
  deleteGroup: (id: string) =>
    request<{ ok: boolean; groups: ServerGroup[] }>(`/api/groups/${id}`, { method: 'DELETE' }),
  groupAction: (id: string, action: 'start' | 'stop' | 'restart') =>
    request<{ ok: boolean; servers: ManagedServer[] }>(`/api/groups/${id}/action`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),

  listLogs: (serverId = 'all', limit = 500) =>
    request<{ logs: LogEntry[] }>(`/api/logs?serverId=${encodeURIComponent(serverId)}&limit=${limit}`),
  clearLogs: (serverId = 'all') =>
    request<{ ok: boolean }>(`/api/logs?serverId=${encodeURIComponent(serverId)}`, { method: 'DELETE' }),

  listProcesses: () => request<{ processes: ProcessInfo[] }>('/api/processes'),
  killProcess: (pid: number, signal: 'SIGTERM' | 'SIGKILL' = 'SIGTERM') =>
    request<{ ok: boolean }>(`/api/processes/${pid}/kill`, {
      method: 'POST',
      body: JSON.stringify({ signal }),
    }),

  listPorts: () => request<{ ports: PortInfo[] }>('/api/ports'),

  listFiles: (dirPath = '.') =>
    request<{ root: string; currentRelative: string; entries: FileEntry[] }>(
      `/api/files?path=${encodeURIComponent(dirPath)}`
    ),
  readFile: (filePath: string) =>
    request<{
      relativePath: string;
      name: string;
      size: number;
      modifiedAt: string;
      content: string;
      isBinary: boolean;
    }>(`/api/files/read?path=${encodeURIComponent(filePath)}`),
  writeFile: (filePath: string, content: string) =>
    request<{ ok: boolean }>('/api/files/write', {
      method: 'POST',
      body: JSON.stringify({ path: filePath, content }),
    }),
  mkdir: (dirPath: string) =>
    request<{ ok: boolean }>('/api/files/mkdir', {
      method: 'POST',
      body: JSON.stringify({ path: dirPath }),
    }),

  listTerminalSessions: () =>
    request<{ sessions: Array<{ id: string; title: string; createdAt: string; history: string }>; cwd: string }>(
      '/api/terminal/sessions'
    ),
  createTerminalSession: (title?: string) =>
    request<{ session: { id: string; title: string; createdAt: string } }>('/api/terminal/sessions', {
      method: 'POST',
      body: JSON.stringify({ title }),
    }),
  execTerminalCommand: (id: string, command: string) =>
    request<{ ok: boolean }>(`/api/terminal/sessions/${id}/exec`, {
      method: 'POST',
      body: JSON.stringify({ command }),
    }),
  interruptTerminal: (id: string) =>
    request<{ ok: boolean }>(`/api/terminal/sessions/${id}/interrupt`, { method: 'POST' }),
  clearTerminal: (id: string) =>
    request<{ ok: boolean }>(`/api/terminal/sessions/${id}/clear`, { method: 'POST' }),
  closeTerminalSession: (id: string) =>
    request<{ ok: boolean }>(`/api/terminal/sessions/${id}`, { method: 'DELETE' }),

  listRemotes: () => request<{ remotes: RemoteServer[] }>('/api/remotes'),
  saveRemote: (remote: Partial<RemoteServer>) =>
    request<{ remote: RemoteServer; remotes: RemoteServer[] }>('/api/remotes', {
      method: 'POST',
      body: JSON.stringify(remote),
    }),
  probeRemote: (id: string) =>
    request<{ remote: RemoteServer; error?: string; remotes: RemoteServer[] }>(`/api/remotes/${id}/probe`, {
      method: 'POST',
    }),
  deleteRemote: (id: string) =>
    request<{ ok: boolean; remotes: RemoteServer[] }>(`/api/remotes/${id}`, { method: 'DELETE' }),

  listEnvironments: (scope?: string) =>
    request<{ variables: EnvVariable[] }>(
      scope ? `/api/environments?scope=${encodeURIComponent(scope)}` : '/api/environments'
    ),
  saveEnvironment: (item: Partial<EnvVariable>) =>
    request<{ variable: EnvVariable; variables: EnvVariable[] }>('/api/environments', {
      method: 'POST',
      body: JSON.stringify(item),
    }),
  importEnvironments: (scope: string, raw: string) =>
    request<{ imported: number; variables: EnvVariable[] }>('/api/environments/import', {
      method: 'POST',
      body: JSON.stringify({ scope, raw }),
    }),
  deleteEnvironment: (id: string) =>
    request<{ ok: boolean; variables: EnvVariable[] }>(`/api/environments/${id}`, { method: 'DELETE' }),

  listAlerts: () => request<{ alerts: AlertItem[]; activities: ActivityItem[] }>('/api/alerts'),
  acknowledgeAlert: (id: string) =>
    request<{ alerts: AlertItem[] }>(`/api/alerts/${id}/ack`, { method: 'POST' }),
  acknowledgeAllAlerts: () => request<{ alerts: AlertItem[] }>('/api/alerts/ack-all', { method: 'POST' }),
  clearAlerts: () => request<{ alerts: AlertItem[] }>('/api/alerts', { method: 'DELETE' }),

  getSettings: () => request<{ settings: AppSettings; storage: StorageStats }>('/api/settings'),
  saveSettings: (settings: AppSettings) =>
    request<{ settings: AppSettings; storage: StorageStats }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),
  resetSettings: () =>
    request<{ settings: AppSettings; storage: StorageStats }>('/api/settings/reset', { method: 'POST' }),
  vacuumStorage: () => request<{ storage: StorageStats }>('/api/storage/vacuum', { method: 'POST' }),
  purgeTelemetry: () => request<{ storage: StorageStats }>('/api/storage/purge-telemetry', { method: 'POST' }),
  exportConfig: () => request<Record<string, unknown>>('/api/config/export'),
  importConfig: (payload: Record<string, unknown>) =>
    request<{ ok: boolean }>('/api/config/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getMcpInfo: () =>
    request<{
      config: McpConfig;
      logs: McpLogEntry[];
      tools: McpToolSummary[];
      resources: Array<{ uri: string; name: string; description: string; mimeType: string }>;
      prompts: Array<{ name: string; description: string }>;
    }>('/api/mcp/info'),
  saveMcpConfig: (patch: Partial<McpConfig>) =>
    request<{ config: McpConfig }>('/api/mcp/config', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  rotateMcpToken: () =>
    request<{ config: McpConfig }>('/api/mcp/rotate-token', { method: 'POST' }),
  testMcpTool: (toolName: string, args: Record<string, unknown>) =>
    request<{ ok: boolean; output?: unknown; error?: string; logs: McpLogEntry[] }>('/api/mcp/test-call', {
      method: 'POST',
      body: JSON.stringify({ toolName, args }),
    }),
  clearMcpLogs: () => request<{ ok: boolean; logs: McpLogEntry[] }>('/api/mcp/logs', { method: 'DELETE' }),
};
