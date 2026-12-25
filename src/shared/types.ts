export type RouteId =
  | 'dashboard'
  | 'servers'
  | 'groups'
  | 'logs'
  | 'metrics'
  | 'processes'
  | 'ports'
  | 'files'
  | 'git'
  | 'doctor'
  | 'api-client'
  | 'terminal'
  | 'remote'
  | 'environments'
  | 'alerts'
  | 'mcp'
  | 'settings';

export type ServerRuntime =
  | 'node'
  | 'python'
  | 'bun'
  | 'deno'
  | 'go'
  | 'rust'
  | 'java'
  | 'php'
  | 'dotnet'
  | 'ruby'
  | 'ollama'
  | 'llama-cpp'
  | 'redis'
  | 'postgres'
  | 'mysql'
  | 'mongodb'
  | 'sqlite'
  | 'qdrant'
  | 'nginx'
  | 'powershell'
  | 'bash'
  | 'docker'
  | 'custom';

export type DatabasePartitionEngine = 'sqlite' | 'postgres' | 'mysql' | 'mongodb';

export interface RedisPartitionConfig {
  enabled: boolean;
  host: string;
  port: number;
  dbIndex: number;
  keyPrefix: string;
  password?: string;
  managed?: boolean;
  storagePath?: string;
}

export interface DatabasePartitionConfig {
  enabled: boolean;
  engine: DatabasePartitionEngine;
  host: string;
  port: number;
  databaseName: string;
  schema: string;
  username?: string;
  password?: string;
  filePath?: string;
  managed?: boolean;
}

export interface QdrantPartitionConfig {
  enabled: boolean;
  host: string;
  port: number;
  grpcPort: number;
  collectionPrefix: string;
  apiKey?: string;
  storagePath?: string;
  managed?: boolean;
}

export interface CustomPartitionEntry {
  id: string;
  label: string;
  envPrefix: string;
  host: string;
  port: number;
  namespace: string;
  storagePath?: string;
}

export interface ServerPartitionsConfig {
  isolatedDataDir?: boolean;
  dataDir?: string;
  redis?: RedisPartitionConfig;
  database?: DatabasePartitionConfig;
  qdrant?: QdrantPartitionConfig;
  custom?: CustomPartitionEntry[];
}

export interface PartitionCollision {
  id: string;
  service: 'dataDir' | 'redis' | 'database' | 'qdrant' | 'custom';
  severity: 'warning' | 'critical';
  serverIds: string[];
  serverNames: string[];
  key: string;
  message: string;
}

export interface DetectedRuntimeInfo {
  id: ServerRuntime;
  label: string;
  available: boolean;
  version: string | null;
  binary: string;
}

export type ServerStatus = 'running' | 'stopped' | 'warning' | 'error';

export type LogLevel = 'INFO' | 'WARN' | 'ERROR' | 'DEBUG';

export interface ManagedServer {
  id: string;
  name: string;
  runtime: ServerRuntime;
  command: string;
  cwd: string;
  port: number | null;
  groupId: string | null;
  autoRestart: boolean;
  status: ServerStatus;
  pid: number | null;
  startedAt: string | null;
  cpuPercent: number;
  ramMb: number;
  ramLimitMb: number;
  uptimeSeconds: number;
  restartCount: number;
  lastExitCode: number | null;
  partitions?: ServerPartitionsConfig;
  createdAt: string;
  updatedAt: string;
}

export interface ServerDependency {
  serverId: string;
  dependsOn: string[];
}

export interface ServerGroup {
  id: string;
  name: string;
  description: string;
  rootPath: string;
  serverIds: string[];
  dependencies: ServerDependency[];
  createdAt: string;
}

export interface LogEntry {
  id: string;
  seq: number;
  timestamp: string;
  serverId: string;
  serverName: string;
  runtime: ServerRuntime | 'system';
  level: LogLevel;
  message: string;
  source: 'server' | 'system';
  commitHash?: string | null;
  branch?: string | null;
}

export interface HostMetricsSnapshot {
  timestamp: string;
  cpuPercent: number;
  cpuCores: number;
  ramUsedMb: number;
  ramTotalMb: number;
  ramPercent: number;
  diskUsedGb: number;
  diskTotalGb: number;
  diskPercent: number;
  loadAvg: [number, number, number] | null;
  uptimeSeconds: number;
  networkRxKbps: number;
  networkTxKbps: number;
  platform: string;
  arch: string;
  hostname: string;
  osRelease: string;
  nodeVersion: string;
  pythonVersion: string | null;
}

export interface ProcessInfo {
  pid: number;
  ppid: number;
  name: string;
  user: string;
  cpuPercent: number | null;
  ramMb: number | null;
  state: string;
  command: string;
  isProtected: boolean;
  managedServerId: string | null;
  aiRuntime?: 'ollama' | 'llama-cpp' | null;
  gpuVramMb?: number | null;
}

export interface GpuDeviceInfo {
  index: number;
  name: string;
  vramUsedMb: number | null;
  vramTotalMb: number | null;
  utilizationPercent: number | null;
  source: 'nvidia-smi' | 'rocm-smi';
}

export interface AiLoadedModelInfo {
  name: string;
  sizeTotalMb: number | null;
  sizeVramMb: number | null;
  gpuSharePercent: number | null;
}

export interface AiVramAlert {
  level: 'none' | 'warning' | 'critical';
  percent: number | null;
  thresholdPercent: number;
  message: string;
}

export interface AiRuntimeTelemetry {
  id: 'ollama' | 'llama-cpp';
  label: string;
  reachable: boolean;
  endpoint: string;
  processCount: number;
  pids: number[];
  cpuPercent: number | null;
  ramMb: number | null;
  vramUsedMb: number | null;
  vramTotalMb: number | null;
  vramSource: 'nvidia-smi' | 'ollama-api' | 'unavailable';
  loadedModels: AiLoadedModelInfo[];
  note: string | null;
  vramAlert?: AiVramAlert;
  recentOomWarning?: string | null;
}

export interface AiProcessTelemetryResponse {
  sampledAt: string;
  gpuAvailable: boolean;
  gpuSource: 'nvidia-smi' | 'rocm-smi' | 'none';
  gpus: GpuDeviceInfo[];
  totalVramUsedMb: number | null;
  totalVramMb: number | null;
  vramWarnThresholdPercent?: number;
  vramCriticalThresholdPercent?: number;
  ollama: AiRuntimeTelemetry;
  llamaCpp: AiRuntimeTelemetry;
}

export interface PortInfo {
  port: number;
  protocol: 'TCP' | 'UDP';
  address: string;
  state: string;
  pid: number | null;
  processName: string;
  conflictServerIds: string[];
  hasConflict: boolean;
}

export interface FileEntry {
  name: string;
  path: string;
  relativePath: string;
  isDir: boolean;
  size: number;
  modifiedAt: string;
  permissions: string;
  extension: string;
}

export type RemoteServerMode = 'ssh' | 'agent';

export interface RemoteServer {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  keyPath: string;
  osLabel: string;
  status: 'online' | 'offline' | 'unknown';
  latencyMs: number | null;
  lastCheckedAt: string | null;
  tags: string[];
  notes: string;
  mode?: RemoteServerMode;
  agentUrl?: string;
  hasAgentToken?: boolean;
  agentToken?: string;
  agentVersion?: string | null;
  agentRssBytes?: number | null;
  agentRuntime?: string | null;
}

export interface RemoteAgentTargetInfo {
  id: 'linux-x64' | 'python' | 'c-source';
  label: string;
  filename: string;
  sizeBytes: number;
  ramEstimate: string;
  platform: string;
  downloadPath: string;
}

export interface RemoteAgentMeta {
  version: string;
  defaultPort: number;
  targets: RemoteAgentTargetInfo[];
}

export interface RemoteAgentProcess {
  pid: number;
  name: string;
  state: string;
  user: string;
  rssBytes: number;
  cpuPercent: number;
}

export interface RemoteAgentPort {
  port: number;
  address: string;
  protocol: string;
  pid: number;
  process: string;
}

export interface RemoteAgentSnapshot {
  collectedAt: string;
  hostname: string;
  os: string;
  kernel: string;
  arch: string;
  uptimeSec: number;
  loadAvg: [number, number, number];
  cpu: { cores: number; usagePercent: number };
  memory: { totalBytes: number; usedBytes: number; availableBytes: number; usagePercent: number };
  swap: { totalBytes: number; usedBytes: number; usagePercent: number };
  disk: { path: string; totalBytes: number; usedBytes: number; availableBytes: number; usagePercent: number };
  network: { rxBytes: number; txBytes: number };
  agent: {
    version: string;
    runtime: string;
    rssBytes: number;
    pid: number;
    port: number;
    os: string;
    arch: string;
  };
  processes: RemoteAgentProcess[];
  ports: RemoteAgentPort[];
  latencyMs?: number | null;
}

export interface SshConnectionLog {
  id: string;
  host: string;
  port: number;
  username: string;
  keyPath: string;
  status: 'verified' | 'connected' | 'failed';
  authMethod: 'key' | 'agent' | 'tcp-only';
  latencyMs: number | null;
  message: string;
  createdAt: string;
}

export interface SshVerifyResult {
  ok: boolean;
  reachable: boolean;
  authenticated: boolean;
  authMethod: 'key' | 'agent' | 'tcp-only';
  latencyMs: number | null;
  keyStatus: 'found' | 'missing' | 'not-provided' | 'blocked';
  banner?: string;
  error?: string;
  log: SshConnectionLog;
}

export interface EnvVariable {
  id: string;
  scope: string; // 'global' or serverId
  key: string;
  value: string;
  isSecret: boolean;
  updatedAt: string;
}

export type AlertSeverity = 'info' | 'warning' | 'critical';

export interface AlertItem {
  id: string;
  severity: AlertSeverity;
  source: string;
  title: string;
  message: string;
  createdAt: string;
  acknowledged: boolean;
}

export interface ActivityItem {
  id: string;
  type: 'start' | 'stop' | 'restart' | 'warning' | 'error' | 'config' | 'alert';
  title: string;
  detail: string;
  timestamp: string;
}

export type ThemeMode = 'true-black' | 'dark' | 'light' | 'system';
export type DensityMode = 'compact' | 'comfortable' | 'spacious';
export type MonoFontChoice = 'jetbrains' | 'ibm-plex' | 'fira-code';
export type WindowControlStyle = 'auto' | 'windows' | 'macos' | 'none';

export interface AppSettings {
  general: {
    startupRoute: RouteId;
    windowControls: WindowControlStyle;
    defaultProjectsPath: string;
    language: string;
    dateFormat: '24h' | '12h' | 'iso';
    autoRefreshMs: number;
    launchOnStartup: boolean;
    startMinimized: boolean;
    minimizeToTray: boolean;
    defaultBrowser: string;
    autoCheckUpdates: boolean;
    autoInstallUpdates: boolean;
  };
  appearance: {
    theme: ThemeMode;
    accentColor: string;
    density: DensityMode;
    fontSize: number;
    zoomPercent: number;
    monoFont: MonoFontChoice;
    sidebarWidth: 'compact' | 'default' | 'wide';
    reducedMotion: boolean;
    glassEffects: boolean;
    pinnedRoutes: RouteId[];
  };
  processManagement: {
    defaultAutoRestart: boolean;
    startupTimeoutMs: number;
    gracefulShutdownMs: number;
    restartDelayMs: number;
    maxRestartRetries: number;
    detectPortConflicts: boolean;
    respectDependencies: boolean;
    healthCheckIntervalMs: number;
    restoreSessionOnStart: boolean;
  };
  logs: {
    defaultLevel: LogLevel | 'ALL';
    maxBufferLines: number;
    retentionDays: number;
    timestampFormat: '24h' | 'iso' | 'relative';
    fontSize: number;
    autoScroll: boolean;
    lineWrap: boolean;
    ansiColors: boolean;
    redactSecrets: boolean;
    defaultExportFormat: 'txt' | 'json' | 'csv';
  };
  metrics: {
    samplingIntervalMs: number;
    historyWindowMinutes: number;
    chartRefreshMs: number;
    cpuWarningThreshold: number;
    ramWarningThreshold: number;
    backgroundMonitoring: boolean;
  };
  terminal: {
    defaultShell: string;
    fontFamily: MonoFontChoice;
    fontSize: number;
    cursorStyle: 'block' | 'underline' | 'bar';
    cursorBlink: boolean;
    scrollbackLines: number;
    copyOnSelect: boolean;
    terminalTheme: 'match-app' | 'obsidian' | 'solarized';
  };
  notifications: {
    desktopAlerts: boolean;
    crashAlerts: boolean;
    errorAlerts: boolean;
    thresholdAlerts: boolean;
    soundEnabled: boolean;
    doNotDisturb: boolean;
    cooldownSeconds: number;
    telegram: TelegramAlertConfig;
  };
  autoHealRules: AutoHealRule[];
  remoteAccess: {
    defaultPort: number;
    defaultUser: string;
    defaultKeyPath: string;
    timeoutMs: number;
    keepAliveSeconds: number;
    autoReconnect: boolean;
    strictHostKeyCheck: boolean;
  };
  storage: {
    dbPath: string;
    autoVacuum: boolean;
  };
  shortcuts: {
    commandPalette: string;
    quickSearch: string;
    toggleSidebar: string;
    newServer: string;
    openTerminal: string;
    openSettings: string;
  };
  integrations: {
    externalEditorCommand: string;
    gitIntegration: boolean;
    dockerIntegration: boolean;
    ollamaUrl: string;
    ollamaModel: string;
    llamaCppUrl?: string;
    ollamaLogPath?: string;
    llamaCppLogPath?: string;
    vramWarnThresholdPercent?: number;
    vramCriticalThresholdPercent?: number;
    webhookUrl: string;
  };
  developerMode: {
    enabled: boolean;
    preferNativeTauriBridge: boolean;
    showIpcDiagnostics: boolean;
    verboseBridgeLogging: boolean;
  };
  git: {
    defaultBranchName: string;
    defaultAuthorName: string;
    defaultAuthorEmail: string;
    autoFetchMinutes: number;
    stampLogsWithCommit: boolean;
    preCommitCommand: string;
  };
  apiClient: {
    timeoutMs: number;
    maxResponseBytes: number;
    followRedirects: boolean;
    saveHistory: boolean;
    redactSecretsInHistory: boolean;
  };
}

export interface StorageStats {
  dbPath: string;
  homeDir?: string;
  dataDir?: string;
  backupsDir?: string;
  updatesDir?: string;
  configSnapshotPath?: string;
  backupsCount?: number;
  dbSizeBytes: number;
  serversCount: number;
  groupsCount: number;
  remotesCount: number;
  envCount: number;
  alertsCount: number;
  metricsPointsCount: number;
  incidentsCount: number;
  apiCollectionsCount: number;
  webhooksCount: number;
}

export interface StorageBackupInfo {
  fileName: string;
  filePath: string;
  kind: 'db' | 'config';
  sizeBytes: number;
  createdAt: string;
}

export interface StorageBackupResult {
  ok: boolean;
  reason: string;
  backupDir: string;
  dbBackupPath: string | null;
  jsonBackupPath: string;
  configSnapshotPath: string;
  createdAt: string;
  sizeBytes: number;
}

export interface DownloadedInstallerResult {
  ok: boolean;
  version: string;
  fileName: string;
  filePath: string;
  sizeBytes: number;
  sha256: string;
  sha256Verified: boolean;
  downloadUrl: string;
  releaseUrl: string;
  alreadyCached?: boolean;
  backup: StorageBackupResult;
}

export interface ReleaseAssetInfo {
  name: string;
  sizeBytes: number;
  downloadUrl: string;
  platform: 'windows' | 'macos' | 'linux' | 'other';
  arch: 'arm64' | 'x64' | 'universal' | null;
  kind: 'installer' | 'archive' | 'checksum' | 'other';
  recommended: boolean;
  downloaded: boolean;
  localPath: string | null;
  localSizeBytes: number | null;
}

export interface ReleaseAssetsResponse {
  ok: boolean;
  version: string | null;
  releaseUrl: string;
  publishedAt: string | null;
  notes: string;
  hostPlatform: string;
  hostArch: string;
  updatesDir: string;
  recommendedAssetName: string | null;
  hasChecksumFile: boolean;
  assets: ReleaseAssetInfo[];
  error?: string;
}

export interface InstallerDownloadProgress {
  phase: 'resolving' | 'backup' | 'downloading' | 'verifying' | 'ready' | 'error';
  fileName?: string;
  downloaded: number;
  total: number | null;
  percent: number | null;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  message?: string;
}

export interface McpPermissions {
  readTelemetry: boolean;
  manageServers: boolean;
  manageFiles: boolean;
  runShell: boolean;
  manageRemotesAndEnv: boolean;
  manageSettings: boolean;
}

export interface McpConfig {
  enabled: boolean;
  requireAuth: boolean;
  token: string;
  permissions: McpPermissions;
  updatedAt: string;
}

export interface McpToolSummary {
  name: string;
  category: string;
  permission: keyof McpPermissions;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpLogEntry {
  id: string;
  timestamp: string;
  clientName: string;
  method: string;
  toolName: string | null;
  status: 'ok' | 'error' | 'denied';
  durationMs: number;
  summary: string;
}

// Git Manager Types
export interface GitRepoSummary {
  relativePath: string;
  name: string;
  branch: string;
  commitHash: string;
  shortHash: string;
  dirtyCount: number;
  ahead: number;
  behind: number;
  remoteUrl: string | null;
  linkedServerIds: string[];
}

export interface GitFileChange {
  path: string;
  indexStatus: string;
  worktreeStatus: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  conflicted: boolean;
}

export interface GitStatusResult {
  repoPath: string;
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  commitHash: string;
  shortHash: string;
  commitMessage: string;
  changes: GitFileChange[];
  stagedCount: number;
  unstagedCount: number;
  untrackedCount: number;
  conflictedCount: number;
}

export interface GitBranch {
  name: string;
  isCurrent: boolean;
  isRemote: boolean;
  commitHash: string;
  subject: string;
  upstream: string | null;
}

export interface GitCommit {
  hash: string;
  shortHash: string;
  authorName: string;
  authorEmail: string;
  date: string;
  subject: string;
  refs: string[];
}

export interface GitStashEntry {
  index: number;
  ref: string;
  branch: string;
  message: string;
  date: string;
}

export interface GitWorktree {
  path: string;
  relativePath: string;
  branch: string;
  commitHash: string;
  isMain: boolean;
  bare: boolean;
  linkedServerId: string | null;
  linkedServerPort: number | null;
}

export interface GitTag {
  name: string;
  commitHash: string;
  date: string;
  subject: string;
}

export interface GitRemote {
  name: string;
  fetchUrl: string;
  pushUrl: string;
}

export interface GitBlameLine {
  lineNumber: number;
  commitHash: string;
  author: string;
  date: string;
  content: string;
}

export interface ServerRepoLink {
  serverId: string;
  repoPath: string;
  restartOnPull: boolean;
  lastPulledCommit: string | null;
  updatedAt: string;
}

// Server Doctor & Incident Timeline Types
export type DoctorSeverity = 'ok' | 'info' | 'warning' | 'critical';

export interface DoctorFixAction {
  id: string;
  label: string;
  actionType: 'assign-free-port' | 'restart-server' | 'create-dir' | 'navigate';
  targetId?: string;
  targetRoute?: RouteId;
  suggestedValue?: string | number;
}

export interface DoctorCheckItem {
  id: string;
  category: 'runtime' | 'dependencies' | 'ports' | 'environment' | 'process' | 'git';
  severity: DoctorSeverity;
  serverId: string | null;
  serverName: string | null;
  title: string;
  detail: string;
  recommendation: string;
  fixAction: DoctorFixAction | null;
}

export interface DoctorReport {
  scannedAt: string;
  score: number;
  summary: {
    critical: number;
    warning: number;
    info: number;
    ok: number;
  };
  checks: DoctorCheckItem[];
}

export interface IncidentEvent {
  id: string;
  serverId: string | null;
  serverName: string;
  severity: AlertSeverity;
  type: 'crash' | 'launch-error' | 'high-cpu' | 'high-ram' | 'http-error' | 'restart' | 'manual';
  title: string;
  summary: string;
  exitCode: number | null;
  commitHash: string | null;
  branch: string | null;
  cpuPercent: number | null;
  ramMb: number | null;
  logExcerpt: string[];
  createdAt: string;
  resolved: boolean;
}

// API Client & Webhook Inspector Types
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';

export interface ApiKeyValueRow {
  id: string;
  key: string;
  value: string;
  enabled: boolean;
}

export interface ApiAuthConfig {
  type: 'none' | 'bearer' | 'basic' | 'apikey';
  bearerToken?: string;
  basicUsername?: string;
  basicPassword?: string;
  apiKeyName?: string;
  apiKeyValue?: string;
  apiKeyIn?: 'header' | 'query';
}

export interface ApiRequestDraft {
  name: string;
  method: HttpMethod;
  url: string;
  params: ApiKeyValueRow[];
  headers: ApiKeyValueRow[];
  bodyMode: 'none' | 'json' | 'raw' | 'form';
  bodyText: string;
  auth: ApiAuthConfig;
  envScope: string;
}

export interface ApiCollectionItem extends ApiRequestDraft {
  id: string;
  folder: string;
  createdAt: string;
  updatedAt: string;
}

export interface ApiResponseData {
  ok: boolean;
  status: number;
  statusText: string;
  latencyMs: number;
  sizeBytes: number;
  headers: Record<string, string>;
  body: string;
  isJson: boolean;
  resolvedUrl: string;
}

export interface ApiHistoryEntry {
  id: string;
  method: HttpMethod;
  url: string;
  status: number;
  latencyMs: number;
  sizeBytes: number;
  requestSnapshot: ApiRequestDraft;
  createdAt: string;
}

export interface WebhookEvent {
  id: string;
  channel: string;
  method: string;
  path: string;
  headers: Record<string, string>;
  query: Record<string, string>;
  body: string;
  contentType: string;
  remoteIp: string;
  receivedAt: string;
}

export type TelegramParseMode = 'HTML' | 'Markdown' | 'plain';

export interface TelegramAlertConfig {
  enabled: boolean;
  botToken: string;
  chatId: string;
  webhookUrl: string;
  parseMode: TelegramParseMode;
  notifyOnCrash: boolean;
  notifyOnThreshold: boolean;
  notifyOnAutoHeal: boolean;
  templates: {
    telemetryCritical: string;
    processCrash: string;
    autoHeal: string;
  };
}

export type AutoHealTrigger = 'crash' | 'high-cpu' | 'high-ram';
export type AutoHealAction = 'restart-server' | 'stop-server' | 'alert-only';

export interface AutoHealRule {
  id: string;
  name: string;
  enabled: boolean;
  serverId: string; // 'all' or ManagedServer.id
  trigger: AutoHealTrigger;
  thresholdPercent: number;
  cooldownSeconds: number;
  action: AutoHealAction;
  notifyTelegram: boolean;
  lastTriggeredAt?: string | null;
  triggerCount?: number;
}

export interface DockerContainerInfo {
  id: string;
  name: string;
  image: string;
  state: 'running' | 'exited' | 'paused' | 'restarting' | 'created' | 'dead' | string;
  status: string;
  ports: string;
  createdAt: string;
  composeProject: string | null;
  composeService: string | null;
}

export interface DockerImageInfo {
  id: string;
  repository: string;
  tag: string;
  size: string;
  createdSince: string;
}

export interface DockerComposeStack {
  project: string;
  runningCount: number;
  totalCount: number;
  containers: DockerContainerInfo[];
  composeFile: string | null;
}

export interface DockerOverview {
  available: boolean;
  daemonRunning: boolean;
  version: string | null;
  error?: string;
  containers: DockerContainerInfo[];
  images: DockerImageInfo[];
  stacks: DockerComposeStack[];
}

export type LocalAiLogsProvider = 'all' | 'ollama' | 'llama-cpp';

export interface LocalAiLogSourceStatus {
  id: 'ollama' | 'llama-cpp';
  label: string;
  reachable: boolean;
  endpoint: string;
  models: string[];
  error: string | null;
  logSourceType: 'file' | 'journalctl' | 'managed' | 'none';
  logPath: string | null;
  checkedPaths: string[];
  lineCount: number;
  note: string | null;
}

export interface LocalAiLogsResponse {
  provider: LocalAiLogsProvider;
  sources: {
    ollama: LocalAiLogSourceStatus;
    llamaCpp: LocalAiLogSourceStatus;
  };
  logs: LogEntry[];
  fetchedAt: string;
}
