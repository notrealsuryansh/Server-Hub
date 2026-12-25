import type {
  ActivityItem,
  AiProcessTelemetryResponse,
  AlertItem,
  ApiCollectionItem,
  ApiHistoryEntry,
  ApiRequestDraft,
  ApiResponseData,
  AppSettings,
  DatabasePartitionEngine,
  DetectedRuntimeInfo,
  DockerOverview,
  DoctorFixAction,
  DoctorReport,
  DownloadedInstallerResult,
  EnvVariable,
  FileEntry,
  GitBlameLine,
  GitBranch,
  GitCommit,
  GitRemote,
  GitRepoSummary,
  GitStashEntry,
  GitStatusResult,
  GitTag,
  GitWorktree,
  HostMetricsSnapshot,
  IncidentEvent,
  InstallerDownloadProgress,
  LocalAiLogsProvider,
  LocalAiLogsResponse,
  LogEntry,
  ManagedServer,
  McpConfig,
  McpLogEntry,
  McpToolSummary,
  PartitionCollision,
  PortInfo,
  ProcessInfo,
  ReleaseAssetsResponse,
  RemoteAgentMeta,
  RemoteAgentSnapshot,
  RemoteServer,
  ServerGroup,
  ServerPartitionsConfig,
  ServerRepoLink,
  SshConnectionLog,
  SshVerifyResult,
  StorageBackupInfo,
  StorageBackupResult,
  StorageStats,
  TelegramParseMode,
  WebhookEvent,
} from '../shared/types';
import { apiUrl } from './apiBase';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(url), {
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
  checkForUpdates: () =>
    request<{
      available: boolean;
      version?: string;
      currentVersion?: string;
      releaseUrl?: string;
      title?: string;
      publishedAt?: string | null;
      notes?: string;
      error?: string;
      assets?: Array<{ name: string; url: string; size: number }>;
    }>('/api/updates/check'),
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
  saveServer: (
    server: Partial<ManagedServer> & {
      autoPort?: boolean;
      autoPartition?: boolean;
      partitionServices?: {
        redis?: boolean;
        database?: boolean;
        databaseEngine?: DatabasePartitionEngine;
        qdrant?: boolean;
      };
    }
  ) =>
    request<{ server: ManagedServer; servers: ManagedServer[]; groups?: ServerGroup[] }>('/api/servers', {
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
    autoAssignPorts?: boolean;
    isolatePartitions?: boolean;
    partitionServices?: {
      redis?: boolean;
      database?: boolean;
      databaseEngine?: DatabasePartitionEngine;
      qdrant?: boolean;
    };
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
    request<{ server: ManagedServer; servers: ManagedServer[]; groups?: ServerGroup[] }>(`/api/servers/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  listPartitions: () =>
    request<{
      partitions: Array<{
        serverId: string;
        serverName: string;
        runtime: ManagedServer['runtime'];
        status: ManagedServer['status'];
        port: number | null;
        groupId: string | null;
        partitions: ServerPartitionsConfig;
        envPreview: Record<string, string>;
        requiredDirs: string[];
      }>;
      collisions: PartitionCollision[];
      nextFreePort: number;
    }>('/api/partitions'),
  autoPartitionServer: (
    id: string,
    payload: {
      redis?: boolean;
      database?: boolean;
      databaseEngine?: DatabasePartitionEngine;
      qdrant?: boolean;
      dedicatedPorts?: boolean;
    } = {}
  ) =>
    request<{
      server: ManagedServer;
      servers: ManagedServer[];
      envPreview: Record<string, string>;
      collisions: PartitionCollision[];
    }>(`/api/servers/${id}/partitions/auto`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  provisionServerPartitions: (id: string, createCompanions = false) =>
    request<{
      ok: boolean;
      createdDirs: string[];
      createdCompanions: ManagedServer[];
      servers: ManagedServer[];
      groups: ServerGroup[];
    }>(`/api/servers/${id}/partitions/provision`, {
      method: 'POST',
      body: JSON.stringify({ createCompanions }),
    }),
  autoIsolatePartitions: (
    payload: {
      groupId?: string | null;
      redis?: boolean;
      database?: boolean;
      databaseEngine?: DatabasePartitionEngine;
      qdrant?: boolean;
    } = {}
  ) =>
    request<{
      ok: boolean;
      updatedCount: number;
      servers: ManagedServer[];
      collisions: PartitionCollision[];
    }>('/api/partitions/auto-isolate', {
      method: 'POST',
      body: JSON.stringify(payload),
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
  getLlamaStatus: () =>
    request<{ reachable: boolean; url: string; models: string[]; error?: string }>('/api/ai/llama/status'),
  unloadOllamaModel: (payload: { model?: string; all?: boolean }) =>
    request<{
      ok: boolean;
      url: string;
      unloaded: string[];
      failed: Array<{ model: string; error: string }>;
      error?: string;
    }>('/api/ai/ollama/unload', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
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
  getGitStatus: (repoPath = '.') =>
    request<{ available: boolean; branch: string | null; changes: string[]; status: GitStatusResult | null }>(
      `/api/git/status?repoPath=${encodeURIComponent(repoPath)}`
    ),
  listGitRepos: () =>
    request<{ available: boolean; repos: GitRepoSummary[]; links: ServerRepoLink[] }>('/api/git/repos'),
  cloneGitRepo: (url: string, targetDir: string) =>
    request<{ ok: boolean; repoPath: string; stdout: string }>('/api/git/clone', {
      method: 'POST',
      body: JSON.stringify({ url, targetDir }),
    }),
  initGitRepo: (targetDir: string, defaultBranch?: string) =>
    request<{ ok: boolean; repoPath: string }>('/api/git/init', {
      method: 'POST',
      body: JSON.stringify({ targetDir, defaultBranch }),
    }),
  stageGitFiles: (repoPath: string, files: string[], all = false) =>
    request<{ ok: boolean; status: GitStatusResult }>('/api/git/stage', {
      method: 'POST',
      body: JSON.stringify({ repoPath, files, all }),
    }),
  unstageGitFiles: (repoPath: string, files: string[], all = false) =>
    request<{ ok: boolean; status: GitStatusResult }>('/api/git/unstage', {
      method: 'POST',
      body: JSON.stringify({ repoPath, files, all }),
    }),
  discardGitFile: (repoPath: string, filePath: string, untracked = false) =>
    request<{ ok: boolean; status: GitStatusResult }>('/api/git/discard', {
      method: 'POST',
      body: JSON.stringify({ repoPath, filePath, untracked }),
    }),
  getGitDiff: (repoPath: string, options: { filePath?: string; staged?: boolean; commitHash?: string } = {}) => {
    const params = new URLSearchParams({ repoPath });
    if (options.filePath) params.set('filePath', options.filePath);
    if (options.staged) params.set('staged', '1');
    if (options.commitHash) params.set('commitHash', options.commitHash);
    return request<{ diff: string }>(`/api/git/diff?${params.toString()}`);
  },
  commitGitChanges: (repoPath: string, message: string, amend = false) =>
    request<{ ok: boolean; hash: string; summary: string; status: GitStatusResult }>('/api/git/commit', {
      method: 'POST',
      body: JSON.stringify({ repoPath, message, amend }),
    }),
  generateAiCommitMessage: (repoPath: string) =>
    request<{ source: 'ollama' | 'deterministic'; message: string; statsSummary: string }>(
      '/api/git/ai-commit-message',
      { method: 'POST', body: JSON.stringify({ repoPath }) }
    ),
  explainGitDiff: (repoPath: string, filePath?: string) =>
    request<{ source: 'ollama' | 'deterministic'; summary: string }>('/api/git/ai-explain-diff', {
      method: 'POST',
      body: JSON.stringify({ repoPath, filePath }),
    }),
  listGitBranches: (repoPath: string) =>
    request<{ branches: GitBranch[] }>(`/api/git/branches?repoPath=${encodeURIComponent(repoPath)}`),
  gitBranchAction: (
    repoPath: string,
    action: 'create' | 'switch' | 'rename' | 'delete' | 'merge' | 'rebase',
    payload: { name?: string; newName?: string; fromRef?: string; force?: boolean }
  ) =>
    request<{ ok: boolean; stdout: string; branches: GitBranch[]; status: GitStatusResult }>(
      '/api/git/branches/action',
      { method: 'POST', body: JSON.stringify({ repoPath, action, ...payload }) }
    ),
  fetchGitRepo: (repoPath: string) =>
    request<{ ok: boolean; stdout: string; status: GitStatusResult }>('/api/git/fetch', {
      method: 'POST',
      body: JSON.stringify({ repoPath }),
    }),
  pullGitRepo: (repoPath: string) =>
    request<{
      ok: boolean;
      stdout: string;
      oldCommit: string;
      newCommit: string;
      updated: boolean;
      restartedServerIds: string[];
      status: GitStatusResult;
    }>('/api/git/pull', { method: 'POST', body: JSON.stringify({ repoPath }) }),
  pushGitRepo: (repoPath: string, remote?: string, branch?: string) =>
    request<{ ok: boolean; stdout: string; status: GitStatusResult }>('/api/git/push', {
      method: 'POST',
      body: JSON.stringify({ repoPath, remote, branch }),
    }),
  listGitStashes: (repoPath: string) =>
    request<{ stashes: GitStashEntry[] }>(`/api/git/stashes?repoPath=${encodeURIComponent(repoPath)}`),
  gitStashAction: (
    repoPath: string,
    action: 'push' | 'apply' | 'pop' | 'drop',
    payload: { message?: string; index?: number; includeUntracked?: boolean } = {}
  ) =>
    request<{ ok: boolean; stdout: string; stashes: GitStashEntry[]; status: GitStatusResult }>(
      '/api/git/stashes/action',
      { method: 'POST', body: JSON.stringify({ repoPath, action, ...payload }) }
    ),
  resolveGitConflict: (repoPath: string, filePath: string, strategy: 'ours' | 'theirs') =>
    request<{ ok: boolean; status: GitStatusResult }>('/api/git/resolve-conflict', {
      method: 'POST',
      body: JSON.stringify({ repoPath, filePath, strategy }),
    }),
  listGitRemotes: (repoPath: string) =>
    request<{ remotes: GitRemote[] }>(`/api/git/remotes?repoPath=${encodeURIComponent(repoPath)}`),
  addGitRemote: (repoPath: string, name: string, url: string) =>
    request<{ ok: boolean; remotes: GitRemote[] }>('/api/git/remotes', {
      method: 'POST',
      body: JSON.stringify({ repoPath, name, url }),
    }),
  removeGitRemote: (repoPath: string, name: string) =>
    request<{ ok: boolean; remotes: GitRemote[] }>(
      `/api/git/remotes/${encodeURIComponent(name)}?repoPath=${encodeURIComponent(repoPath)}`,
      { method: 'DELETE' }
    ),
  listGitTags: (repoPath: string) =>
    request<{ tags: GitTag[] }>(`/api/git/tags?repoPath=${encodeURIComponent(repoPath)}`),
  createGitTag: (repoPath: string, name: string, message?: string) =>
    request<{ ok: boolean; tags: GitTag[] }>('/api/git/tags', {
      method: 'POST',
      body: JSON.stringify({ repoPath, name, message }),
    }),
  deleteGitTag: (repoPath: string, name: string) =>
    request<{ ok: boolean; tags: GitTag[] }>(
      `/api/git/tags/${encodeURIComponent(name)}?repoPath=${encodeURIComponent(repoPath)}`,
      { method: 'DELETE' }
    ),
  readGitignore: (repoPath: string) =>
    request<{ content: string }>(`/api/git/gitignore?repoPath=${encodeURIComponent(repoPath)}`),
  writeGitignore: (repoPath: string, content: string) =>
    request<{ ok: boolean }>('/api/git/gitignore', {
      method: 'POST',
      body: JSON.stringify({ repoPath, content }),
    }),
  getGitBlame: (repoPath: string, filePath: string) =>
    request<{ lines: GitBlameLine[] }>(
      `/api/git/blame?repoPath=${encodeURIComponent(repoPath)}&filePath=${encodeURIComponent(filePath)}`
    ),
  getGitHistory: (repoPath: string, limit = 40) =>
    request<{ commits: GitCommit[] }>(
      `/api/git/history?repoPath=${encodeURIComponent(repoPath)}&limit=${limit}`
    ),
  rollbackGitVersion: (repoPath: string, commitHash: string, mode: 'checkout' | 'revert' = 'checkout') =>
    request<{ ok: boolean; stdout: string; status: GitStatusResult }>('/api/git/rollback', {
      method: 'POST',
      body: JSON.stringify({ repoPath, commitHash, mode }),
    }),
  listGitWorktrees: (repoPath: string) =>
    request<{ worktrees: GitWorktree[] }>(`/api/git/worktrees?repoPath=${encodeURIComponent(repoPath)}`),
  createGitWorktree: (payload: {
    repoPath: string;
    branch: string;
    targetDir: string;
    createNewBranch?: boolean;
    createServer?: boolean;
    serverName?: string;
    serverCommand?: string;
    serverRuntime?: ManagedServer['runtime'];
    preferredPort?: number;
  }) =>
    request<{
      ok: boolean;
      worktreePath: string;
      relativePath: string;
      createdServer: ManagedServer | null;
      worktrees: GitWorktree[];
    }>('/api/git/worktrees', { method: 'POST', body: JSON.stringify(payload) }),
  removeGitWorktree: (repoPath: string, worktreePath: string, force = false) =>
    request<{ ok: boolean; worktrees: GitWorktree[] }>(
      `/api/git/worktrees?repoPath=${encodeURIComponent(repoPath)}&worktreePath=${encodeURIComponent(worktreePath)}&force=${force ? '1' : '0'}`,
      { method: 'DELETE' }
    ),
  getServerRepoLink: (serverId: string) =>
    request<{
      link: ServerRepoLink | null;
      head: { isRepo: boolean; repoPath: string | null; branch: string | null; commitHash: string | null; shortHash: string | null };
      status: GitStatusResult | null;
      commits: GitCommit[];
      incidents: IncidentEvent[];
    }>(`/api/git/server-link/${serverId}`),
  saveServerRepoLink: (serverId: string, patch: Partial<ServerRepoLink>) =>
    request<{ ok: boolean; link: ServerRepoLink }>(`/api/git/server-link/${serverId}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  // Doctor & Incident Timeline
  runDoctorScan: () => request<{ report: DoctorReport }>('/api/doctor/scan'),
  applyDoctorFix: (fix: DoctorFixAction) =>
    request<{ ok: boolean; message: string; report: DoctorReport }>('/api/doctor/fix', {
      method: 'POST',
      body: JSON.stringify(fix),
    }),
  listIncidents: (limit = 100) => request<{ incidents: IncidentEvent[] }>(`/api/incidents?limit=${limit}`),
  resolveIncident: (id: string) =>
    request<{ ok: boolean; incidents: IncidentEvent[] }>(`/api/incidents/${id}/resolve`, { method: 'POST' }),
  diagnoseIncident: (id: string) =>
    request<{ source: 'ollama' | 'deterministic'; diagnosis: string; incident: IncidentEvent }>(
      `/api/incidents/${id}/diagnose`,
      { method: 'POST' }
    ),
  clearIncidents: () => request<{ ok: boolean; incidents: IncidentEvent[] }>('/api/incidents', { method: 'DELETE' }),

  // Built-in API Client & Webhook Inspector
  sendApiRequest: (draft: ApiRequestDraft) =>
    request<{ response: ApiResponseData; historyEntry?: ApiHistoryEntry; history: ApiHistoryEntry[] }>(
      '/api/api-client/send',
      { method: 'POST', body: JSON.stringify(draft) }
    ),
  importCurlCommand: (raw: string) =>
    request<{ draft: ApiRequestDraft }>('/api/api-client/import-curl', {
      method: 'POST',
      body: JSON.stringify({ raw }),
    }),
  importOpenApiSpec: (raw: string, save = true) =>
    request<{ imported: number; items: ApiCollectionItem[]; collections: ApiCollectionItem[] }>(
      '/api/api-client/import-openapi',
      { method: 'POST', body: JSON.stringify({ raw, save }) }
    ),
  listApiCollections: () =>
    request<{ collections: ApiCollectionItem[]; history: ApiHistoryEntry[] }>('/api/api-client/collections'),
  saveApiCollectionItem: (item: Partial<ApiCollectionItem>) =>
    request<{ item: ApiCollectionItem; collections: ApiCollectionItem[] }>('/api/api-client/collections', {
      method: 'POST',
      body: JSON.stringify(item),
    }),
  deleteApiCollectionItem: (id: string) =>
    request<{ ok: boolean; collections: ApiCollectionItem[] }>(`/api/api-client/collections/${id}`, {
      method: 'DELETE',
    }),
  clearApiHistory: () =>
    request<{ ok: boolean; history: ApiHistoryEntry[] }>('/api/api-client/history', { method: 'DELETE' }),
  listWebhooks: () => request<{ webhooks: WebhookEvent[] }>('/api/webhooks'),
  clearWebhooks: () => request<{ ok: boolean; webhooks: WebhookEvent[] }>('/api/webhooks', { method: 'DELETE' }),

  listGroups: () => request<{ groups: ServerGroup[] }>('/api/groups'),
  saveGroup: (group: Partial<ServerGroup>) =>
    request<{ group: ServerGroup; groups: ServerGroup[]; servers?: ManagedServer[] }>('/api/groups', {
      method: 'POST',
      body: JSON.stringify(group),
    }),
  deleteGroup: (id: string) =>
    request<{ ok: boolean; groups: ServerGroup[]; servers?: ManagedServer[] }>(`/api/groups/${id}`, { method: 'DELETE' }),
  groupAction: (id: string, action: 'start' | 'stop' | 'restart') =>
    request<{
      ok: boolean;
      results?: Array<{ serverId: string; name: string; ok: boolean; error?: string }>;
      servers: ManagedServer[];
    }>(`/api/groups/${id}/action`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),

  listLogs: (serverId = 'all', limit = 500) =>
    request<{ logs: LogEntry[] }>(`/api/logs?serverId=${encodeURIComponent(serverId)}&limit=${limit}`),
  getLocalAiLogs: (provider: LocalAiLogsProvider = 'all', limit = 300) =>
    request<LocalAiLogsResponse>(
      `/api/logs/local-ai?provider=${encodeURIComponent(provider)}&limit=${limit}`
    ),
  clearLogs: (serverId = 'all') =>
    request<{ ok: boolean }>(`/api/logs?serverId=${encodeURIComponent(serverId)}`, { method: 'DELETE' }),

  listProcesses: () =>
    request<{ processes: ProcessInfo[]; aiTelemetry?: AiProcessTelemetryResponse }>('/api/processes'),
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
    request<{
      sessions: Array<{
        id: string;
        title: string;
        createdAt: string;
        history: string;
        cwd?: string;
        shell?: string;
        running?: boolean;
        exited?: boolean;
        exitCode?: number | null;
        commands?: string[];
      }>;
      cwd: string;
    }>('/api/terminal/sessions'),
  createTerminalSession: (title?: string, cwd?: string) =>
    request<{
      session: {
        id: string;
        title: string;
        createdAt: string;
        cwd?: string;
        shell?: string;
        running?: boolean;
        exited?: boolean;
        exitCode?: number | null;
        commands?: string[];
      };
    }>('/api/terminal/sessions', {
      method: 'POST',
      body: JSON.stringify({ title, cwd }),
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
  restartTerminalSession: (id: string) =>
    request<{
      session: {
        id: string;
        title: string;
        createdAt: string;
        cwd?: string;
        shell?: string;
        running?: boolean;
        exited?: boolean;
        exitCode?: number | null;
      };
    }>(`/api/terminal/sessions/${id}/restart`, { method: 'POST' }),
  completeTerminalInput: (id: string, input: string) =>
    request<{ replacement: string | null; candidates: string[] }>(
      `/api/terminal/sessions/${id}/complete`,
      {
        method: 'POST',
        body: JSON.stringify({ input }),
      }
    ),
  closeTerminalSession: (id: string) =>
    request<{ ok: boolean }>(`/api/terminal/sessions/${id}`, { method: 'DELETE' }),

  listRemotes: () => request<{ remotes: RemoteServer[] }>('/api/remotes'),
  getRemoteAgentMeta: () => request<RemoteAgentMeta>('/api/remotes/agent/meta'),
  agentDownloadUrl: (target: 'linux-x64' | 'python' | 'c-source') =>
    apiUrl(`/api/remotes/agent/download/${target}`),
  getRemoteSnapshot: (id: string) =>
    request<{ snapshot: RemoteAgentSnapshot; remote?: RemoteServer }>(`/api/remotes/${id}/snapshot`),
  saveRemote: (remote: Partial<RemoteServer>) =>
    request<{ remote: RemoteServer; remotes: RemoteServer[] }>('/api/remotes', {
      method: 'POST',
      body: JSON.stringify(remote),
    }),
  probeRemote: (id: string) =>
    request<{ remote: RemoteServer; snapshot?: RemoteAgentSnapshot; error?: string; remotes: RemoteServer[] }>(
      `/api/remotes/${id}/probe`,
      { method: 'POST' }
    ),
  deleteRemote: (id: string) =>
    request<{ ok: boolean; remotes: RemoteServer[] }>(`/api/remotes/${id}`, { method: 'DELETE' }),
  listSshLogs: (limit = 50) =>
    request<{ logs: SshConnectionLog[] }>(`/api/remotes/ssh/logs?limit=${encodeURIComponent(String(limit))}`),
  verifySshConnection: (payload: { host: string; port: number; username: string; keyPath?: string }) =>
    request<SshVerifyResult>('/api/remotes/ssh/verify', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logSshConnection: (payload: {
    host: string;
    port: number;
    username: string;
    keyPath?: string;
    status: 'verified' | 'connected' | 'failed';
    authMethod?: 'key' | 'agent' | 'tcp-only';
    latencyMs?: number | null;
    message?: string;
  }) =>
    request<{ log: SshConnectionLog; logs: SshConnectionLog[] }>('/api/remotes/ssh/logs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  clearSshLogs: () =>
    request<{ ok: boolean; logs: SshConnectionLog[] }>('/api/remotes/ssh/logs', { method: 'DELETE' }),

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
  testTelegramAlert: (payload?: {
    botToken?: string;
    chatId?: string;
    webhookUrl?: string;
    parseMode?: TelegramParseMode;
    testKind?: 'ping' | 'telemetry' | 'crash' | 'auto-heal';
    template?: string;
    message?: string;
  }) =>
    request<{ ok: boolean; error?: string; description?: string; renderedText?: string }>(
      '/api/notifications/telegram/test',
      {
        method: 'POST',
        body: JSON.stringify(payload || {}),
      }
    ),
  testAutoHealRule: (ruleId: string) =>
    request<{ ok: boolean; alerts: AlertItem[] }>(`/api/auto-heal/test/${encodeURIComponent(ruleId)}`, {
      method: 'POST',
    }),

  getDockerOverview: () => request<DockerOverview>('/api/docker/status'),
  dockerContainerAction: (
    containerId: string,
    action: 'start' | 'stop' | 'restart' | 'pause' | 'unpause' | 'remove'
  ) =>
    request<{ ok: boolean; output: string; overview: DockerOverview }>(
      `/api/docker/containers/${encodeURIComponent(containerId)}/action`,
      { method: 'POST', body: JSON.stringify({ action }) }
    ),
  getDockerContainerLogs: (containerId: string, tail = 200) =>
    request<{ logs: string }>(
      `/api/docker/containers/${encodeURIComponent(containerId)}/logs?tail=${tail}`
    ),
  dockerComposeAction: (payload: {
    action: 'up' | 'down' | 'restart' | 'pull';
    project?: string;
    composeFile?: string;
  }) =>
    request<{ ok: boolean; output: string; overview: DockerOverview }>('/api/docker/compose/action', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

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
  listStorageBackups: () =>
    request<{
      paths: {
        homeDir: string;
        dataDir: string;
        dbPath: string;
        backupsDir: string;
        updatesDir: string;
        configSnapshotPath: string;
      };
      backups: StorageBackupInfo[];
      storage: StorageStats;
    }>('/api/storage/backups'),
  createStorageBackup: (payload: { reason?: string; currentVersion?: string; targetVersion?: string } = {}) =>
    request<{
      backup: StorageBackupResult;
      storage: StorageStats;
      backups: StorageBackupInfo[];
    }>('/api/storage/backup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listReleaseAssets: (target?: { platform?: string; arch?: string }) => {
    const params = new URLSearchParams();
    if (target?.platform) params.set('platform', target.platform);
    if (target?.arch) params.set('arch', target.arch);
    const qs = params.toString();
    return request<ReleaseAssetsResponse>(`/api/updates/assets${qs ? `?${qs}` : ''}`);
  },
  downloadLatestInstaller: (currentVersion: string, assetName?: string, forceRedownload?: boolean) =>
    request<DownloadedInstallerResult>('/api/updates/download', {
      method: 'POST',
      body: JSON.stringify({ currentVersion, assetName, forceRedownload }),
    }),
  getLocalInstallerDownloadUrl: (fileName: string) =>
    apiUrl(`/api/updates/file/${encodeURIComponent(fileName)}`),
  streamDownloadInstaller: async (options: {
    currentVersion: string;
    assetName?: string;
    forceRedownload?: boolean;
    signal?: AbortSignal;
    onProgress?: (progress: InstallerDownloadProgress) => void;
    onBackup?: (backup: StorageBackupResult) => void;
  }): Promise<DownloadedInstallerResult> => {
    const res = await fetch(apiUrl('/api/updates/download/stream'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        currentVersion: options.currentVersion,
        assetName: options.assetName,
        forceRedownload: options.forceRedownload,
      }),
      signal: options.signal,
    });
    if (!res.ok) {
      let msg = `Download failed (${res.status})`;
      try {
        const body = (await res.json()) as { error?: string };
        if (body.error) msg = body.error;
      } catch {
        // ignore parse error
      }
      throw new Error(msg);
    }
    if (!res.body) {
      throw new Error('Server did not return a download stream.');
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalResult: DownloadedInstallerResult | null = null;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        const evt = JSON.parse(line) as
          | ({ type: 'progress' } & InstallerDownloadProgress)
          | { type: 'backup'; backup: StorageBackupResult }
          | { type: 'ready'; result: DownloadedInstallerResult }
          | { type: 'error'; error: string };

        if (evt.type === 'progress') {
          options.onProgress?.({
            phase: evt.phase,
            fileName: evt.fileName,
            downloaded: evt.downloaded,
            total: evt.total,
            percent: evt.percent,
            speedBytesPerSec: evt.speedBytesPerSec,
            etaSeconds: evt.etaSeconds,
            message: evt.message,
          });
        } else if (evt.type === 'backup') {
          options.onBackup?.(evt.backup);
        } else if (evt.type === 'ready') {
          finalResult = evt.result;
        } else if (evt.type === 'error') {
          throw new Error(evt.error || 'Installer download failed.');
        }
      }
    }

    if (buffer.trim()) {
      const evt = JSON.parse(buffer.trim()) as
        | { type: 'ready'; result: DownloadedInstallerResult }
        | { type: 'error'; error: string };
      if (evt.type === 'ready') finalResult = evt.result;
      else if (evt.type === 'error') throw new Error(evt.error || 'Installer download failed.');
    }

    if (!finalResult) {
      throw new Error('Download stream ended before completing.');
    }
    return finalResult;
  },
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
  diagnoseMcp: () =>
    request<{
      ok: boolean;
      durationMs: number;
      sseSessions: number;
      checks: Array<{ id: string; label: string; ok: boolean; detail: string }>;
      logs: McpLogEntry[];
    }>('/api/mcp/diagnose', { method: 'POST' }),
  getRuntimeArchitecture: (refresh = false) =>
    request<{
      activeRuntime: string;
      nodeVersion: string;
      startupMs: number;
      uptimeSeconds: number;
      memoryRssMb: number;
      heapUsedMb: number;
      sseClients: number;
      sqlitePath: string;
      sqliteSizeBytes: number;
      toolchains: Array<{ id: string; available: boolean; version: string | null }>;
      scaffolds: {
        rustjx: { present: boolean; engines: string[]; staticRoutes: string[] };
        tauri: { present: boolean; version: string };
      };
    }>(`/api/runtime/architecture${refresh ? '?refresh=1' : ''}`),
};


