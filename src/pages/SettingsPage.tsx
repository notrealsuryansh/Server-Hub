import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Bot,
  Check,
  Code2,
  Cpu,
  Database,
  Download,
  ExternalLink,
  FolderOpen,
  GitBranch,
  Globe,
  Info,
  Keyboard,
  Palette,
  Plug,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Send,
  SlidersHorizontal,
  Terminal,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { ACCENT_SWATCHES, DEFAULT_SETTINGS } from '../shared/defaults';
import type {
  AppSettings,
  DensityMode,
  LogLevel,
  MonoFontChoice,
  RouteId,
  ThemeMode,
  WindowControlStyle,
} from '../shared/types';
import { api } from '../lib/api';
import { downloadTextFile, formatBytes } from '../lib/format';
import {
  GITHUB_RELEASES_URL,
  getBridgeDiagnostics,
  getDesktopBridgeInfo,
  isTauriRuntime,
  openServerHubHome,
  pingDesktopBridge,
  type BridgeDiagnosticEntry,
  type TauriRuntimeInfo,
} from '../lib/tauriBridge';
import { useServerHub } from '../context/ServerHubContext';
import { Button, Input, ListRowsSkeleton, Select, SettingsRow, Skeleton, Switch } from '../components/ui/Primitives';
import { useToast } from '../components/ui/Toast';

type SettingsCategory =
  | 'general'
  | 'appearance'
  | 'process'
  | 'logs'
  | 'metrics'
  | 'terminal'
  | 'notifications'
  | 'remote'
  | 'git'
  | 'api-client'
  | 'storage'
  | 'shortcuts'
  | 'integrations'
  | 'developer'
  | 'about';

const CATEGORIES: Array<{ id: SettingsCategory; label: string; icon: typeof SlidersHorizontal }> = [
  { id: 'general', label: 'General', icon: SlidersHorizontal },
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'process', label: 'Process Management', icon: Cpu },
  { id: 'logs', label: 'Logs', icon: ScrollText },
  { id: 'metrics', label: 'Metrics', icon: Activity },
  { id: 'terminal', label: 'Terminal', icon: Terminal },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'remote', label: 'Remote Access', icon: Globe },
  { id: 'git', label: 'Git Manager', icon: GitBranch },
  { id: 'api-client', label: 'API Client', icon: Send },
  { id: 'storage', label: 'Storage & Database', icon: Database },
  { id: 'shortcuts', label: 'Keyboard Shortcuts', icon: Keyboard },
  { id: 'integrations', label: 'Integrations', icon: Plug },
  { id: 'developer', label: 'Developer Mode', icon: Code2 },
  { id: 'about', label: 'About', icon: Info },
];

export function SettingsPage() {
  const {
    settings,
    storage,
    metrics,
    detectedRuntimes,
    updateSettings,
    setUiZoom,
    resetSettings,
    refreshAll,
    refreshRuntimes,
    setRoute,
    setImportConfigModalOpen,
    updaterConfigured,
    updateStatus,
    checkingUpdate,
    installingUpdate,
    downloadingInstaller,
    downloadedInstaller,
    updateProgress,
    backups,
    loadBackups,
    createManualBackup,
    checkUpdates,
    openUpdateWizard,
    startInAppUpdate,
    downloadInstallerWithBackup,
    runDownloadedInstaller,
  } = useServerHub();
  const { pushToast } = useToast();
  const [category, setCategory] = useState<SettingsCategory>('general');
  const [busyStorage, setBusyStorage] = useState(false);
  const [testingOllama, setTestingOllama] = useState(false);
  const [ollamaInfo, setOllamaInfo] = useState<{ reachable: boolean; models: string[]; error?: string } | null>(null);
  const [testingLlama, setTestingLlama] = useState(false);
  const [llamaInfo, setLlamaInfo] = useState<{ reachable: boolean; models: string[]; error?: string } | null>(null);
  const [scanningRuntimes, setScanningRuntimes] = useState(false);
  const [bridgeInfo, setBridgeInfo] = useState<TauriRuntimeInfo | null>(null);
  const [bridgeLogs, setBridgeLogs] = useState<BridgeDiagnosticEntry[]>([]);
  const [pingingBridge, setPingingBridge] = useState(false);
  const [runtimeArch, setRuntimeArch] = useState<Awaited<ReturnType<typeof api.getRuntimeArchitecture>> | null>(null);
  const [loadingArch, setLoadingArch] = useState(false);
  const [creatingBackup, setCreatingBackup] = useState(false);

  const loadDeveloperTelemetry = async (refresh = false) => {
    setLoadingArch(true);
    try {
      const [info, arch] = await Promise.all([
        getDesktopBridgeInfo(),
        api.getRuntimeArchitecture(refresh),
      ]);
      setBridgeInfo(info);
      setBridgeLogs(getBridgeDiagnostics());
      setRuntimeArch(arch);
    } finally {
      setLoadingArch(false);
    }
  };

  useEffect(() => {
    if (category === 'developer') {
      void loadDeveloperTelemetry(false);
    }
    if (category === 'about') {
      void loadBackups();
    }
  }, [category, loadBackups, settings.developerMode.preferNativeTauriBridge]);

  const handleBackupNow = async () => {
    setCreatingBackup(true);
    try {
      const backup = await createManualBackup();
      await refreshAll();
      if (backup) {
        pushToast('success', 'Backup saved to ~/.serverhub/backups', `${formatBytes(backup.sizeBytes)} snapshot created`);
      }
    } catch (err) {
      pushToast('error', 'Backup failed', err instanceof Error ? err.message : 'Unable to save backup.');
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleOpenHomeFolder = async () => {
    const res = await openServerHubHome();
    if (!res.ok) {
      pushToast('info', 'Persistent Folder', storage?.homeDir || '~/.serverhub');
    }
  };

  const handleCheckForUpdates = async () => {
    await checkUpdates(false);
  };

  const handleInstallUpdate = async () => {
    await startInAppUpdate();
  };

  const handleDownloadInstaller = async () => {
    openUpdateWizard();
    await downloadInstallerWithBackup();
  };

  const handleRunInstaller = async () => {
    await runDownloadedInstaller();
  };

  const handlePingBridge = async () => {
    setPingingBridge(true);
    try {
      const res = await pingDesktopBridge();
      setBridgeLogs(getBridgeDiagnostics());
      pushToast(
        res.ok ? 'success' : 'warning',
        `IPC Bridge (${res.transport})`,
        `${res.detail} (${res.latencyMs} ms)`
      );
    } finally {
      setPingingBridge(false);
    }
  };

  const patchSection = <K extends keyof AppSettings>(section: K, patch: Partial<AppSettings[K]>) => {
    const next: AppSettings = {
      ...settings,
      [section]: {
        ...settings[section],
        ...patch,
      },
    };
    updateSettings(next, true);
  };

  const resetAppearance = () => {
    updateSettings({ ...settings, appearance: { ...DEFAULT_SETTINGS.appearance } }, true);
    pushToast('info', 'Appearance reset to True Black defaults');
  };

  const resetShortcuts = () => {
    updateSettings({ ...settings, shortcuts: { ...DEFAULT_SETTINGS.shortcuts } }, true);
    pushToast('info', 'Keyboard shortcuts reset to defaults');
  };

  const shortcutConflicts = useMemo(() => {
    const entries = Object.entries(settings.shortcuts);
    const seen = new Map<string, string[]>();
    for (const [k, binding] of entries) {
      const normalized = binding.trim().toLowerCase();
      if (!normalized) continue;
      const list = seen.get(normalized) || [];
      list.push(k);
      seen.set(normalized, list);
    }
    return Array.from(seen.entries()).filter(([, keys]) => keys.length > 1);
  }, [settings.shortcuts]);

  const handleExportConfig = async () => {
    const cfg = await api.exportConfig();
    downloadTextFile(
      `serverhub-backup-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(cfg, null, 2),
      'application/json'
    );
    pushToast('success', 'Configuration exported');
  };

  const handleVacuum = async () => {
    setBusyStorage(true);
    try {
      await api.vacuumStorage();
      await refreshAll();
      pushToast('success', 'Database compacted');
    } finally {
      setBusyStorage(false);
    }
  };

  const handlePurgeTelemetry = async () => {
    setBusyStorage(true);
    try {
      await api.purgeTelemetry();
      await refreshAll();
      pushToast('info', 'Cleared historical telemetry and acknowledged alerts');
    } finally {
      setBusyStorage(false);
    }
  };

  const handleTestOllama = async () => {
    setTestingOllama(true);
    try {
      const status = await api.getOllamaStatus();
      setOllamaInfo({ reachable: status.reachable, models: status.models, error: status.error });
      if (status.reachable) {
        pushToast('success', 'Ollama connected', `${status.models.length} model(s) discovered`);
      } else {
        pushToast('warning', 'Ollama offline', status.error || 'Daemon unreachable');
      }
    } finally {
      setTestingOllama(false);
    }
  };

  const handleTestLlama = async () => {
    setTestingLlama(true);
    try {
      const status = await api.getLlamaStatus();
      setLlamaInfo({ reachable: status.reachable, models: status.models, error: status.error });
      if (status.reachable) {
        pushToast('success', 'llama.cpp connected', `${status.models.length} model(s) reported`);
      } else {
        pushToast('warning', 'llama.cpp offline', status.error || 'Endpoint unreachable');
      }
    } finally {
      setTestingLlama(false);
    }
  };

  const handleScanRuntimes = async () => {
    setScanningRuntimes(true);
    try {
      await refreshRuntimes();
      pushToast('success', 'Runtime detection completed');
    } finally {
      setScanningRuntimes(false);
    }
  };

  const handleExportDiagnostics = () => {
    const report = {
      generatedAt: new Date().toISOString(),
      host: metrics,
      storage,
      runtimes: detectedRuntimes,
      appearance: settings.appearance,
    };
    downloadTextFile(
      `serverhub-diagnostics-${Date.now()}.json`,
      JSON.stringify(report, null, 2),
      'application/json'
    );
    pushToast('success', 'Diagnostic report downloaded');
  };

  const renderThemeCard = (
    id: ThemeMode,
    title: string,
    desc: string,
    previewBg: string,
    previewCard: string,
    previewText: string
  ) => {
    const active = settings.appearance.theme === id;
    return (
      <button
        key={id}
        type="button"
        onClick={() => patchSection('appearance', { theme: id })}
        className={`apple-btn rounded-2xl border p-3 text-left cursor-pointer ${
          active
            ? 'liquid-glass-active-pill border-accent/70 shadow-sm'
            : 'border-border-subtle bg-elevated/35 hover:border-border-strong'
        }`}
      >
        <div
          className="h-16 rounded-xl border border-black/15 p-2 flex flex-col justify-between mb-2.5"
          style={{ backgroundColor: previewBg }}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: settings.appearance.accentColor }} />
              <span className="h-1.5 w-8 rounded-sm opacity-60" style={{ backgroundColor: previewText }} />
            </div>
            {active && (
              <span className="w-4 h-4 rounded-full bg-accent text-[var(--accent-contrast)] flex items-center justify-center">
                <Check className="w-2.5 h-2.5 stroke-[3]" />
              </span>
            )}
          </div>
          <div className="rounded p-1.5 flex items-center justify-between" style={{ backgroundColor: previewCard }}>
            <span className="h-1.5 w-12 rounded-full opacity-50" style={{ backgroundColor: previewText }} />
            <span className="h-1.5 w-4 rounded-full" style={{ backgroundColor: settings.appearance.accentColor }} />
          </div>
        </div>
        <div className="text-[13px] font-medium text-primary">{title}</div>
        <div className="text-[12px] text-secondary mt-0.5">{desc}</div>
      </button>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="text-[14px] text-secondary mt-1">
            Configure ServerHub workspace behavior, appearance tokens, process lifecycle, logs, and integrations.
          </p>
        </div>
        <Button size="sm" variant="outline" icon={<RotateCcw className="w-3.5 h-3.5" />} onClick={resetSettings}>
          Reset All Defaults
        </Button>
      </div>

      <div className="rounded-2xl glass-card flex flex-col lg:flex-row items-stretch overflow-hidden w-full">
        {/* Secondary Settings Navigation (seamlessly integrated) */}
        <aside className="w-full lg:w-[228px] shrink-0 p-2.5 border-b lg:border-b-0 lg:border-r border-border-subtle bg-elevated/25">
          <nav aria-label="Settings Categories" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-0.5">
            {CATEGORIES.map((cat) => {
              const Icon = cat.icon;
              const active = category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategory(cat.id)}
                  className={`apple-btn flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] font-medium text-left cursor-pointer ${
                    active
                      ? 'liquid-glass-active-pill text-primary'
                      : 'apple-btn-ghost text-secondary hover:text-primary hover:bg-hover/60 border border-transparent'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-accent' : 'text-muted'}`} />
                  <span className="truncate">{cat.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Main Settings Workspace (full width, zero right/bottom dead gap) */}
        <div className="flex-1 min-w-0 p-4 sm:p-6 md:p-7">
          {category === 'general' && (
            <div>
              <h2 className="section-title">General</h2>
              <p className="text-[13px] text-secondary mt-1 pb-4 border-b border-border-subtle">
                Core application startup, platform window chrome, refresh cadence, and workspace defaults.
              </p>

              <SettingsRow
                label="Startup View"
                description="Page displayed automatically when opening ServerHub without a route hash."
              >
                <Select
                  ariaLabel="Startup View"
                  className="w-48"
                  value={settings.general.startupRoute}
                  onChange={(v) => patchSection('general', { startupRoute: v as RouteId })}
                  options={[
                    { value: 'dashboard', label: 'Dashboard' },
                    { value: 'servers', label: 'Servers' },
                    { value: 'groups', label: 'Groups' },
                    { value: 'logs', label: 'Logs' },
                    { value: 'metrics', label: 'Metrics' },
                    { value: 'git', label: 'Git Manager' },
                    { value: 'doctor', label: 'Server Doctor' },
                    { value: 'api-client', label: 'API Client' },
                    { value: 'terminal', label: 'Terminal' },
                    { value: 'mcp', label: 'MCP Server' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Title Bar Window Controls"
                description="Auto-detect OS controls or override between Windows/Linux, macOS traffic lights, or none."
              >
                <Select
                  ariaLabel="Title Bar Window Controls"
                  className="w-48"
                  value={settings.general.windowControls}
                  onChange={(v) => patchSection('general', { windowControls: v as WindowControlStyle })}
                  options={[
                    { value: 'auto', label: 'Auto-detect OS' },
                    { value: 'windows', label: 'Windows / Linux (Right)' },
                    { value: 'macos', label: 'macOS Traffic Lights (Left)' },
                    { value: 'none', label: 'Hidden (Clean Web Header)' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Default Projects Path"
                description="Default working directory pre-filled when registering new local servers."
              >
                <Input
                  aria-label="Default Projects Path"
                  mono
                  className="w-56"
                  value={settings.general.defaultProjectsPath}
                  onChange={(e) => patchSection('general', { defaultProjectsPath: e.target.value })}
                />
              </SettingsRow>

              <SettingsRow
                label="Interface Language"
                description="Display locale for timestamps and number formatting."
              >
                <Select
                  ariaLabel="Interface Language"
                  className="w-48"
                  value={settings.general.language}
                  onChange={(v) => patchSection('general', { language: v })}
                  options={[
                    { value: 'en-US', label: 'English (US)' },
                    { value: 'en-GB', label: 'English (UK)' },
                    { value: 'en-IN', label: 'English (India)' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Clock & Date Format"
                description="Preferred clock representation for activity and inspection rows."
              >
                <Select
                  ariaLabel="Date Format"
                  className="w-44"
                  value={settings.general.dateFormat}
                  onChange={(v) => patchSection('general', { dateFormat: v as AppSettings['general']['dateFormat'] })}
                  options={[
                    { value: '24h', label: '24-Hour' },
                    { value: '12h', label: '12-Hour (AM/PM)' },
                    { value: 'iso', label: 'ISO 8601' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Auto Refresh Interval"
                description="Polling frequency for secondary inspectors such as Processes and Ports."
              >
                <Select
                  ariaLabel="Auto Refresh Interval"
                  className="w-40"
                  value={String(settings.general.autoRefreshMs)}
                  onChange={(v) => patchSection('general', { autoRefreshMs: Number(v) })}
                  options={[
                    { value: '1000', label: '1 second' },
                    { value: '2000', label: '2 seconds' },
                    { value: '5000', label: '5 seconds' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Default Open Browser"
                description="Preferred browser target when opening HTTP server endpoints."
              >
                <Select
                  ariaLabel="Default Open Browser"
                  className="w-44"
                  value={settings.general.defaultBrowser}
                  onChange={(v) => patchSection('general', { defaultBrowser: v })}
                  options={[
                    { value: 'system', label: 'System Default' },
                    { value: 'chrome', label: 'Google Chrome' },
                    { value: 'firefox', label: 'Firefox' },
                    { value: 'edge', label: 'Microsoft Edge' },
                    { value: 'safari', label: 'Safari' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Launch on System Startup"
                description="Automatically register ServerHub session start when desktop host boots."
              >
                <Switch
                  checked={settings.general.launchOnStartup}
                  onChange={(v) => patchSection('general', { launchOnStartup: v })}
                  ariaLabel="Launch on system startup"
                />
              </SettingsRow>

              <SettingsRow
                label="Start Minimized"
                description="Launch quietly in the background without stealing window focus."
              >
                <Switch
                  checked={settings.general.startMinimized}
                  onChange={(v) => patchSection('general', { startMinimized: v })}
                  ariaLabel="Start minimized"
                />
              </SettingsRow>

              <SettingsRow
                label="Minimize to System Tray"
                description="Keep background server supervision running when the window closes."
              >
                <Switch
                  checked={settings.general.minimizeToTray}
                  onChange={(v) => patchSection('general', { minimizeToTray: v })}
                  ariaLabel="Minimize to tray"
                />
              </SettingsRow>
            </div>
          )}

          {category === 'appearance' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-border-subtle">
                <div>
                  <h2 className="section-title">Appearance</h2>
                  <p className="text-[13px] text-secondary mt-1">
                    Customize theme mode, accent swatch, layout density, sidebar width, typography, and motion.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  icon={<RotateCcw className="w-3.5 h-3.5" />}
                  onClick={resetAppearance}
                >
                  Reset Appearance
                </Button>
              </div>

              <div className="space-y-2.5">
                <div className="text-[14px] font-medium text-primary">Theme</div>
                <div className="grid grid-cols-1 min-[420px]:grid-cols-2 sm:grid-cols-4 gap-3">
                  {renderThemeCard('true-black', 'True Black', 'OLED #000000 canvas', '#000000', '#1C1C1E', '#F5F5F7')}
                  {renderThemeCard('dark', 'Dark', 'Graphite #0C0D10 canvas', '#0C0D10', '#202229', '#F5F5F7')}
                  {renderThemeCard('light', 'Light', 'Daylight #F2F2F7 canvas', '#F2F2F7', '#FFFFFF', '#1D1D1F')}
                  {renderThemeCard('system', 'System', 'Match OS preference', '#111113', '#27272A', '#F5F5F7')}
                </div>
              </div>

              <SettingsRow
                label="Accent Color"
                description="Primary highlight applied to active indicators, switches, and primary buttons."
              >
                <div className="flex flex-wrap items-center gap-2">
                  {ACCENT_SWATCHES.map((sw) => {
                    const active = settings.appearance.accentColor.toLowerCase() === sw.value.toLowerCase();
                    const lightFill = sw.id === 'teal' || sw.id === 'emerald' || sw.id === 'amber' || sw.id === 'slate';
                    return (
                      <button
                        key={sw.id}
                        type="button"
                        title={sw.name}
                        aria-label={`Accent ${sw.name}`}
                        onClick={() => patchSection('appearance', { accentColor: sw.value })}
                        className={`w-7 h-7 rounded-full flex items-center justify-center transition-[filter] hover:brightness-110 cursor-pointer ${
                          active ? 'ring-2 ring-primary ring-offset-2 ring-offset-surface' : ''
                        }`}
                        style={{ backgroundColor: sw.value }}
                      >
                        {active && (
                          <Check className={`w-3.5 h-3.5 stroke-[3] ${lightFill ? 'text-[#09090B]' : 'text-white'}`} />
                        )}
                      </button>
                    );
                  })}
                </div>
              </SettingsRow>

              <SettingsRow
                label="Interface Density"
                description="Controls table row height and panel spacing across all operational views."
              >
                <div className="apple-segment-group">
                  {(['compact', 'comfortable', 'spacious'] as DensityMode[]).map((d) => (
                    <button
                      key={d}
                      type="button"
                      data-active={settings.appearance.density === d}
                      onClick={() => patchSection('appearance', { density: d })}
                      className={`apple-segment-item px-3 py-1 text-[12px] font-medium capitalize cursor-pointer ${
                        settings.appearance.density === d
                          ? 'text-primary'
                          : 'text-secondary hover:text-primary'
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </SettingsRow>

              <SettingsRow
                label="Sidebar Width"
                description="Default expanded navigation rail width in desktop layouts."
              >
                <Select
                  ariaLabel="Sidebar Width"
                  className="w-44"
                  value={settings.appearance.sidebarWidth}
                  onChange={(v) =>
                    patchSection('appearance', { sidebarWidth: v as AppSettings['appearance']['sidebarWidth'] })
                  }
                  options={[
                    { value: 'compact', label: 'Compact (216px)' },
                    { value: 'default', label: 'Default (236px)' },
                    { value: 'wide', label: 'Wide (264px)' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Interface Font Size"
                description="Base UI typography scale (System SF Pro / Geist fallback)."
              >
                <Select
                  ariaLabel="Interface Font Size"
                  className="w-40"
                  value={String(settings.appearance.fontSize)}
                  onChange={(v) => patchSection('appearance', { fontSize: Number(v) })}
                  options={[
                    { value: '13', label: '13px (Compact)' },
                    { value: '14', label: '14px (Default)' },
                    { value: '15', label: '15px (Large)' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Interface Zoom"
                description="Smoothly scale the workspace canvas, typography, and panels (Ctrl+= / Ctrl+- / Ctrl+0)."
              >
                <div className="flex items-center gap-2">
                  <div className="apple-segment-group">
                    <Button
                      size="xs"
                      variant="ghost"
                      aria-label="Zoom out interface"
                      disabled={(settings.appearance.zoomPercent || 100) <= 80}
                      onClick={() => setUiZoom((settings.appearance.zoomPercent || 100) - 10)}
                      icon={<ZoomOut className="w-3.5 h-3.5" />}
                    />
                    <span className="px-2.5 text-[12px] font-mono tabular-nums font-semibold text-primary min-w-[48px] text-center">
                      {settings.appearance.zoomPercent || 100}%
                    </span>
                    <Button
                      size="xs"
                      variant="ghost"
                      aria-label="Zoom in interface"
                      disabled={(settings.appearance.zoomPercent || 100) >= 130}
                      onClick={() => setUiZoom((settings.appearance.zoomPercent || 100) + 10)}
                      icon={<ZoomIn className="w-3.5 h-3.5" />}
                    />
                  </div>
                  {(settings.appearance.zoomPercent || 100) !== 100 && (
                    <Button size="xs" variant="outline" onClick={() => setUiZoom(100)}>
                      Reset
                    </Button>
                  )}
                </div>
              </SettingsRow>

              <SettingsRow
                label="Terminal & Log Monospace Font"
                description="Bundled monospace typeface used for logs, terminal panes, commands, and paths."
              >
                <Select
                  ariaLabel="Monospace Font"
                  className="w-48"
                  value={settings.appearance.monoFont}
                  onChange={(v) => patchSection('appearance', { monoFont: v as MonoFontChoice })}
                  options={[
                    { value: 'jetbrains', label: 'JetBrains Mono' },
                    { value: 'ibm-plex', label: 'IBM Plex Mono' },
                    { value: 'fira-code', label: 'Fira Code' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Reduced Motion"
                description="Minimize CSS transitions and hover animations across the workspace."
              >
                <Switch
                  checked={settings.appearance.reducedMotion}
                  onChange={(v) => patchSection('appearance', { reducedMotion: v })}
                  ariaLabel="Reduced motion"
                />
              </SettingsRow>

              <SettingsRow
                label="Liquid Glass"
                description="Off by default. Enables GPU-accelerated clear liquid glass with real optical refraction and specular rim highlights."
              >
                <Switch
                  checked={settings.appearance.glassEffects}
                  onChange={(v) => patchSection('appearance', { glassEffects: v })}
                  ariaLabel="Liquid Glass"
                />
              </SettingsRow>

              <div className="rounded-xl border border-border-subtle bg-app p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-medium text-primary">Live Appearance Preview</span>
                  <div className="flex items-center gap-2.5 text-[12px] font-mono text-muted">
                    <span>{settings.appearance.theme}</span>
                    <span>{settings.appearance.density}</span>
                    <span>{settings.appearance.fontSize}px</span>
                    <span>{settings.appearance.zoomPercent || 100}%</span>
                  </div>
                </div>
                <div className="rounded-lg glass-card p-3.5 flex items-center justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="text-[14px] font-medium text-primary">Example Server Process</div>
                    <div className="flex flex-wrap items-center gap-3 text-[12px] font-mono text-secondary">
                      <span>node dist/server.js</span>
                      <span className="text-muted">Port 8080</span>
                      <span className="text-muted">14.2 ms</span>
                    </div>
                  </div>
                  <span className="px-3 py-1.5 rounded-xl bg-[var(--accent-fill)] text-[var(--accent-contrast)] text-[12px] font-medium shrink-0">
                    Primary Action
                  </span>
                </div>
              </div>
            </div>
          )}

          {category === 'process' && (
            <div>
              <h2 className="section-title">Process Management</h2>
              <p className="text-[13px] text-secondary mt-1 pb-4 border-b border-border-subtle">
                Lifecycle defaults for launching, stopping, health-probing, and auto-restarting managed servers.
              </p>

              <SettingsRow
                label="Auto-Restart by Default"
                description="Enable automatic restart on crash for newly created server configurations."
              >
                <Switch
                  checked={settings.processManagement.defaultAutoRestart}
                  onChange={(v) => patchSection('processManagement', { defaultAutoRestart: v })}
                  ariaLabel="Auto-restart by default"
                />
              </SettingsRow>

              <SettingsRow
                label="Respect Dependency Startup Order"
                description="Start databases and caches before dependent API/web servers during group actions."
              >
                <Switch
                  checked={settings.processManagement.respectDependencies}
                  onChange={(v) => patchSection('processManagement', { respectDependencies: v })}
                  ariaLabel="Respect dependency order"
                />
              </SettingsRow>

              <SettingsRow
                label="Session Recovery on Start"
                description="Automatically relaunch servers that were running before ServerHub shut down."
              >
                <Switch
                  checked={settings.processManagement.restoreSessionOnStart}
                  onChange={(v) => patchSection('processManagement', { restoreSessionOnStart: v })}
                  ariaLabel="Restore previous session on start"
                />
              </SettingsRow>

              <SettingsRow
                label="Startup Timeout"
                description="Maximum wait window when launching dependent servers sequentially."
              >
                <Select
                  ariaLabel="Startup Timeout"
                  className="w-40"
                  value={String(settings.processManagement.startupTimeoutMs)}
                  onChange={(v) => patchSection('processManagement', { startupTimeoutMs: Number(v) })}
                  options={[
                    { value: '5000', label: '5 seconds' },
                    { value: '10000', label: '10 seconds' },
                    { value: '20000', label: '20 seconds' },
                    { value: '30000', label: '30 seconds' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Graceful Shutdown Timeout"
                description="Time to wait after SIGTERM before forcing SIGKILL."
              >
                <Select
                  ariaLabel="Graceful Shutdown Timeout"
                  className="w-40"
                  value={String(settings.processManagement.gracefulShutdownMs)}
                  onChange={(v) => patchSection('processManagement', { gracefulShutdownMs: Number(v) })}
                  options={[
                    { value: '2000', label: '2 seconds' },
                    { value: '5000', label: '5 seconds' },
                    { value: '10000', label: '10 seconds' },
                    { value: '15000', label: '15 seconds' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Auto-Restart Delay"
                description="Cooldown delay before respawning a crashed process."
              >
                <Select
                  ariaLabel="Auto-Restart Delay"
                  className="w-40"
                  value={String(settings.processManagement.restartDelayMs)}
                  onChange={(v) => patchSection('processManagement', { restartDelayMs: Number(v) })}
                  options={[
                    { value: '500', label: '500 ms' },
                    { value: '1200', label: '1.2 seconds' },
                    { value: '3000', label: '3 seconds' },
                    { value: '5000', label: '5 seconds' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Maximum Restart Retries"
                description="Consecutive auto-restart attempts before marking a server as failed."
              >
                <Select
                  ariaLabel="Max Restart Retries"
                  className="w-36"
                  value={String(settings.processManagement.maxRestartRetries)}
                  onChange={(v) => patchSection('processManagement', { maxRestartRetries: Number(v) })}
                  options={[
                    { value: '1', label: '1 retry' },
                    { value: '3', label: '3 retries' },
                    { value: '5', label: '5 retries' },
                    { value: '10', label: '10 retries' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Health Check Interval"
                description="Periodic port/process verification cadence for running servers."
              >
                <Select
                  ariaLabel="Health Check Interval"
                  className="w-40"
                  value={String(settings.processManagement.healthCheckIntervalMs)}
                  onChange={(v) => patchSection('processManagement', { healthCheckIntervalMs: Number(v) })}
                  options={[
                    { value: '0', label: 'Manual only' },
                    { value: '15000', label: '15 seconds' },
                    { value: '30000', label: '30 seconds' },
                    { value: '60000', label: '60 seconds' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Port Conflict Detection"
                description="Highlight port collisions in the Ports inspector when multiple processes bind the same port."
              >
                <Switch
                  checked={settings.processManagement.detectPortConflicts}
                  onChange={(v) => patchSection('processManagement', { detectPortConflicts: v })}
                  ariaLabel="Port conflict detection"
                />
              </SettingsRow>
            </div>
          )}

          {category === 'logs' && (
            <div>
              <h2 className="section-title">Logs</h2>
              <p className="text-[13px] text-secondary mt-1 pb-4 border-b border-border-subtle">
                Configure log buffer capacity, ANSI rendering, formatting, export defaults, and secret redaction.
              </p>

              <SettingsRow
                label="Default Severity Filter"
                description="Initial log level filter activated when opening the Logs viewer."
              >
                <Select
                  ariaLabel="Default Severity Filter"
                  className="w-40"
                  value={settings.logs.defaultLevel}
                  onChange={(v) => patchSection('logs', { defaultLevel: v as LogLevel | 'ALL' })}
                  options={[
                    { value: 'ALL', label: 'All Levels' },
                    { value: 'INFO', label: 'INFO' },
                    { value: 'WARN', label: 'WARN' },
                    { value: 'ERROR', label: 'ERROR' },
                    { value: 'DEBUG', label: 'DEBUG' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="In-Memory Log Buffer Size"
                description="Maximum number of recent log lines retained per session."
              >
                <Select
                  ariaLabel="Log buffer size"
                  className="w-40"
                  value={String(settings.logs.maxBufferLines)}
                  onChange={(v) => patchSection('logs', { maxBufferLines: Number(v) })}
                  options={[
                    { value: '500', label: '500 lines' },
                    { value: '1000', label: '1,000 lines' },
                    { value: '2000', label: '2,000 lines' },
                    { value: '5000', label: '5,000 lines' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Log Retention Window"
                description="Retention policy for stored operational logs."
              >
                <Select
                  ariaLabel="Log retention"
                  className="w-40"
                  value={String(settings.logs.retentionDays)}
                  onChange={(v) => patchSection('logs', { retentionDays: Number(v) })}
                  options={[
                    { value: '7', label: '7 days' },
                    { value: '30', label: '30 days' },
                    { value: '90', label: '90 days' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Timestamp Format"
                description="Format rendered across Logs, Activity, and Alerts."
              >
                <Select
                  ariaLabel="Timestamp format"
                  className="w-44"
                  value={settings.logs.timestampFormat}
                  onChange={(v) =>
                    patchSection('logs', { timestampFormat: v as AppSettings['logs']['timestampFormat'] })
                  }
                  options={[
                    { value: '24h', label: '24-Hour (HH:MM:SS)' },
                    { value: 'iso', label: 'ISO 8601 UTC' },
                    { value: 'relative', label: 'Relative (2m ago)' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Log Font Size"
                description="Monospace text size inside the live Logs stream."
              >
                <Select
                  ariaLabel="Log Font Size"
                  className="w-36"
                  value={String(settings.logs.fontSize)}
                  onChange={(v) => patchSection('logs', { fontSize: Number(v) })}
                  options={[
                    { value: '12', label: '12px' },
                    { value: '13', label: '13px' },
                    { value: '14', label: '14px' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Default Export Format"
                description="Primary format triggered by the Export button in Logs."
              >
                <Select
                  ariaLabel="Default Export Format"
                  className="w-36"
                  value={settings.logs.defaultExportFormat}
                  onChange={(v) =>
                    patchSection('logs', { defaultExportFormat: v as AppSettings['logs']['defaultExportFormat'] })
                  }
                  options={[
                    { value: 'txt', label: 'Plain Text (.txt)' },
                    { value: 'json', label: 'JSON (.json)' },
                    { value: 'csv', label: 'CSV (.csv)' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow label="Auto-Scroll Live Logs" description="Automatically pin viewport to newest lines.">
                <Switch
                  checked={settings.logs.autoScroll}
                  onChange={(v) => patchSection('logs', { autoScroll: v })}
                  ariaLabel="Auto-scroll live logs"
                />
              </SettingsRow>

              <SettingsRow label="Wrap Long Lines" description="Wrap wide stack traces and JSON lines by default.">
                <Switch
                  checked={settings.logs.lineWrap}
                  onChange={(v) => patchSection('logs', { lineWrap: v })}
                  ariaLabel="Wrap long log lines"
                />
              </SettingsRow>

              <SettingsRow label="ANSI Color Rendering" description="Colorize terminal ANSI SGR sequences inside logs.">
                <Switch
                  checked={settings.logs.ansiColors}
                  onChange={(v) => patchSection('logs', { ansiColors: v })}
                  ariaLabel="ANSI color rendering"
                />
              </SettingsRow>

              <SettingsRow
                label="Redact Secret Environment Values"
                description="Automatically mask strings matching secret Environment Variables in captured logs."
              >
                <Switch
                  checked={settings.logs.redactSecrets}
                  onChange={(v) => patchSection('logs', { redactSecrets: v })}
                  ariaLabel="Redact secret environment values"
                />
              </SettingsRow>
            </div>
          )}

          {category === 'metrics' && (
            <div>
              <h2 className="section-title">Metrics</h2>
              <p className="text-[13px] text-secondary mt-1 pb-4 border-b border-border-subtle">
                Control host sampling cadence, telemetry history retention, and threshold warning triggers.
              </p>

              <SettingsRow
                label="Sampling Interval"
                description="How frequently host CPU, memory, and network telemetry are polled."
              >
                <Select
                  ariaLabel="Sampling Interval"
                  className="w-40"
                  value={String(settings.metrics.samplingIntervalMs)}
                  onChange={(v) => patchSection('metrics', { samplingIntervalMs: Number(v) })}
                  options={[
                    { value: '1000', label: '1 second' },
                    { value: '2000', label: '2 seconds' },
                    { value: '5000', label: '5 seconds' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="History Retention Window"
                description="How long time-series telemetry samples are queried for historical charts."
              >
                <Select
                  ariaLabel="History Window"
                  className="w-40"
                  value={String(settings.metrics.historyWindowMinutes)}
                  onChange={(v) => patchSection('metrics', { historyWindowMinutes: Number(v) })}
                  options={[
                    { value: '15', label: '15 minutes' },
                    { value: '60', label: '1 hour' },
                    { value: '180', label: '3 hours' },
                    { value: '360', label: '6 hours' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Chart Refresh Cadence"
                description="Preferred chart redraw cadence in Metrics view."
              >
                <Select
                  ariaLabel="Chart Refresh Cadence"
                  className="w-40"
                  value={String(settings.metrics.chartRefreshMs)}
                  onChange={(v) => patchSection('metrics', { chartRefreshMs: Number(v) })}
                  options={[
                    { value: '1000', label: '1 second' },
                    { value: '2000', label: '2 seconds' },
                    { value: '5000', label: '5 seconds' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Background Monitoring"
                description="Continue sampling host & process metrics while viewing other routes."
              >
                <Switch
                  checked={settings.metrics.backgroundMonitoring}
                  onChange={(v) => patchSection('metrics', { backgroundMonitoring: v })}
                  ariaLabel="Background monitoring"
                />
              </SettingsRow>

              <SettingsRow
                label="CPU Warning Threshold (%)"
                description="Trigger a host warning alert when CPU utilization meets or exceeds this value."
              >
                <Input
                  aria-label="CPU Warning Threshold (%)"
                  type="number"
                  mono
                  className="w-28"
                  min={10}
                  max={100}
                  value={settings.metrics.cpuWarningThreshold}
                  onChange={(e) =>
                    patchSection('metrics', { cpuWarningThreshold: Math.min(100, Math.max(10, Number(e.target.value) || 85)) })
                  }
                />
              </SettingsRow>

              <SettingsRow
                label="Memory Warning Threshold (%)"
                description="Trigger a host warning alert when RAM utilization meets or exceeds this value."
              >
                <Input
                  aria-label="Memory Warning Threshold (%)"
                  type="number"
                  mono
                  className="w-28"
                  min={10}
                  max={100}
                  value={settings.metrics.ramWarningThreshold}
                  onChange={(e) =>
                    patchSection('metrics', { ramWarningThreshold: Math.min(100, Math.max(10, Number(e.target.value) || 85)) })
                  }
                />
              </SettingsRow>
            </div>
          )}

          {category === 'terminal' && (
            <div>
              <h2 className="section-title">Terminal</h2>
              <p className="text-[13px] text-secondary mt-1 pb-4 border-b border-border-subtle">
                Configure interactive shell behavior, appearance theme, font size, and scrollback limits.
              </p>

              <SettingsRow label="Default Shell" description="Executable launched for new terminal tabs.">
                <Input
                  aria-label="Default Shell"
                  mono
                  className="w-48"
                  value={settings.terminal.defaultShell}
                  onChange={(e) => patchSection('terminal', { defaultShell: e.target.value })}
                />
              </SettingsRow>

              <SettingsRow label="Terminal Theme" description="Color scheme used for interactive terminal panes.">
                <Select
                  ariaLabel="Terminal Theme"
                  className="w-44"
                  value={settings.terminal.terminalTheme}
                  onChange={(v) =>
                    patchSection('terminal', { terminalTheme: v as AppSettings['terminal']['terminalTheme'] })
                  }
                  options={[
                    { value: 'match-app', label: 'Match App Theme' },
                    { value: 'obsidian', label: 'Obsidian True-Black' },
                    { value: 'solarized', label: 'Solarized Dark' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow label="Terminal Font Size" description="Text size inside interactive terminal panes.">
                <Select
                  ariaLabel="Terminal Font Size"
                  className="w-36"
                  value={String(settings.terminal.fontSize)}
                  onChange={(v) => patchSection('terminal', { fontSize: Number(v) })}
                  options={[
                    { value: '12', label: '12px' },
                    { value: '13', label: '13px' },
                    { value: '14', label: '14px' },
                    { value: '15', label: '15px' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow label="Cursor Style" description="Visual caret style for shell input.">
                <Select
                  ariaLabel="Cursor Style"
                  className="w-40"
                  value={settings.terminal.cursorStyle}
                  onChange={(v) =>
                    patchSection('terminal', { cursorStyle: v as AppSettings['terminal']['cursorStyle'] })
                  }
                  options={[
                    { value: 'block', label: 'Block' },
                    { value: 'underline', label: 'Underline' },
                    { value: 'bar', label: 'Bar' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow label="Cursor Blink" description="Animate terminal caret indicator.">
                <Switch
                  checked={settings.terminal.cursorBlink}
                  onChange={(v) => patchSection('terminal', { cursorBlink: v })}
                  ariaLabel="Terminal cursor blink"
                />
              </SettingsRow>

              <SettingsRow label="Scrollback Lines" description="Maximum output lines kept in each terminal pane.">
                <Select
                  ariaLabel="Scrollback Lines"
                  className="w-40"
                  value={String(settings.terminal.scrollbackLines)}
                  onChange={(v) => patchSection('terminal', { scrollbackLines: Number(v) })}
                  options={[
                    { value: '1000', label: '1,000 lines' },
                    { value: '1500', label: '1,500 lines' },
                    { value: '5000', label: '5,000 lines' },
                    { value: '10000', label: '10,000 lines' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Copy on Select"
                description="Automatically copy highlighted text inside terminal output to clipboard."
              >
                <Switch
                  checked={settings.terminal.copyOnSelect}
                  onChange={(v) => patchSection('terminal', { copyOnSelect: v })}
                  ariaLabel="Copy on select"
                />
              </SettingsRow>
            </div>
          )}

          {category === 'notifications' && (
            <div>
              <h2 className="section-title">Notifications</h2>
              <p className="text-[13px] text-secondary mt-1 pb-4 border-b border-border-subtle">
                Manage alert triggers, toast banners, sound cues, and alert cooldown intervals.
              </p>

              <SettingsRow label="In-App Toast Alerts" description="Show transient banners for operational events.">
                <Switch
                  checked={settings.notifications.desktopAlerts}
                  onChange={(v) => patchSection('notifications', { desktopAlerts: v })}
                  ariaLabel="In-app toast alerts"
                />
              </SettingsRow>

              <SettingsRow
                label="Process Crash Alerts"
                description="Record critical alerts whenever a managed server terminates unexpectedly."
              >
                <Switch
                  checked={settings.notifications.crashAlerts}
                  onChange={(v) => patchSection('notifications', { crashAlerts: v })}
                  ariaLabel="Process crash alerts"
                />
              </SettingsRow>

              <SettingsRow
                label="Runtime Error Alerts"
                description="Flag stderr bursts and runtime startup errors inside Alerts."
              >
                <Switch
                  checked={settings.notifications.errorAlerts}
                  onChange={(v) => patchSection('notifications', { errorAlerts: v })}
                  ariaLabel="Runtime error alerts"
                />
              </SettingsRow>

              <SettingsRow
                label="Resource Threshold Alerts"
                description="Emit warnings when host CPU or memory crosses configured limits."
              >
                <Switch
                  checked={settings.notifications.thresholdAlerts}
                  onChange={(v) => patchSection('notifications', { thresholdAlerts: v })}
                  ariaLabel="Resource threshold alerts"
                />
              </SettingsRow>

              <SettingsRow
                label="Alert Sound Cue"
                description="Play subtle chime on critical alerts when supported by the browser."
              >
                <Switch
                  checked={settings.notifications.soundEnabled}
                  onChange={(v) => patchSection('notifications', { soundEnabled: v })}
                  ariaLabel="Alert sound cue"
                />
              </SettingsRow>

              <SettingsRow
                label="Do Not Disturb"
                description="Suppress non-critical notification popups during deep work sessions."
              >
                <Switch
                  checked={settings.notifications.doNotDisturb}
                  onChange={(v) => patchSection('notifications', { doNotDisturb: v })}
                  ariaLabel="Do not disturb"
                />
              </SettingsRow>

              <SettingsRow
                label="Alert Cooldown (Seconds)"
                description="Minimum interval between repeated host threshold alerts."
              >
                <Input
                  aria-label="Alert Cooldown (Seconds)"
                  type="number"
                  mono
                  className="w-28"
                  value={settings.notifications.cooldownSeconds}
                  onChange={(e) =>
                    patchSection('notifications', { cooldownSeconds: Math.max(5, Number(e.target.value) || 60) })
                  }
                />
              </SettingsRow>

              <SettingsRow
                label="Telegram Bot (tg) Alerts"
                description={
                  settings.notifications.telegram.enabled && settings.notifications.telegram.chatId
                    ? `Enabled for Chat ID ${settings.notifications.telegram.chatId}`
                    : 'Send crash, threshold, and Auto-Heal alerts directly to Telegram.'
                }
              >
                <div className="flex items-center gap-2.5">
                  <Switch
                    checked={settings.notifications.telegram.enabled}
                    onChange={(v) =>
                      patchSection('notifications', {
                        telegram: { ...settings.notifications.telegram, enabled: v },
                      })
                    }
                    ariaLabel="Enable Telegram Bot alerts"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    icon={<Send className="w-3.5 h-3.5" />}
                    onClick={() => setRoute('alerts')}
                  >
                    Configure & Auto-Heal
                  </Button>
                </div>
              </SettingsRow>
            </div>
          )}

          {category === 'remote' && (
            <div>
              <h2 className="section-title">Remote Access</h2>
              <p className="text-[13px] text-secondary mt-1 pb-4 border-b border-border-subtle">
                Default SSH profile fields, keep-alive intervals, and TCP reachability probe timeouts.
              </p>

              <SettingsRow label="Default SSH Port" description="Port pre-filled when adding a remote server.">
                <Input
                  aria-label="Default SSH Port"
                  type="number"
                  mono
                  className="w-28"
                  value={settings.remoteAccess.defaultPort}
                  onChange={(e) => patchSection('remoteAccess', { defaultPort: Number(e.target.value) || 22 })}
                />
              </SettingsRow>

              <SettingsRow label="Default SSH Username" description="Default login user for new SSH entries.">
                <Input
                  aria-label="Default SSH Username"
                  mono
                  className="w-44"
                  value={settings.remoteAccess.defaultUser}
                  onChange={(e) => patchSection('remoteAccess', { defaultUser: e.target.value })}
                />
              </SettingsRow>

              <SettingsRow label="Default Private Key Path" description="Identity key path referenced in SSH snippets.">
                <Input
                  aria-label="Default Private Key Path"
                  mono
                  className="w-56"
                  value={settings.remoteAccess.defaultKeyPath}
                  onChange={(e) => patchSection('remoteAccess', { defaultKeyPath: e.target.value })}
                />
              </SettingsRow>

              <SettingsRow label="Probe Timeout (ms)" description="TCP socket connection timeout for host checks.">
                <Select
                  ariaLabel="Probe Timeout"
                  className="w-40"
                  value={String(settings.remoteAccess.timeoutMs)}
                  onChange={(v) => patchSection('remoteAccess', { timeoutMs: Number(v) })}
                  options={[
                    { value: '2000', label: '2,000 ms' },
                    { value: '4000', label: '4,000 ms' },
                    { value: '8000', label: '8,000 ms' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Keep-Alive Interval (Seconds)"
                description="Recommended ServerAliveInterval included in generated SSH command snippets."
              >
                <Input
                  aria-label="Keep-Alive Interval"
                  type="number"
                  mono
                  className="w-28"
                  value={settings.remoteAccess.keepAliveSeconds}
                  onChange={(e) =>
                    patchSection('remoteAccess', { keepAliveSeconds: Math.max(5, Number(e.target.value) || 30) })
                  }
                />
              </SettingsRow>

              <SettingsRow
                label="Auto-Reconnect Probes"
                description="Automatically re-check unreachable hosts when opening Remote Servers."
              >
                <Switch
                  checked={settings.remoteAccess.autoReconnect}
                  onChange={(v) => patchSection('remoteAccess', { autoReconnect: v })}
                  ariaLabel="Auto-reconnect probes"
                />
              </SettingsRow>

              <SettingsRow
                label="Strict Host Key Checking"
                description="Require known_hosts verification in generated SSH connection strings."
              >
                <Switch
                  checked={settings.remoteAccess.strictHostKeyCheck}
                  onChange={(v) => patchSection('remoteAccess', { strictHostKeyCheck: v })}
                  ariaLabel="Strict host key checking"
                />
              </SettingsRow>
            </div>
          )}

          {category === 'storage' && (
            <div className="space-y-5">
              <div className="pb-4 border-b border-border-subtle">
                <h2 className="section-title">Storage & Database</h2>
                <p className="text-[13px] text-secondary mt-1">
                  Local SQLite persistence stats, configuration backups, multi-server imports, and maintenance actions.
                </p>
              </div>

              <div className="grid grid-cols-1 min-[420px]:grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-lg border border-border-subtle bg-elevated/40 p-3">
                  <div className="text-[12px] text-muted">Database Size</div>
                  <div className="text-[16px] font-semibold font-mono tabular-nums text-primary mt-1">
                    {storage ? formatBytes(storage.dbSizeBytes) : '—'}
                  </div>
                </div>
                <div className="rounded-lg border border-border-subtle bg-elevated/40 p-3">
                  <div className="text-[12px] text-muted">Servers / Groups</div>
                  <div className="text-[16px] font-semibold font-mono tabular-nums text-primary mt-1">
                    {storage ? `${storage.serversCount} / ${storage.groupsCount}` : '—'}
                  </div>
                </div>
                <div className="rounded-lg border border-border-subtle bg-elevated/40 p-3">
                  <div className="text-[12px] text-muted">Remotes / Env Vars</div>
                  <div className="text-[16px] font-semibold font-mono tabular-nums text-primary mt-1">
                    {storage ? `${storage.remotesCount} / ${storage.envCount}` : '—'}
                  </div>
                </div>
                <div className="rounded-lg border border-border-subtle bg-elevated/40 p-3">
                  <div className="text-[12px] text-muted">Metric Samples</div>
                  <div className="text-[16px] font-semibold font-mono tabular-nums text-primary mt-1">
                    {storage ? storage.metricsPointsCount : '—'}
                  </div>
                </div>
              </div>

              <SettingsRow label="Database Location" description="Local SQLite file path on disk.">
                <code className="font-mono text-[12px] text-secondary px-2.5 py-1 rounded bg-elevated border border-border-subtle">
                  {storage?.dbPath || settings.storage.dbPath}
                </code>
              </SettingsRow>

              <SettingsRow
                label="Auto-Vacuum on Cleanup"
                description="Automatically reclaim unused SQLite pages after purging historical telemetry."
              >
                <Switch
                  checked={settings.storage.autoVacuum}
                  onChange={(v) => patchSection('storage', { autoVacuum: v })}
                  ariaLabel="Auto-vacuum on cleanup"
                />
              </SettingsRow>

              <SettingsRow
                label="Configuration Backup & Batch Import"
                description="Export backups, import package.json / docker-compose / JSON, or configure stacks at once."
              >
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    icon={<Upload className="w-3.5 h-3.5" />}
                    onClick={() => setImportConfigModalOpen(true)}
                  >
                    Import & Batch
                  </Button>
                  <Button size="sm" variant="primary" icon={<Download className="w-3.5 h-3.5" />} onClick={handleExportConfig}>
                    Export Backup
                  </Button>
                </div>
              </SettingsRow>

              <SettingsRow
                label="Database Maintenance"
                description="Compact SQLite storage or clear historical metrics and acknowledged alerts."
              >
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="secondary" loading={busyStorage} onClick={handleVacuum}>
                    Compact DB
                  </Button>
                  <Button size="sm" variant="danger" loading={busyStorage} onClick={handlePurgeTelemetry}>
                    Purge Telemetry
                  </Button>
                </div>
              </SettingsRow>
            </div>
          )}

          {category === 'shortcuts' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-border-subtle">
                <div>
                  <h2 className="section-title">Keyboard Shortcuts</h2>
                  <p className="text-[13px] text-secondary mt-1">
                    Global keybindings active across the ServerHub workspace.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  icon={<RotateCcw className="w-3.5 h-3.5" />}
                  onClick={resetShortcuts}
                >
                  Reset Shortcuts
                </Button>
              </div>

              {shortcutConflicts.length > 0 && (
                <div className="rounded-lg border border-warning/35 bg-warning/10 px-3.5 py-2.5 flex items-center gap-2 text-[12px] text-warning">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    Duplicate shortcut detected:{' '}
                    {shortcutConflicts.map(([bind, keys]) => `${bind} (${keys.join(', ')})`).join('; ')}
                  </span>
                </div>
              )}

              <div>
                {(
                  [
                    ['commandPalette', 'Open Command Palette', 'Quickly jump between views and trigger actions'],
                    ['toggleSidebar', 'Toggle Sidebar', 'Collapse or expand the left navigation rail'],
                    ['openSettings', 'Open Settings', 'Navigate directly to application settings'],
                    ['quickSearch', 'Focus View Filter', 'Jump to the active page search input'],
                    ['newServer', 'New Server Dialog', 'Open the server configuration modal'],
                    ['openTerminal', 'Open Terminal', 'Switch to interactive shell workspace'],
                  ] as Array<[keyof AppSettings['shortcuts'], string, string]>
                ).map(([key, label, desc]) => (
                  <SettingsRow key={key} label={label} description={desc}>
                    <Input
                      aria-label={label}
                      mono
                      className="w-32 text-center"
                      value={settings.shortcuts[key]}
                      onChange={(e) => patchSection('shortcuts', { [key]: e.target.value })}
                    />
                  </SettingsRow>
                ))}
              </div>
            </div>
          )}

          {category === 'integrations' && (
            <div>
              <h2 className="section-title">Integrations</h2>
              <p className="text-[13px] text-secondary mt-1 pb-4 border-b border-border-subtle">
                Connect local developer tools, Ollama AI log diagnostics, MCP control, and alert webhooks.
              </p>

              <SettingsRow
                label="External Editor Command"
                description="CLI command used when generating editor launch snippets in the Files view."
              >
                <Select
                  ariaLabel="External Editor"
                  className="w-44"
                  value={settings.integrations.externalEditorCommand}
                  onChange={(v) => patchSection('integrations', { externalEditorCommand: v })}
                  options={[
                    { value: 'code', label: 'VS Code (code)' },
                    { value: 'cursor', label: 'Cursor (cursor)' },
                    { value: 'zed', label: 'Zed (zed)' },
                    { value: 'vim', label: 'Vim (vim)' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Git Workspace Status"
                description="Display active branch and working tree status inside the Files explorer."
              >
                <Switch
                  checked={settings.integrations.gitIntegration}
                  onChange={(v) => patchSection('integrations', { gitIntegration: v })}
                  ariaLabel="Git workspace status"
                />
              </SettingsRow>

              <SettingsRow
                label="Docker Compose Import Support"
                description="Allow parsing docker-compose.yml service definitions in Import & Batch."
              >
                <Switch
                  checked={settings.integrations.dockerIntegration}
                  onChange={(v) => patchSection('integrations', { dockerIntegration: v })}
                  ariaLabel="Docker compose import support"
                />
              </SettingsRow>

              <SettingsRow
                label="Local Ollama Endpoint"
                description="Local HTTP URL used by the AI Log & Crash Analyzer in Logs."
              >
                <div className="flex items-center gap-2">
                  <Input
                    aria-label="Ollama Endpoint URL"
                    mono
                    className="w-56"
                    value={settings.integrations.ollamaUrl}
                    onChange={(e) => patchSection('integrations', { ollamaUrl: e.target.value })}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    loading={testingOllama}
                    onClick={handleTestOllama}
                  >
                    Test
                  </Button>
                </div>
              </SettingsRow>

              <SettingsRow
                label="Default Ollama Model"
                description={
                  ollamaInfo
                    ? ollamaInfo.reachable
                      ? `Connected: ${ollamaInfo.models.length} model(s) installed`
                      : `Offline: ${ollamaInfo.error || 'daemon not running'}`
                    : 'Preferred local model name for error & stacktrace explanation.'
                }
              >
                <Input
                  aria-label="Default Ollama Model"
                  mono
                  className="w-48"
                  placeholder="llama3.2"
                  value={settings.integrations.ollamaModel}
                  onChange={(e) => patchSection('integrations', { ollamaModel: e.target.value })}
                />
              </SettingsRow>

              <SettingsRow
                label="Local llama.cpp Endpoint"
                description={
                  llamaInfo
                    ? llamaInfo.reachable
                      ? `Connected: ${llamaInfo.models.length} model(s) loaded`
                      : `Offline: ${llamaInfo.error || 'llama-server not responding'}`
                    : 'HTTP endpoint for llama-server /health and /v1/models telemetry.'
                }
              >
                <div className="flex items-center gap-2">
                  <Input
                    aria-label="llama.cpp Endpoint URL"
                    mono
                    className="w-56"
                    placeholder="http://127.0.0.1:8080"
                    value={settings.integrations.llamaCppUrl ?? 'http://127.0.0.1:8080'}
                    onChange={(e) => patchSection('integrations', { llamaCppUrl: e.target.value })}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    loading={testingLlama}
                    onClick={handleTestLlama}
                  >
                    Test
                  </Button>
                </div>
              </SettingsRow>

              <SettingsRow
                label="Ollama Log File Override"
                description="Optional path to Ollama server.log (leave blank to auto-detect OS default or journalctl)."
              >
                <Input
                  aria-label="Ollama Log File Path"
                  mono
                  className="w-64"
                  placeholder="Auto-detect"
                  value={settings.integrations.ollamaLogPath ?? ''}
                  onChange={(e) => patchSection('integrations', { ollamaLogPath: e.target.value })}
                />
              </SettingsRow>

              <SettingsRow
                label="llama.cpp Log File Override"
                description="Optional path to llama-server log file (leave blank to scan ~/.serverhub/logs and workspace logs/)."
              >
                <Input
                  aria-label="llama.cpp Log File Path"
                  mono
                  className="w-64"
                  placeholder="Auto-detect"
                  value={settings.integrations.llamaCppLogPath ?? ''}
                  onChange={(e) => patchSection('integrations', { llamaCppLogPath: e.target.value })}
                />
              </SettingsRow>

              <SettingsRow
                label="AI VRAM Warning / Critical Thresholds"
                description="Trigger amber/rose warnings and deduplicated alerts when Ollama or llama.cpp GPU VRAM crosses these percentages."
              >
                <div className="flex items-center gap-2">
                  <Input
                    aria-label="VRAM Warning Threshold Percent"
                    type="number"
                    min={10}
                    max={99}
                    mono
                    className="w-20"
                    value={String(settings.integrations.vramWarnThresholdPercent ?? 80)}
                    onChange={(e) =>
                      patchSection('integrations', {
                        vramWarnThresholdPercent: Math.min(99, Math.max(10, Number(e.target.value) || 80)),
                      })
                    }
                  />
                  <span className="text-[12px] text-muted">% warn</span>
                  <Input
                    aria-label="VRAM Critical Threshold Percent"
                    type="number"
                    min={15}
                    max={100}
                    mono
                    className="w-20"
                    value={String(settings.integrations.vramCriticalThresholdPercent ?? 92)}
                    onChange={(e) =>
                      patchSection('integrations', {
                        vramCriticalThresholdPercent: Math.min(
                          100,
                          Math.max(15, Number(e.target.value) || 92)
                        ),
                      })
                    }
                  />
                  <span className="text-[12px] text-muted">% crit</span>
                </div>
              </SettingsRow>

              <SettingsRow
                label="MCP AI Agent Gateway"
                description="Manage Model Context Protocol Bearer token, scopes, tools, and live audit log."
              >
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Bot className="w-3.5 h-3.5" />}
                  onClick={() => setRoute('mcp')}
                >
                  Open MCP Server
                </Button>
              </SettingsRow>

              <SettingsRow
                label="Alert Webhook URL"
                description="Optional HTTPS endpoint for forwarding critical process crash alerts."
              >
                <Input
                  aria-label="Alert Webhook URL"
                  mono
                  className="w-64"
                  placeholder="https://hooks.example.com/..."
                  value={settings.integrations.webhookUrl}
                  onChange={(e) => patchSection('integrations', { webhookUrl: e.target.value })}
                />
              </SettingsRow>
            </div>
          )}

          {category === 'git' && (
            <div>
              <h2 className="section-title">Git Manager</h2>
              <p className="text-[13px] text-secondary mt-1 pb-4 border-b border-border-subtle">
                Default repository commit identity, branch conventions, log stamping, and pre-commit automation.
              </p>

              <SettingsRow
                label="Default Initial Branch"
                description="Branch name created when initializing new Git repositories from ServerHub."
              >
                <Input
                  aria-label="Default Branch Name"
                  mono
                  className="w-44"
                  value={settings.git.defaultBranchName}
                  onChange={(e) => patchSection('git', { defaultBranchName: e.target.value })}
                />
              </SettingsRow>

              <SettingsRow
                label="Default Author Name"
                description="Git commit author name applied when repository-local user.name is unset."
              >
                <Input
                  aria-label="Default Git Author Name"
                  className="w-56"
                  value={settings.git.defaultAuthorName}
                  onChange={(e) => patchSection('git', { defaultAuthorName: e.target.value })}
                />
              </SettingsRow>

              <SettingsRow
                label="Default Author Email"
                description="Git commit author email applied when repository-local user.email is unset."
              >
                <Input
                  aria-label="Default Git Author Email"
                  mono
                  className="w-60"
                  value={settings.git.defaultAuthorEmail}
                  onChange={(e) => patchSection('git', { defaultAuthorEmail: e.target.value })}
                />
              </SettingsRow>

              <SettingsRow
                label="Auto-Fetch Interval"
                description="Automatically fetch remote tracking branches on linked repositories."
              >
                <Select
                  ariaLabel="Auto-Fetch Interval"
                  className="w-44"
                  value={String(settings.git.autoFetchMinutes)}
                  onChange={(v) => patchSection('git', { autoFetchMinutes: Number(v) })}
                  options={[
                    { value: '0', label: 'Disabled (Manual)' },
                    { value: '5', label: 'Every 5 minutes' },
                    { value: '15', label: 'Every 15 minutes' },
                    { value: '30', label: 'Every 30 minutes' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Stamp Server Logs with Commit Hash"
                description="Attach the active repository HEAD short hash to stdout/stderr log entries for crash regression diffing."
              >
                <Switch
                  checked={settings.git.stampLogsWithCommit}
                  onChange={(v) => patchSection('git', { stampLogsWithCommit: v })}
                  ariaLabel="Stamp logs with commit hash"
                />
              </SettingsRow>

              <SettingsRow
                label="Pre-Commit Check Command"
                description="Optional shell command displayed as pre-flight verification before committing."
              >
                <Input
                  aria-label="Pre-Commit Command"
                  mono
                  className="w-60"
                  placeholder="npm run lint"
                  value={settings.git.preCommitCommand}
                  onChange={(e) => patchSection('git', { preCommitCommand: e.target.value })}
                />
              </SettingsRow>
            </div>
          )}

          {category === 'api-client' && (
            <div>
              <h2 className="section-title">API Client & Webhooks</h2>
              <p className="text-[13px] text-secondary mt-1 pb-4 border-b border-border-subtle">
                HTTP request timeouts, response payload caps, redirect behavior, and history redaction.
              </p>

              <SettingsRow
                label="Request Timeout"
                description="Maximum duration before outgoing API Client requests abort."
              >
                <Select
                  ariaLabel="API Request Timeout"
                  className="w-44"
                  value={String(settings.apiClient.timeoutMs)}
                  onChange={(v) => patchSection('apiClient', { timeoutMs: Number(v) })}
                  options={[
                    { value: '5000', label: '5 seconds' },
                    { value: '12000', label: '12 seconds' },
                    { value: '30000', label: '30 seconds' },
                    { value: '60000', label: '60 seconds' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Max Response Payload"
                description="Truncates oversized HTTP bodies above this threshold to keep the UI responsive."
              >
                <Select
                  ariaLabel="Max Response Payload"
                  className="w-44"
                  value={String(settings.apiClient.maxResponseBytes)}
                  onChange={(v) => patchSection('apiClient', { maxResponseBytes: Number(v) })}
                  options={[
                    { value: String(524288), label: '512 KB' },
                    { value: String(2097152), label: '2 MB (Default)' },
                    { value: String(5242880), label: '5 MB' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Follow HTTP Redirects"
                description="Automatically follow 3xx Location redirects during request execution."
              >
                <Switch
                  checked={settings.apiClient.followRedirects}
                  onChange={(v) => patchSection('apiClient', { followRedirects: v })}
                  ariaLabel="Follow HTTP redirects"
                />
              </SettingsRow>

              <SettingsRow
                label="Persist Request History"
                description="Save executed requests and latency snapshots to SQLite history."
              >
                <Switch
                  checked={settings.apiClient.saveHistory}
                  onChange={(v) => patchSection('apiClient', { saveHistory: v })}
                  ariaLabel="Persist API request history"
                />
              </SettingsRow>

              <SettingsRow
                label="Redact Secrets in Request History"
                description="Mask Authorization, Cookie, and API Key headers before saving history rows."
              >
                <Switch
                  checked={settings.apiClient.redactSecretsInHistory}
                  onChange={(v) => patchSection('apiClient', { redactSecretsInHistory: v })}
                  ariaLabel="Redact secrets in API history"
                />
              </SettingsRow>
            </div>
          )}

          {category === 'developer' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-border-subtle">
                <div>
                  <h2 className="section-title">Developer Mode</h2>
                  <p className="text-[13px] text-secondary mt-1">
                    Tauri v2 desktop bridge diagnostics, IPC latency inspection, and RustJX / Node runtime telemetry.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    icon={<RefreshCw className="w-3.5 h-3.5" />}
                    loading={loadingArch}
                    onClick={() => loadDeveloperTelemetry(true)}
                  >
                    Refresh
                  </Button>
                  <Button size="sm" variant="primary" loading={pingingBridge} onClick={handlePingBridge}>
                    Test IPC Bridge
                  </Button>
                </div>
              </div>

              <div>
                <SettingsRow
                  label="Enable Developer Mode"
                  description="Unlock runtime architecture inspection, bridge trace logging, and advanced desktop diagnostics."
                >
                  <Switch
                    checked={settings.developerMode.enabled}
                    onChange={(v) => patchSection('developerMode', { enabled: v })}
                    ariaLabel="Enable developer mode"
                  />
                </SettingsRow>

                <SettingsRow
                  label="Prefer Native Tauri v2 Bridge"
                  description="Route window controls, Git commands, and runtime checks through native Rust IPC when launched inside Tauri."
                >
                  <Switch
                    checked={settings.developerMode.preferNativeTauriBridge}
                    onChange={(v) => patchSection('developerMode', { preferNativeTauriBridge: v })}
                    ariaLabel="Prefer native Tauri bridge"
                  />
                </SettingsRow>

                <SettingsRow
                  label="Show IPC Diagnostics"
                  description="Capture command latency and transport mode (tauri-ipc vs web-fallback) for bridge calls."
                >
                  <Switch
                    checked={settings.developerMode.showIpcDiagnostics}
                    onChange={(v) => patchSection('developerMode', { showIpcDiagnostics: v })}
                    ariaLabel="Show IPC diagnostics"
                  />
                </SettingsRow>

                <SettingsRow
                  label="Verbose Bridge Logging"
                  description="Record detailed desktop bridge invocations during debugging sessions."
                >
                  <Switch
                    checked={settings.developerMode.verboseBridgeLogging}
                    onChange={(v) => patchSection('developerMode', { verboseBridgeLogging: v })}
                    ariaLabel="Verbose bridge logging"
                  />
                </SettingsRow>
              </div>

              {/* Bridge & Hybrid Runtime Telemetry */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-xl border border-border-subtle bg-elevated/35 p-4 space-y-2.5">
                  <div className="text-[13px] font-semibold text-primary">Desktop Bridge Status</div>
                  {loadingArch && !bridgeInfo ? (
                    <ListRowsSkeleton rows={3} compact />
                  ) : (
                    <div className="space-y-1.5 text-[12px]">
                      <div className="flex justify-between">
                        <span className="text-secondary">Active Shell</span>
                        <span className="font-mono text-primary">{bridgeInfo?.runtime || 'web-express'}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-secondary">Platform / Arch</span>
                        <span className="font-mono text-primary">
                          {bridgeInfo ? `${bridgeInfo.os} (${bridgeInfo.arch})` : '—'}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-secondary">Native Tauri IPC</span>
                        <span className={`font-mono ${bridgeInfo?.ipcAvailable ? 'text-success' : 'text-secondary'}`}>
                          {bridgeInfo?.ipcAvailable ? 'Connected' : 'Web Express Fallback'}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-secondary">Window Label</span>
                        <span className="font-mono text-primary">{bridgeInfo?.windowLabel || 'browser-tab'}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-secondary">macOS Liquid Glass</span>
                        <span className={`font-mono ${bridgeInfo?.nativeGlassSupported ? 'text-success' : 'text-secondary'}`}>
                          {bridgeInfo?.nativeGlassSupported ? 'NSGlassEffectView Active' : 'CSS Specular Fallback'}
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-border-subtle bg-elevated/35 p-4 space-y-2.5">
                  <div className="text-[13px] font-semibold text-primary">Backend & RustJX Architecture</div>
                  {loadingArch && !runtimeArch ? (
                    <ListRowsSkeleton rows={3} compact />
                  ) : (
                    <div className="space-y-1.5 text-[12px]">
                      <div className="flex justify-between">
                        <span className="text-secondary">Active Backend</span>
                        <span className="font-mono text-primary">{runtimeArch?.activeRuntime || 'node-express-vite'}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-secondary">Boot / RSS Memory</span>
                        <span className="font-mono tabular-nums text-primary">
                          {runtimeArch ? `${runtimeArch.startupMs} ms / ${runtimeArch.memoryRssMb} MB` : '—'}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-secondary">SSE Subscribers / SQLite</span>
                        <span className="font-mono tabular-nums text-primary">
                          {runtimeArch
                            ? `${runtimeArch.sseClients} clients / ${formatBytes(runtimeArch.sqliteSizeBytes)}`
                            : '—'}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-secondary">RustJX & Tauri Scaffolds</span>
                        <span className="font-mono text-primary">
                          {runtimeArch
                            ? `RustJX (${runtimeArch.scaffolds.rustjx.present ? 'ready' : 'missing'}) / Tauri ${runtimeArch.scaffolds.tauri.version}`
                            : '—'}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {runtimeArch && (
                <div className="space-y-2">
                  <div className="text-[13px] font-medium text-primary">Host Toolchain Availability</div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {runtimeArch.toolchains.map((tc) => (
                      <div
                        key={tc.id}
                        className="rounded-lg border border-border-subtle bg-elevated/30 px-3 py-2 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-[12px] font-mono font-medium text-primary">{tc.id}</div>
                          <div className="text-[11px] font-mono text-muted truncate">
                            {tc.available ? tc.version : 'Not installed'}
                          </div>
                        </div>
                        <span className={`text-[11px] font-mono ${tc.available ? 'text-success' : 'text-muted'}`}>
                          {tc.available ? 'OK' : '—'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <div className="text-[13px] font-medium text-primary">Recent IPC Bridge Call Log</div>
                {bridgeLogs.length === 0 ? (
                  <div className="rounded-lg border border-border-subtle px-4 py-6 text-center text-[12px] text-muted">
                    Click &ldquo;Test IPC Bridge&rdquo; or trigger native window controls to inspect call latency and transport routing.
                  </div>
                ) : (
                  <div className="rounded-lg border border-border-subtle divide-y divide-border-subtle max-h-52 overflow-y-auto">
                    {bridgeLogs.map((entry) => (
                      <div key={entry.id} className="px-3.5 py-2 flex items-center justify-between gap-3 text-[12px]">
                        <div className="min-w-0">
                          <div className="font-mono text-primary truncate">{entry.command}</div>
                          <div className="text-muted truncate">{entry.detail}</div>
                        </div>
                        <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums">
                          <span className={entry.ok ? 'text-success' : 'text-error'}>{entry.transport}</span>
                          <span className="text-secondary">{entry.latencyMs} ms</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {category === 'about' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-border-subtle">
                <div>
                  <h2 className="section-title">About ServerHub</h2>
                  <p className="text-[13px] text-secondary mt-1">
                    Local-first universal server manager, MCP gateway, and host diagnostics workspace.
                  </p>
                </div>
                <Button size="sm" variant="secondary" icon={<Download className="w-3.5 h-3.5" />} onClick={handleExportDiagnostics}>
                  Export Diagnostics
                </Button>
              </div>

              <div className="rounded-lg border border-border-subtle divide-y divide-border-subtle text-[13px]">
                <div className="px-4 py-3 flex justify-between">
                  <span className="text-secondary">Application</span>
                  <span className="font-medium text-primary">ServerHub Desktop</span>
                </div>
                <div className="px-4 py-3 flex justify-between">
                  <span className="text-secondary">Release</span>
                  <span className="font-mono text-primary">{__APP_VERSION__}</span>
                </div>
                <div className="px-4 py-3 flex justify-between">
                  <span className="text-secondary">Host Name</span>
                  <span className="font-mono text-primary">{metrics?.hostname || '—'}</span>
                </div>
                <div className="px-4 py-3 flex justify-between">
                  <span className="text-secondary">Operating System</span>
                  <span className="font-mono text-primary">
                    {metrics ? `${metrics.platform} ${metrics.osRelease} (${metrics.arch})` : '—'}
                  </span>
                </div>
                <div className="px-4 py-3 flex justify-between">
                  <span className="text-secondary">Typography</span>
                  <span className="font-mono text-primary">System SF Pro / Geist + JetBrains Mono</span>
                </div>
              </div>

              <div className="rounded-lg border border-border-subtle bg-elevated/35 p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-[14px] font-medium text-primary">Software Updates &amp; Persistent Storage</div>
                    <div className="text-[12px] text-secondary mt-0.5">
                      {updaterConfigured
                        ? 'Signed Tauri v2 updater connected to notrealsuryansh/Server-Hub. Backups run automatically before install.'
                        : 'Downloads releases from notrealsuryansh/Server-Hub into ~/.serverhub/updates/ with automatic pre-update backups.'}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <a
                      href={updateStatus?.releaseUrl || GITHUB_RELEASES_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-border-subtle text-[12px] font-medium text-secondary hover:text-primary hover:bg-hover transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Releases
                    </a>
                    <Button
                      size="xs"
                      variant="outline"
                      loading={creatingBackup}
                      icon={<Database className="w-3.5 h-3.5" />}
                      onClick={handleBackupNow}
                    >
                      Backup Now
                    </Button>
                    <Button
                      size="xs"
                      variant="secondary"
                      loading={checkingUpdate}
                      disabled={installingUpdate || downloadingInstaller}
                      icon={<RefreshCw className="w-3.5 h-3.5" />}
                      onClick={handleCheckForUpdates}
                    >
                      Check for Updates
                    </Button>
                  </div>
                </div>

                {/* Persistent ~/.serverhub info */}
                <div className="rounded-md border border-border-subtle bg-panel/60 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <div className="min-w-0">
                    <div className="text-muted text-[11px]">Persistent Data Folder (preserved across all updates)</div>
                    <div className="font-mono text-primary truncate">{storage?.homeDir || '~/.serverhub'}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-[11px] text-muted tabular-nums">
                      {backups.length} backup file{backups.length === 1 ? '' : 's'}
                    </span>
                    {isTauriRuntime() && (
                      <Button
                        size="xs"
                        variant="ghost"
                        icon={<FolderOpen className="w-3.5 h-3.5" />}
                        onClick={handleOpenHomeFolder}
                      >
                        Open Folder
                      </Button>
                    )}
                  </div>
                </div>

                {/* Auto-check & Auto-install switches */}
                <div className="divide-y divide-border-subtle rounded-md border border-border-subtle bg-panel/40 px-3.5">
                  <div className="py-2.5 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[12.5px] font-medium text-primary">Auto-check for updates on launch</div>
                      <div className="text-[11px] text-muted">Checks for new releases automatically in the desktop app.</div>
                    </div>
                    <Switch
                      checked={Boolean(settings.general.autoCheckUpdates)}
                      onChange={(checked) => patchSection('general', { autoCheckUpdates: checked })}
                      ariaLabel="Auto-check for updates on launch"
                    />
                  </div>
                  <div className="py-2.5 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[12.5px] font-medium text-primary">Auto-backup, download &amp; install</div>
                      <div className="text-[11px] text-muted">
                        Saves ~/.serverhub backup, installs signed updates automatically, and relaunches ServerHub.
                      </div>
                    </div>
                    <Switch
                      checked={Boolean(settings.general.autoInstallUpdates)}
                      onChange={(checked) => patchSection('general', { autoInstallUpdates: checked })}
                      ariaLabel="Auto-backup, download and install updates"
                    />
                  </div>
                </div>

                {updateStatus && (
                  <div className="rounded-md border border-border-subtle bg-panel/60 px-3.5 py-3 space-y-2.5 text-[12px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-medium">
                        {updateStatus.status === 'up-to-date' && (
                          <span className="text-success inline-flex items-center gap-1.5">
                            <Check className="w-3.5 h-3.5" />
                            Up to date ({updateStatus.currentVersion})
                          </span>
                        )}
                        {updateStatus.status === 'available' && (
                          <span className="text-accent">
                            Update available: v{updateStatus.latestVersion} (current: {updateStatus.currentVersion})
                          </span>
                        )}
                        {updateStatus.status === 'no-releases' && (
                          <span className="text-secondary">No public GitHub releases published yet.</span>
                        )}
                        {updateStatus.status === 'error' && (
                          <span className="text-error inline-flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            {updateStatus.error || 'Failed to check for updates.'}
                          </span>
                        )}
                      </div>
                      {updateStatus.publishedAt && (
                        <span className="text-muted font-mono tabular-nums">
                          {new Date(updateStatus.publishedAt).toLocaleDateString()}
                        </span>
                      )}
                    </div>

                    {updateStatus.notes && updateStatus.status === 'available' && (
                      <div className="max-h-28 overflow-y-auto whitespace-pre-wrap rounded border border-border-subtle bg-canvas/40 p-2.5 font-mono text-[11px] text-secondary">
                        {updateStatus.notes}
                      </div>
                    )}

                    {updateStatus.status === 'available' && updateStatus.canInstallInApp && (
                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        {updateProgress ? (
                          <div className="flex-1 min-w-[180px] space-y-1">
                            <div className="flex justify-between text-[11px] text-secondary font-mono tabular-nums">
                              <span className="capitalize">{updateProgress.phase}…</span>
                              <span>
                                {updateProgress.percent !== null
                                  ? `${updateProgress.percent}%`
                                  : formatBytes(updateProgress.downloaded)}
                              </span>
                            </div>
                            {updateProgress.percent !== null ? (
                              <progress
                                value={updateProgress.percent}
                                max={100}
                                className="block h-1.5 w-full overflow-hidden rounded-full bg-border-subtle [&::-webkit-progress-bar]:bg-border-subtle [&::-webkit-progress-value]:bg-accent [&::-moz-progress-bar]:bg-accent"
                              />
                            ) : (
                              <div className="h-1.5 w-full rounded-full bg-border-subtle overflow-hidden">
                                <div className="h-full w-1/3 bg-accent animate-pulse" />
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-muted">Backs up ~/.serverhub first, installs verified update, and relaunches.</span>
                        )}
                        <Button
                          size="xs"
                          variant="primary"
                          loading={installingUpdate}
                          icon={<Download className="w-3.5 h-3.5" />}
                          onClick={handleInstallUpdate}
                        >
                          Backup, Download &amp; Install
                        </Button>
                      </div>
                    )}

                    {updateStatus.status === 'available' && !updateStatus.canInstallInApp && (
                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <span className="text-muted">
                          Backs up ~/.serverhub and downloads installer to ~/.serverhub/updates/ with SHA-256 check.
                        </span>
                        <div className="flex items-center gap-2">
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => openUpdateWizard()}
                          >
                            Update Wizard
                          </Button>
                          <Button
                            size="xs"
                            variant="primary"
                            loading={downloadingInstaller}
                            icon={<Download className="w-3.5 h-3.5" />}
                            onClick={handleDownloadInstaller}
                          >
                            Update Now (Download)
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {downloadedInstaller && (
                  <div className="rounded-md border border-success/30 bg-success/8 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-[12px]">
                    <div className="min-w-0">
                      <div className="font-medium text-success">
                        Installer ready: {downloadedInstaller.fileName} ({formatBytes(downloadedInstaller.sizeBytes)})
                      </div>
                      <div className="font-mono text-[11px] text-secondary truncate">
                        {downloadedInstaller.filePath} {downloadedInstaller.sha256Verified ? '· SHA-256 verified' : ''}
                      </div>
                    </div>
                    <Button
                      size="xs"
                      variant="primary"
                      icon={<Download className="w-3.5 h-3.5" />}
                      onClick={handleRunInstaller}
                    >
                      Run Installer
                    </Button>
                  </div>
                )}

                {backups.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-medium text-muted">Recent Backups (~/.serverhub/backups)</div>
                    <div className="rounded-md border border-border-subtle divide-y divide-border-subtle max-h-32 overflow-y-auto bg-panel/40">
                      {backups.slice(0, 6).map((b) => (
                        <div key={b.filePath} className="px-3 py-1.5 flex items-center justify-between gap-3 text-[11px]">
                          <span className="font-mono text-secondary truncate">{b.fileName}</span>
                          <span className="font-mono text-muted shrink-0 tabular-nums">
                            {formatBytes(b.sizeBytes)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[14px] font-medium text-primary">Detected Local Runtimes</div>
                    <div className="text-[12px] text-secondary">
                      Live host scan across all supported language, database, and proxy executables.
                    </div>
                  </div>
                  <Button
                    size="xs"
                    variant="outline"
                    loading={scanningRuntimes}
                    icon={<RefreshCw className="w-3.5 h-3.5" />}
                    onClick={handleScanRuntimes}
                  >
                    Scan Runtimes
                  </Button>
                </div>

                {scanningRuntimes ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                    {Array.from({ length: 6 }).map((_, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg border border-border-subtle bg-elevated/35 px-3 py-2.5 space-y-2"
                      >
                        <Skeleton className="h-3.5 w-24" />
                        <Skeleton className="h-2.5 w-32" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                    {detectedRuntimes.map((rt) => (
                      <div
                        key={rt.id}
                        className="rounded-lg border border-border-subtle bg-elevated/35 px-3 py-2 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-primary truncate">{rt.label}</div>
                          <div className="text-[11px] font-mono text-muted truncate">
                            {rt.available ? rt.version || rt.binary : `${rt.binary} not found`}
                          </div>
                        </div>
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            rt.available ? 'bg-success' : 'bg-zinc-600'
                          }`}
                          title={rt.available ? 'Installed' : 'Not installed'}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
