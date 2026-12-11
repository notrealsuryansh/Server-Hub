import type { AppSettings, RouteId } from './types';

export const DEFAULT_ACCENT_COLOR = '#14B8A6';

export const ACCENT_SWATCHES = [
  { id: 'teal', name: 'Teal', value: '#14B8A6' },
  { id: 'sky', name: 'Sky', value: '#0EA5E9' },
  { id: 'indigo', name: 'Indigo', value: '#6366F1' },
  { id: 'violet', name: 'Violet', value: '#8B5CF6' },
  { id: 'emerald', name: 'Emerald', value: '#10B981' },
  { id: 'amber', name: 'Amber', value: '#F59E0B' },
  { id: 'rose', name: 'Rose', value: '#F43F5E' },
  { id: 'slate', name: 'Slate', value: '#94A3B8' },
];

export const DEFAULT_SETTINGS: AppSettings = {
  general: {
    startupRoute: 'dashboard',
    windowControls: 'macos',
    defaultProjectsPath: '.',
    language: 'en-US',
    dateFormat: '24h',
    autoRefreshMs: 2000,
    launchOnStartup: false,
    startMinimized: false,
    minimizeToTray: true,
    defaultBrowser: 'system',
  },
  appearance: {
    theme: 'true-black',
    accentColor: DEFAULT_ACCENT_COLOR,
    density: 'comfortable',
    fontSize: 14,
    monoFont: 'jetbrains',
    sidebarWidth: 'default',
    reducedMotion: false,
    glassEffects: true,
  },
  processManagement: {
    defaultAutoRestart: true,
    startupTimeoutMs: 10000,
    gracefulShutdownMs: 5000,
    restartDelayMs: 1200,
    maxRestartRetries: 3,
    detectPortConflicts: true,
    respectDependencies: true,
    healthCheckIntervalMs: 15000,
    restoreSessionOnStart: true,
  },
  logs: {
    defaultLevel: 'ALL',
    maxBufferLines: 2000,
    retentionDays: 30,
    timestampFormat: '24h',
    fontSize: 13,
    autoScroll: true,
    lineWrap: false,
    ansiColors: true,
    redactSecrets: true,
    defaultExportFormat: 'txt',
  },
  metrics: {
    samplingIntervalMs: 2000,
    historyWindowMinutes: 60,
    chartRefreshMs: 2000,
    cpuWarningThreshold: 85,
    ramWarningThreshold: 85,
    backgroundMonitoring: true,
  },
  terminal: {
    defaultShell: '/bin/bash',
    fontFamily: 'jetbrains',
    fontSize: 13,
    cursorStyle: 'block',
    cursorBlink: true,
    scrollbackLines: 1500,
    copyOnSelect: true,
    terminalTheme: 'match-app',
  },
  notifications: {
    desktopAlerts: true,
    crashAlerts: true,
    errorAlerts: false,
    thresholdAlerts: true,
    soundEnabled: false,
    doNotDisturb: false,
    cooldownSeconds: 60,
  },
  remoteAccess: {
    defaultPort: 22,
    defaultUser: 'ubuntu',
    defaultKeyPath: '~/.ssh/id_ed25519',
    timeoutMs: 4000,
    keepAliveSeconds: 30,
    autoReconnect: true,
    strictHostKeyCheck: true,
  },
  storage: {
    dbPath: './data/serverhub.db',
    autoVacuum: true,
  },
  shortcuts: {
    commandPalette: 'Ctrl+K',
    quickSearch: 'Ctrl+F',
    toggleSidebar: 'Ctrl+B',
    newServer: 'Ctrl+N',
    openTerminal: 'Ctrl+`',
    openSettings: 'Ctrl+,',
  },
  integrations: {
    externalEditorCommand: 'code',
    gitIntegration: true,
    dockerIntegration: true,
    ollamaUrl: 'http://127.0.0.1:11434',
    ollamaModel: 'llama3.2',
    webhookUrl: '',
  },
};

export const ROUTE_TITLES: Record<RouteId, { title: string; subtitle: string }> = {
  dashboard: {
    title: 'Dashboard',
    subtitle: 'Operational overview of host telemetry, configured servers, and live activity.',
  },
  servers: {
    title: 'Servers',
    subtitle: 'Configure, launch, inspect, and monitor local runtime services.',
  },
  groups: {
    title: 'Groups',
    subtitle: 'Organize multi-service stacks with startup order and bulk controls.',
  },
  logs: {
    title: 'Logs',
    subtitle: 'Real-time structured log stream with regex filtering and export.',
  },
  metrics: {
    title: 'Metrics',
    subtitle: 'System and process telemetry charts across configurable time windows.',
  },
  processes: {
    title: 'Processes',
    subtitle: 'Live operating system process explorer with hierarchy and safe termination.',
  },
  ports: {
    title: 'Ports',
    subtitle: 'Active listening sockets, protocols, owning processes, and port conflicts.',
  },
  files: {
    title: 'Files',
    subtitle: 'Workspace-scoped directory tree, previews, and quick file operations.',
  },
  terminal: {
    title: 'Terminal',
    subtitle: 'Interactive shell workspace with tabs, split panes, and configurable fonts.',
  },
  remote: {
    title: 'Remote Servers',
    subtitle: 'SSH host profiles, TCP reachability diagnostics, and connection inventory.',
  },
  environments: {
    title: 'Environments',
    subtitle: 'Manage global and per-server environment variables and masked secrets.',
  },
  alerts: {
    title: 'Alerts',
    subtitle: 'Threshold warnings, crash notifications, and acknowledgement history.',
  },
  mcp: {
    title: 'MCP Server',
    subtitle: 'Model Context Protocol gateway so AI agents can inspect telemetry, control servers, edit files, and run commands.',
  },
  settings: {
    title: 'Settings',
    subtitle: 'Configure ServerHub behavior, appearance, process rules, and storage.',
  },
};
