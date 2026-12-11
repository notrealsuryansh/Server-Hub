export type RouteId =
  | 'dashboard'
  | 'servers'
  | 'groups'
  | 'logs'
  | 'metrics'
  | 'processes'
  | 'ports'
  | 'files'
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
  | 'redis'
  | 'postgres'
  | 'mysql'
  | 'nginx'
  | 'powershell'
  | 'bash'
  | 'docker'
  | 'custom';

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
  loadAvg: [number, number, number];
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
  cpuPercent: number;
  ramMb: number;
  state: string;
  command: string;
  isProtected: boolean;
  managedServerId: string | null;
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
  };
  appearance: {
    theme: ThemeMode;
    accentColor: string;
    density: DensityMode;
    fontSize: number;
    monoFont: MonoFontChoice;
    sidebarWidth: 'compact' | 'default' | 'wide';
    reducedMotion: boolean;
    glassEffects: boolean;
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
  };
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
    webhookUrl: string;
  };
}

export interface StorageStats {
  dbPath: string;
  dbSizeBytes: number;
  serversCount: number;
  groupsCount: number;
  remotesCount: number;
  envCount: number;
  alertsCount: number;
  metricsPointsCount: number;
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

