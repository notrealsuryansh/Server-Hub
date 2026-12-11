import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Bot,
  Check,
  Cpu,
  Database,
  Download,
  Globe,
  Info,
  Keyboard,
  Palette,
  Plug,
  RefreshCw,
  RotateCcw,
  ScrollText,
  SlidersHorizontal,
  Terminal,
  Upload,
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
import { useServerHub } from '../context/ServerHubContext';
import { Button, Input, Select, SettingsRow, Switch } from '../components/ui/Primitives';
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
  | 'storage'
  | 'shortcuts'
  | 'integrations'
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
  { id: 'storage', label: 'Storage & Database', icon: Database },
  { id: 'shortcuts', label: 'Keyboard Shortcuts', icon: Keyboard },
  { id: 'integrations', label: 'Integrations', icon: Plug },
  { id: 'about', label: 'About', icon: Info },
];

export function SettingsPage() {
  const {
    settings,
    storage,
    metrics,
    detectedRuntimes,
    updateSettings,
    resetSettings,
    refreshAll,
    refreshRuntimes,
    setRoute,
    setImportConfigModalOpen,
  } = useServerHub();
  const { pushToast } = useToast();
  const [category, setCategory] = useState<SettingsCategory>('general');
  const [busyStorage, setBusyStorage] = useState(false);
  const [testingOllama, setTestingOllama] = useState(false);
  const [ollamaInfo, setOllamaInfo] = useState<{ reachable: boolean; models: string[]; error?: string } | null>(null);
  const [scanningRuntimes, setScanningRuntimes] = useState(false);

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
        className={`rounded-xl border p-3 text-left transition-colors cursor-pointer ${
          active
            ? 'border-accent bg-accent/8'
            : 'border-border-subtle bg-elevated/35 hover:border-border-strong'
        }`}
      >
        <div
          className="h-16 rounded-lg border border-black/15 p-2 flex flex-col justify-between mb-2.5"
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

      <div className="flex flex-col lg:flex-row gap-6 items-start">
        {/* Secondary Settings Navigation (216px) */}
        <aside className="w-full lg:w-[216px] shrink-0 rounded-xl border border-border-subtle bg-surface p-2">
          <nav aria-label="Settings Categories" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-0.5">
            {CATEGORIES.map((cat) => {
              const Icon = cat.icon;
              const active = category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategory(cat.id)}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] font-medium text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-elevated text-primary border border-border-subtle'
                      : 'text-secondary hover:text-primary hover:bg-hover/60 border border-transparent'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-accent' : 'text-muted'}`} />
                  <span className="truncate">{cat.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Main Settings Workspace (800-1000px) */}
        <div className="flex-1 w-full max-w-[920px] rounded-xl border border-border-subtle bg-surface p-6 md:p-7">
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
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {renderThemeCard('true-black', 'True Black', 'OLED #09090B canvas', '#09090B', '#18181B', '#FAFAFA')}
                  {renderThemeCard('dark', 'Dark', 'Slate #0F1116 canvas', '#0F1116', '#202430', '#F8FAFC')}
                  {renderThemeCard('light', 'Light', 'Crisp daylight surface', '#F6F7F9', '#FFFFFF', '#0F172A')}
                  {renderThemeCard('system', 'System', 'Match OS preference', '#18181B', '#27272A', '#E4E4E7')}
                </div>
              </div>

              <SettingsRow
                label="Accent Color"
                description="Primary highlight applied to active indicators, switches, and primary buttons."
              >
                <div className="flex flex-wrap items-center gap-2">
                  {ACCENT_SWATCHES.map((sw) => {
                    const active = settings.appearance.accentColor.toLowerCase() === sw.value.toLowerCase();
                    return (
                      <button
                        key={sw.id}
                        type="button"
                        title={sw.name}
                        aria-label={`Accent ${sw.name}`}
                        onClick={() => patchSection('appearance', { accentColor: sw.value })}
                        className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors hover:brightness-110 cursor-pointer ${
                          active ? 'ring-2 ring-primary ring-offset-2 ring-offset-surface' : ''
                        }`}
                        style={{ backgroundColor: sw.value }}
                      >
                        {active && <Check className="w-3.5 h-3.5 text-white stroke-[3]" />}
                      </button>
                    );
                  })}
                </div>
              </SettingsRow>

              <SettingsRow
                label="Interface Density"
                description="Controls table row height and panel spacing across all operational views."
              >
                <div className="inline-flex items-center p-1 rounded-lg bg-elevated border border-border-subtle gap-1">
                  {(['compact', 'comfortable', 'spacious'] as DensityMode[]).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => patchSection('appearance', { density: d })}
                      className={`px-3 py-1 rounded-md text-[12px] font-medium capitalize cursor-pointer transition-colors ${
                        settings.appearance.density === d
                          ? 'bg-surface text-primary border border-border-subtle'
                          : 'text-secondary hover:text-primary border border-transparent'
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </SettingsRow>

              <SettingsRow
                label="Sidebar Width"
                description="Expanded navigation rail width in desktop layouts."
              >
                <Select
                  ariaLabel="Sidebar Width"
                  className="w-40"
                  value={settings.appearance.sidebarWidth}
                  onChange={(v) =>
                    patchSection('appearance', { sidebarWidth: v as AppSettings['appearance']['sidebarWidth'] })
                  }
                  options={[
                    { value: 'compact', label: 'Compact (212px)' },
                    { value: 'default', label: 'Default (232px)' },
                    { value: 'wide', label: 'Wide (260px)' },
                  ]}
                />
              </SettingsRow>

              <SettingsRow
                label="Interface Font Size"
                description="Base UI typography scale (Geist Sans bundled locally)."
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
                description="Frosted translucent glass sidebar, floating toolbar capsules, and specular overlays."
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
                  </div>
                </div>
                <div className="rounded-lg border border-border-subtle bg-surface p-3.5 flex items-center justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="text-[14px] font-medium text-primary">Example Server Process</div>
                    <div className="flex flex-wrap items-center gap-3 text-[12px] font-mono text-secondary">
                      <span>node dist/server.js</span>
                      <span className="text-muted">Port 8080</span>
                      <span className="text-muted">14.2 ms</span>
                    </div>
                  </div>
                  <span className="px-3 py-1.5 rounded-lg bg-accent text-[var(--accent-contrast)] text-[12px] font-medium shrink-0">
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

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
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
                  <span className="font-medium text-primary">ServerHub Desktop Web</span>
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
                  <span className="text-secondary">Bundled Fonts</span>
                  <span className="font-mono text-primary">Geist Variable / JetBrains Mono</span>
                </div>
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
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
