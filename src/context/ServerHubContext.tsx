import React, { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_SETTINGS } from '../shared/defaults';
import type {
  ActivityItem,
  AlertItem,
  ApiRequestDraft,
  AppSettings,
  DatabasePartitionEngine,
  DetectedRuntimeInfo,
  EnvVariable,
  HostMetricsSnapshot,
  IncidentEvent,
  LogEntry,
  ManagedServer,
  MonoFontChoice,
  RemoteServer,
  RouteId,
  ServerGroup,
  StorageStats,
  WebhookEvent,
} from '../shared/types';
import { api } from '../lib/api';
import { apiUrl } from '../lib/apiBase';
import {
  checkForAppUpdate,
  installAppUpdate,
  isTauriRuntime,
  setPreferNativeTauriBridge,
  syncNativeLiquidGlass,
} from '../lib/tauriBridge';
import { useToast } from '../components/ui/Toast';

export interface MetricPoint {
  timestamp: string;
  cpuPercent: number;
  ramUsedMb: number;
  ramTotalMb: number;
  ramPercent: number;
  diskPercent: number;
  networkRxKbps: number;
  networkTxKbps: number;
}

interface ServerHubContextValue {
  route: RouteId;
  setRoute: (route: RouteId) => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  commandPaletteQuery: string;
  setCommandPaletteQuery: React.Dispatch<React.SetStateAction<string>>;
  openCommandPalette: (initialQuery?: string) => void;
  workbenchOpen: boolean;
  setWorkbenchOpen: React.Dispatch<React.SetStateAction<boolean>>;
  togglePinnedRoute: (id: RouteId) => void;
  addServerModalOpen: boolean;
  setAddServerModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  importConfigModalOpen: boolean;
  setImportConfigModalOpen: React.Dispatch<React.SetStateAction<boolean>>;

  loading: boolean;
  streamConnected: boolean;
  settings: AppSettings;
  storage: StorageStats | null;
  metrics: HostMetricsSnapshot | null;
  metricsHistory: MetricPoint[];
  servers: ManagedServer[];
  groups: ServerGroup[];
  remotes: RemoteServer[];
  envVars: EnvVariable[];
  alerts: AlertItem[];
  activities: ActivityItem[];
  logs: LogEntry[];
  incidents: IncidentEvent[];
  webhooks: WebhookEvent[];
  apiReplayDraft: ApiRequestDraft | null;
  setApiReplayDraft: React.Dispatch<React.SetStateAction<ApiRequestDraft | null>>;
  detectedRuntimes: DetectedRuntimeInfo[];
  selectedControlServerId: string | null;
  setSelectedControlServerId: React.Dispatch<React.SetStateAction<string | null>>;

  updateSettings: (next: AppSettings, persist?: boolean) => Promise<void>;
  setUiZoom: (nextPercent: number) => void;
  adjustUiZoom: (deltaPercent: number) => void;
  resetSettings: () => Promise<void>;
  refreshAll: () => Promise<void>;
  refreshRuntimes: () => Promise<void>;
  refreshLogs: (serverId?: string) => Promise<void>;
  clearLogs: (serverId?: string) => Promise<void>;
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
  ) => Promise<ManagedServer>;
  batchConfigureServers: (payload: {
    servers: Array<Partial<ManagedServer>>;
    groupId?: string | null;
    groupName?: string;
    autoAssignPorts?: boolean;
    isolatePartitions?: boolean;
    partitionServices?: {
      redis?: boolean;
      database?: boolean;
      databaseEngine?: DatabasePartitionEngine;
      qdrant?: boolean;
    };
  }) => Promise<{ createdCount: number; group: ServerGroup | null }>;
  updateServer: (id: string, patch: Partial<ManagedServer>) => Promise<void>;
  deleteServer: (id: string) => Promise<void>;
  startServer: (id: string) => Promise<void>;
  stopServer: (id: string) => Promise<void>;
  forceStopServer: (id: string) => Promise<void>;
  restartServer: (id: string) => Promise<void>;
  checkServerHealth: (id: string) => Promise<{
    healthy: boolean;
    status: string;
    latencyMs: number | null;
    detail: string;
  }>;
  saveGroup: (group: Partial<ServerGroup>) => Promise<void>;
  deleteGroup: (id: string) => Promise<void>;
  groupAction: (
    id: string,
    action: 'start' | 'stop' | 'restart'
  ) => Promise<{
    ok: boolean;
    results?: Array<{ serverId: string; name: string; ok: boolean; error?: string }>;
  }>;
  saveRemote: (remote: Partial<RemoteServer>) => Promise<void>;
  probeRemote: (id: string) => Promise<void>;
  deleteRemote: (id: string) => Promise<void>;
  saveEnvVar: (item: Partial<EnvVariable>) => Promise<void>;
  importEnvVars: (scope: string, raw: string) => Promise<number>;
  deleteEnvVar: (id: string) => Promise<void>;
  ackAlert: (id: string) => Promise<void>;
  ackAllAlerts: () => Promise<void>;
  clearAlerts: () => Promise<void>;
  refreshAlerts: () => Promise<void>;
  refreshIncidents: () => Promise<void>;
  refreshWebhooks: () => Promise<void>;
  clearWebhooks: () => Promise<void>;
}

const ServerHubContext = createContext<ServerHubContextValue | null>(null);

const MONO_FONT_MAP: Record<MonoFontChoice, string> = {
  jetbrains: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
  'ibm-plex': '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
  'fira-code': '"Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace',
};

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
  const num = Number.parseInt(full, 16);
  if (Number.isNaN(num)) return [255, 45, 85];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function toHex([r, g, b]: [number, number, number]): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`;
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const linearize = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

function contrastRatio(l1: number, l2: number): number {
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function computeAccentTokens(hex: string, resolvedTheme: 'true-black' | 'dark' | 'light') {
  const rgb = parseHex(hex);
  const lum = relativeLuminance(rgb);

  let accentFill = hex;
  let accentContrast = '#ffffff';
  const whiteContrast = contrastRatio(1, lum);

  if (whiteContrast >= 4.55) {
    accentFill = hex;
    accentContrast = '#ffffff';
  } else if (lum > 0.24) {
    accentFill = hex;
    accentContrast = '#09090b';
  } else {
    let cur = rgb;
    for (let i = 0; i < 16; i += 1) {
      cur = [cur[0] * 0.93, cur[1] * 0.93, cur[2] * 0.93];
      if (contrastRatio(1, relativeLuminance(cur)) >= 4.65) break;
    }
    accentFill = toHex(cur);
    accentContrast = '#ffffff';
  }

  let accentText = hex;
  if (resolvedTheme === 'light') {
    let cur = rgb;
    for (let i = 0; i < 20; i += 1) {
      if (contrastRatio(1, relativeLuminance(cur)) >= 4.7) break;
      cur = [cur[0] * 0.88, cur[1] * 0.88, cur[2] * 0.88];
    }
    accentText = toHex(cur);
  } else {
    const bgLum = resolvedTheme === 'dark' ? 0.008 : 0.0056;
    let cur = rgb;
    for (let i = 0; i < 16; i += 1) {
      if (contrastRatio(relativeLuminance(cur), bgLum) >= 4.8) break;
      cur = [cur[0] + (255 - cur[0]) * 0.14, cur[1] + (255 - cur[1]) * 0.14, cur[2] + (255 - cur[2]) * 0.14];
    }
    accentText = toHex(cur);
  }

  return { accentFill, accentText, accentContrast };
}

function applyAppearanceToDom(settings: AppSettings) {
  const root = document.documentElement;
  const { theme, accentColor, density, fontSize, zoomPercent, monoFont, reducedMotion, glassEffects } =
    settings.appearance;

  let resolvedTheme: 'true-black' | 'dark' | 'light' = 'true-black';
  if (theme === 'system') {
    const prefersDark =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    resolvedTheme = prefersDark ? 'true-black' : 'light';
  } else {
    resolvedTheme = theme;
  }

  root.setAttribute('data-theme', resolvedTheme);
  root.setAttribute('data-density', density);
  root.setAttribute('data-reduced-motion', String(reducedMotion));
  root.setAttribute('data-glass', String(glassEffects));

  if (resolvedTheme === 'light') {
    root.classList.remove('dark');
  } else {
    root.classList.add('dark');
  }

  const baseAccent = accentColor || '#FF2D55';
  const tokens = computeAccentTokens(baseAccent, resolvedTheme);
  const clampedZoom = Math.min(130, Math.max(80, Math.round(zoomPercent || 100)));
  root.style.setProperty('--accent', baseAccent);
  root.style.setProperty('--accent-fill', tokens.accentFill);
  root.style.setProperty('--accent-text', tokens.accentText);
  root.style.setProperty('--accent-contrast', tokens.accentContrast);
  root.style.setProperty('--ui-font-size', `${fontSize || 14}px`);
  root.style.setProperty('--ui-zoom', String(clampedZoom / 100));
  root.style.setProperty('--mono-font-family', MONO_FONT_MAP[monoFont] || MONO_FONT_MAP.jetbrains);
  setPreferNativeTauriBridge(settings.developerMode.preferNativeTauriBridge);
  return resolvedTheme;
}

const VALID_ROUTES = new Set<RouteId>([
  'dashboard',
  'servers',
  'groups',
  'logs',
  'metrics',
  'processes',
  'ports',
  'files',
  'git',
  'doctor',
  'api-client',
  'terminal',
  'remote',
  'environments',
  'alerts',
  'mcp',
  'settings',
]);

function readInitialHashRoute(): RouteId | null {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash.replace(/^#\/?/, '').trim() as RouteId;
  return VALID_ROUTES.has(hash) ? hash : null;
}

export function ServerHubProvider({ children }: { children: React.ReactNode }) {
  const { pushToast } = useToast();
  const [route, setRouteState] = useState<RouteId>(() => readInitialHashRoute() || 'dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [commandPaletteQuery, setCommandPaletteQuery] = useState('');
  const openCommandPalette = useCallback((initialQuery = '') => {
    setCommandPaletteQuery(initialQuery);
    setCommandPaletteOpen(true);
  }, []);
  const [workbenchOpen, setWorkbenchOpen] = useState(false);
  const [addServerModalOpen, setAddServerModalOpen] = useState(false);
  const [importConfigModalOpen, setImportConfigModalOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [streamConnected, setStreamConnected] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [storage, setStorage] = useState<StorageStats | null>(null);
  const [metrics, setMetrics] = useState<HostMetricsSnapshot | null>(null);
  const [metricsHistory, setMetricsHistory] = useState<MetricPoint[]>([]);
  const [servers, setServers] = useState<ManagedServer[]>([]);
  const [groups, setGroups] = useState<ServerGroup[]>([]);
  const [remotes, setRemotes] = useState<RemoteServer[]>([]);
  const [envVars, setEnvVars] = useState<EnvVariable[]>([]);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [activities, setActivities] = useState<ActivityItem[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [incidents, setIncidents] = useState<IncidentEvent[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookEvent[]>([]);
  const [apiReplayDraft, setApiReplayDraft] = useState<ApiRequestDraft | null>(null);
  const [detectedRuntimes, setDetectedRuntimes] = useState<DetectedRuntimeInfo[]>([]);
  const [selectedControlServerId, setSelectedControlServerId] = useState<string | null>(null);
  const maxLogBufferRef = useRef(2000);

  const setRoute = useCallback((next: RouteId) => {
    setRouteState(next);
    if (typeof window !== 'undefined') {
      window.location.hash = `#/${next}`;
    }
  }, []);

  useEffect(() => {
    const onHash = () => {
      const r = readInitialHashRoute();
      if (r) setRouteState(r);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [
        settingsRes,
        metricsRes,
        historyRes,
        serversRes,
        groupsRes,
        remotesRes,
        envRes,
        alertsRes,
        logsRes,
        runtimesRes,
        incidentsRes,
        webhooksRes,
      ] = await Promise.all([
        api.getSettings(),
        api.getMetrics(),
        api.getMetricsHistory(60),
        api.listServers(),
        api.listGroups(),
        api.listRemotes(),
        api.listEnvironments(),
        api.listAlerts(),
        api.listLogs('all', 500),
        api.detectRuntimes(false),
        api.listIncidents(100),
        api.listWebhooks(),
      ]);
      setSettings(settingsRes.settings);
      setStorage(settingsRes.storage);
      maxLogBufferRef.current = settingsRes.settings.logs.maxBufferLines || 2000;
      applyAppearanceToDom(settingsRes.settings);
      if (!readInitialHashRoute() && settingsRes.settings.general.startupRoute) {
        setRouteState(settingsRes.settings.general.startupRoute);
      }
      setMetrics(metricsRes.current);
      setMetricsHistory(historyRes.points);
      setServers(serversRes.servers);
      setGroups(groupsRes.groups);
      setRemotes(remotesRes.remotes);
      setEnvVars(envRes.variables);
      setAlerts(alertsRes.alerts);
      setActivities(alertsRes.activities);
      setLogs(logsRes.logs);
      setDetectedRuntimes(runtimesRes.runtimes);
      setIncidents(incidentsRes.incidents);
      setWebhooks(webhooksRes.webhooks);
    } catch (err) {
      pushToast('error', 'Failed to load ServerHub state', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  const refreshRuntimes = useCallback(async () => {
    const res = await api.detectRuntimes(true);
    setDetectedRuntimes(res.runtimes);
  }, []);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  const autoUpdateCheckedRef = useRef(false);
  useEffect(() => {
    if (loading || autoUpdateCheckedRef.current) return;
    if (!isTauriRuntime() || !settings.general.autoCheckUpdates) return;
    autoUpdateCheckedRef.current = true;

    const timer = window.setTimeout(async () => {
      try {
        const result = await checkForAppUpdate();
        if (result.status !== 'available') return;
        if (result.canInstallInApp && settings.general.autoInstallUpdates) {
          pushToast(
            'info',
            `Auto-updating to v${result.latestVersion}`,
            'Backing up ~/.serverhub before installing…'
          );
          await installAppUpdate(undefined, async (targetVersion) => {
            await api.createStorageBackup({
              reason: 'pre-update',
              currentVersion: __APP_VERSION__,
              targetVersion,
            });
          });
        } else {
          pushToast(
            'info',
            `ServerHub v${result.latestVersion} available`,
            'Open Settings → About → Software Updates to install safely.'
          );
        }
      } catch {
        // Non-fatal silent failure on background startup update check.
      }
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [loading, pushToast, settings.general.autoCheckUpdates, settings.general.autoInstallUpdates]);

  // Apply appearance dynamically & respond to OS color scheme changes when theme === 'system'
  useEffect(() => {
    const resolvedTheme = applyAppearanceToDom(settings);
    void syncNativeLiquidGlass({
      enabled: settings.appearance.glassEffects,
      theme: resolvedTheme,
    });
    maxLogBufferRef.current = settings.logs.maxBufferLines || 2000;
    if (settings.appearance.theme !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      const updatedTheme = applyAppearanceToDom(settings);
      void syncNativeLiquidGlass({
        enabled: settings.appearance.glassEffects,
        theme: updatedTheme,
      });
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [settings]);

  // Live SSE subscription
  useEffect(() => {
    const es = new EventSource(apiUrl('/api/stream'));
    es.onopen = () => setStreamConnected(true);
    es.onerror = () => setStreamConnected(false);

    es.addEventListener('metrics', (ev) => {
      try {
        const snapshot = JSON.parse((ev as MessageEvent).data) as HostMetricsSnapshot;
        startTransition(() => {
          setStreamConnected(true);
          setMetrics(snapshot);
          setMetricsHistory((prev) => {
            const next = [
              ...prev,
              {
                timestamp: snapshot.timestamp,
                cpuPercent: snapshot.cpuPercent,
                ramUsedMb: snapshot.ramUsedMb,
                ramTotalMb: snapshot.ramTotalMb,
                ramPercent: snapshot.ramPercent,
                diskPercent: snapshot.diskPercent,
                networkRxKbps: snapshot.networkRxKbps,
                networkTxKbps: snapshot.networkTxKbps,
              },
            ];
            return next.slice(-600);
          });
        });
      } catch {
        // ignore parse errors
      }
    });

    es.addEventListener('servers', (ev) => {
      try {
        const list = JSON.parse((ev as MessageEvent).data) as ManagedServer[];
        startTransition(() => setServers(list));
      } catch {
        // ignore
      }
    });

    es.addEventListener('groups', (ev) => {
      try {
        const list = JSON.parse((ev as MessageEvent).data) as ServerGroup[];
        startTransition(() => setGroups(list));
      } catch {
        // ignore
      }
    });

    es.addEventListener('log', (ev) => {
      try {
        const entry = JSON.parse((ev as MessageEvent).data) as LogEntry;
        startTransition(() => {
          setLogs((prev) => {
            const next = [...prev, entry];
            const max = maxLogBufferRef.current || 2000;
            return next.length > max ? next.slice(next.length - max) : next;
          });
        });
      } catch {
        // ignore
      }
    });

    es.addEventListener('alerts', (ev) => {
      try {
        const nextAlerts = JSON.parse((ev as MessageEvent).data) as AlertItem[];
        startTransition(() => setAlerts(nextAlerts));
      } catch {
        // ignore
      }
    });

    es.addEventListener('settings', (ev) => {
      try {
        const nextSettings = JSON.parse((ev as MessageEvent).data) as AppSettings;
        setSettings(nextSettings);
        applyAppearanceToDom(nextSettings);
      } catch {
        // ignore
      }
    });

    es.addEventListener('incident', (ev) => {
      try {
        const inc = JSON.parse((ev as MessageEvent).data) as IncidentEvent;
        startTransition(() => setIncidents((prev) => [inc, ...prev].slice(0, 150)));
      } catch {
        // ignore
      }
    });

    es.addEventListener('webhook', (ev) => {
      try {
        const wh = JSON.parse((ev as MessageEvent).data) as WebhookEvent;
        startTransition(() => setWebhooks((prev) => [wh, ...prev].slice(0, 150)));
      } catch {
        // ignore
      }
    });

    return () => es.close();
  }, []);

  const updateSettings = useCallback(
    async (next: AppSettings, persist = true) => {
      setSettings(next);
      applyAppearanceToDom(next);
      if (!persist) return;
      try {
        const res = await api.saveSettings(next);
        setSettings(res.settings);
        setStorage(res.storage);
      } catch (err) {
        pushToast('error', 'Failed to save settings', err instanceof Error ? err.message : undefined);
      }
    },
    [pushToast]
  );

  const settingsRef = useRef(settings);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const setUiZoom = useCallback(
    (nextPercent: number) => {
      const clamped = Math.min(130, Math.max(80, Math.round(nextPercent / 5) * 5));
      const current = settingsRef.current;
      if ((current.appearance.zoomPercent || 100) === clamped) return;
      void updateSettings(
        {
          ...current,
          appearance: {
            ...current.appearance,
            zoomPercent: clamped,
          },
        },
        true
      );
    },
    [updateSettings]
  );

  const adjustUiZoom = useCallback(
    (deltaPercent: number) => {
      const currentZoom = settingsRef.current.appearance.zoomPercent || 100;
      setUiZoom(currentZoom + deltaPercent);
    },
    [setUiZoom]
  );

  const togglePinnedRoute = useCallback(
    (id: RouteId) => {
      const current = settingsRef.current;
      const existing = current.appearance.pinnedRoutes || [];
      const exists = existing.includes(id);
      const nextPinned = exists ? existing.filter((r) => r !== id) : [...existing, id];
      void updateSettings(
        {
          ...current,
          appearance: {
            ...current.appearance,
            pinnedRoutes: nextPinned,
          },
        },
        true
      );
    },
    [updateSettings]
  );

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const k = e.key.toLowerCase();
      if (e.shiftKey && k === 'w') {
        e.preventDefault();
        setWorkbenchOpen((o) => !o);
      } else if (k === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((o) => !o);
      } else if (k === 'b') {
        e.preventDefault();
        setSidebarCollapsed((c) => !c);
      } else if (k === ',') {
        e.preventDefault();
        setRoute('settings');
      } else if (k === '=' || k === '+') {
        e.preventDefault();
        adjustUiZoom(10);
      } else if (k === '-') {
        e.preventDefault();
        adjustUiZoom(-10);
      } else if (k === '0') {
        e.preventDefault();
        setUiZoom(100);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [adjustUiZoom, setRoute, setUiZoom]);

  const resetSettings = useCallback(async () => {
    const res = await api.resetSettings();
    setSettings(res.settings);
    setStorage(res.storage);
    applyAppearanceToDom(res.settings);
    pushToast('info', 'Settings reset to defaults');
  }, [pushToast]);

  const refreshLogs = useCallback(async (serverId = 'all') => {
    const res = await api.listLogs(serverId, 500);
    setLogs(res.logs);
  }, []);

  const clearLogs = useCallback(async (serverId = 'all') => {
    await api.clearLogs(serverId);
    if (serverId === 'all') setLogs([]);
    else setLogs((prev) => prev.filter((l) => l.serverId !== serverId));
  }, []);

  const saveServer = useCallback(
    async (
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
    ) => {
      const res = await api.saveServer(server);
      setServers(res.servers);
      if (res.groups) setGroups(res.groups);
      const alertsRes = await api.listAlerts();
      setActivities(alertsRes.activities);
      return res.server;
    },
    []
  );

  const batchConfigureServers = useCallback(
    async (payload: {
      servers: Array<Partial<ManagedServer>>;
      groupId?: string | null;
      groupName?: string;
      autoAssignPorts?: boolean;
      isolatePartitions?: boolean;
      partitionServices?: {
        redis?: boolean;
        database?: boolean;
        databaseEngine?: DatabasePartitionEngine;
        qdrant?: boolean;
      };
    }) => {
      const res = await api.batchSaveServers(payload);
      setServers(res.servers);
      setGroups(res.groups);
      const alertsRes = await api.listAlerts();
      setActivities(alertsRes.activities);
      return { createdCount: res.createdCount, group: res.group };
    },
    []
  );

  const updateServer = useCallback(async (id: string, patch: Partial<ManagedServer>) => {
    const res = await api.updateServer(id, patch);
    setServers(res.servers);
    if (res.groups) setGroups(res.groups);
  }, []);

  const deleteServer = useCallback(
    async (id: string) => {
      const res = await api.deleteServer(id);
      setServers(res.servers);
      pushToast('info', 'Server removed');
    },
    [pushToast]
  );

  const startServer = useCallback(
    async (id: string) => {
      try {
        const res = await api.startServer(id);
        setServers(res.servers);
        const alertsRes = await api.listAlerts();
        setActivities(alertsRes.activities);
      } catch (err) {
        pushToast('error', 'Failed to start server', err instanceof Error ? err.message : undefined);
      }
    },
    [pushToast]
  );

  const stopServer = useCallback(
    async (id: string) => {
      try {
        const res = await api.stopServer(id);
        setServers(res.servers);
        const alertsRes = await api.listAlerts();
        setActivities(alertsRes.activities);
      } catch (err) {
        pushToast('error', 'Failed to stop server', err instanceof Error ? err.message : undefined);
      }
    },
    [pushToast]
  );

  const restartServer = useCallback(
    async (id: string) => {
      try {
        const res = await api.restartServer(id);
        setServers(res.servers);
        const alertsRes = await api.listAlerts();
        setActivities(alertsRes.activities);
      } catch (err) {
        pushToast('error', 'Failed to restart server', err instanceof Error ? err.message : undefined);
      }
    },
    [pushToast]
  );

  const forceStopServer = useCallback(
    async (id: string) => {
      try {
        const res = await api.forceStopServer(id);
        setServers(res.servers);
        pushToast('warning', 'Force stop (SIGKILL) sent');
      } catch (err) {
        pushToast('error', 'Failed to force-stop server', err instanceof Error ? err.message : undefined);
      }
    },
    [pushToast]
  );

  const checkServerHealth = useCallback(
    async (id: string) => {
      const res = await api.checkServerHealth(id);
      pushToast(res.healthy ? 'success' : 'warning', 'Health Check', res.detail);
      return res;
    },
    [pushToast]
  );

  const saveGroup = useCallback(async (group: Partial<ServerGroup>) => {
    const res = await api.saveGroup(group);
    setGroups(res.groups);
    if (res.servers) setServers(res.servers);
  }, []);

  const deleteGroup = useCallback(async (id: string) => {
    const res = await api.deleteGroup(id);
    setGroups(res.groups);
    if (res.servers) {
      setServers(res.servers);
    } else {
      const sRes = await api.listServers();
      setServers(sRes.servers);
    }
  }, []);

  const groupAction = useCallback(async (id: string, action: 'start' | 'stop' | 'restart') => {
    const res = await api.groupAction(id, action);
    setServers(res.servers);
    return { ok: res.ok, results: res.results };
  }, []);

  const saveRemote = useCallback(async (remote: Partial<RemoteServer>) => {
    const res = await api.saveRemote(remote);
    setRemotes(res.remotes);
  }, []);

  const probeRemote = useCallback(async (id: string) => {
    const res = await api.probeRemote(id);
    setRemotes(res.remotes);
    if (res.remote.status === 'online') {
      pushToast('success', `${res.remote.name} reachable`, `TCP latency ${res.remote.latencyMs} ms`);
    } else {
      pushToast('warning', `${res.remote.name} unreachable`, res.error || 'Connection failed');
    }
  }, [pushToast]);

  const deleteRemote = useCallback(async (id: string) => {
    const res = await api.deleteRemote(id);
    setRemotes(res.remotes);
  }, []);

  const saveEnvVar = useCallback(async (item: Partial<EnvVariable>) => {
    const res = await api.saveEnvironment(item);
    setEnvVars(res.variables);
  }, []);

  const importEnvVars = useCallback(async (scope: string, raw: string) => {
    const res = await api.importEnvironments(scope, raw);
    setEnvVars(res.variables);
    return res.imported;
  }, []);

  const deleteEnvVar = useCallback(async (id: string) => {
    const res = await api.deleteEnvironment(id);
    setEnvVars(res.variables);
  }, []);

  const ackAlert = useCallback(async (id: string) => {
    const res = await api.acknowledgeAlert(id);
    setAlerts(res.alerts);
  }, []);

  const ackAllAlerts = useCallback(async () => {
    const res = await api.acknowledgeAllAlerts();
    setAlerts(res.alerts);
  }, []);

  const clearAlerts = useCallback(async () => {
    const res = await api.clearAlerts();
    setAlerts(res.alerts);
  }, []);

  const refreshAlerts = useCallback(async () => {
    const res = await api.listAlerts();
    setAlerts(res.alerts);
    setActivities(res.activities);
  }, []);

  const refreshIncidents = useCallback(async () => {
    const res = await api.listIncidents(100);
    setIncidents(res.incidents);
  }, []);

  const refreshWebhooks = useCallback(async () => {
    const res = await api.listWebhooks();
    setWebhooks(res.webhooks);
  }, []);

  const clearWebhooks = useCallback(async () => {
    const res = await api.clearWebhooks();
    setWebhooks(res.webhooks);
  }, []);

  const value = useMemo<ServerHubContextValue>(
    () => ({
      route,
      setRoute,
      sidebarCollapsed,
      setSidebarCollapsed,
      commandPaletteOpen,
      setCommandPaletteOpen,
      commandPaletteQuery,
      setCommandPaletteQuery,
      openCommandPalette,
      workbenchOpen,
      setWorkbenchOpen,
      togglePinnedRoute,
      addServerModalOpen,
      setAddServerModalOpen,
      importConfigModalOpen,
      setImportConfigModalOpen,
      loading,
      streamConnected,
      settings,
      storage,
      metrics,
      metricsHistory,
      servers,
      groups,
      remotes,
      envVars,
      alerts,
      activities,
      logs,
      incidents,
      webhooks,
      apiReplayDraft,
      setApiReplayDraft,
      detectedRuntimes,
      selectedControlServerId,
      setSelectedControlServerId,
      updateSettings,
      setUiZoom,
      adjustUiZoom,
      resetSettings,
      refreshAll,
      refreshRuntimes,
      refreshLogs,
      clearLogs,
      saveServer,
      batchConfigureServers,
      updateServer,
      deleteServer,
      startServer,
      stopServer,
      forceStopServer,
      restartServer,
      checkServerHealth,
      saveGroup,
      deleteGroup,
      groupAction,
      saveRemote,
      probeRemote,
      deleteRemote,
      saveEnvVar,
      importEnvVars,
      deleteEnvVar,
      ackAlert,
      ackAllAlerts,
      clearAlerts,
      refreshAlerts,
      refreshIncidents,
      refreshWebhooks,
      clearWebhooks,
    }),
    [
      route,
      setRoute,
      sidebarCollapsed,
      commandPaletteOpen,
      commandPaletteQuery,
      openCommandPalette,
      workbenchOpen,
      togglePinnedRoute,
      addServerModalOpen,
      importConfigModalOpen,
      loading,
      streamConnected,
      settings,
      storage,
      metrics,
      metricsHistory,
      servers,
      groups,
      remotes,
      envVars,
      alerts,
      activities,
      logs,
      incidents,
      webhooks,
      apiReplayDraft,
      detectedRuntimes,
      selectedControlServerId,
      updateSettings,
      setUiZoom,
      adjustUiZoom,
      resetSettings,
      refreshAll,
      refreshRuntimes,
      refreshLogs,
      clearLogs,
      saveServer,
      batchConfigureServers,
      updateServer,
      deleteServer,
      startServer,
      stopServer,
      forceStopServer,
      restartServer,
      checkServerHealth,
      saveGroup,
      deleteGroup,
      groupAction,
      saveRemote,
      probeRemote,
      deleteRemote,
      saveEnvVar,
      importEnvVars,
      deleteEnvVar,
      ackAlert,
      ackAllAlerts,
      clearAlerts,
      refreshAlerts,
      refreshIncidents,
      refreshWebhooks,
      clearWebhooks,
    ]
  );

  return <ServerHubContext.Provider value={value}>{children}</ServerHubContext.Provider>;
}

export function useServerHub() {
  const ctx = useContext(ServerHubContext);
  if (!ctx) throw new Error('useServerHub must be used within ServerHubProvider');
  return ctx;
}
