import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { DEFAULT_SETTINGS } from '../shared/defaults';
import type {
  ActivityItem,
  AlertItem,
  AppSettings,
  DetectedRuntimeInfo,
  EnvVariable,
  HostMetricsSnapshot,
  LogEntry,
  ManagedServer,
  MonoFontChoice,
  RemoteServer,
  RouteId,
  ServerGroup,
  StorageStats,
} from '../shared/types';
import { api } from '../lib/api';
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
  detectedRuntimes: DetectedRuntimeInfo[];

  updateSettings: (next: AppSettings, persist?: boolean) => Promise<void>;
  resetSettings: () => Promise<void>;
  refreshAll: () => Promise<void>;
  refreshRuntimes: () => Promise<void>;
  refreshLogs: (serverId?: string) => Promise<void>;
  clearLogs: (serverId?: string) => Promise<void>;
  saveServer: (server: Partial<ManagedServer>) => Promise<ManagedServer>;
  batchConfigureServers: (payload: {
    servers: Array<Partial<ManagedServer>>;
    groupId?: string | null;
    groupName?: string;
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
  groupAction: (id: string, action: 'start' | 'stop' | 'restart') => Promise<void>;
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
}

const ServerHubContext = createContext<ServerHubContextValue | null>(null);

const MONO_FONT_MAP: Record<MonoFontChoice, string> = {
  jetbrains: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
  'ibm-plex': '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
  'fira-code': '"Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace',
};

function applyAppearanceToDom(settings: AppSettings) {
  const root = document.documentElement;
  const { theme, accentColor, density, fontSize, monoFont, reducedMotion, glassEffects } =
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

  root.style.setProperty('--accent', accentColor || '#14B8A6');
  root.style.setProperty('--accent-contrast', resolvedTheme === 'light' ? '#ffffff' : '#042f2e');
  root.style.setProperty('--ui-font-size', `${fontSize || 14}px`);
  root.style.setProperty('--mono-font-family', MONO_FONT_MAP[monoFont] || MONO_FONT_MAP.jetbrains);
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
  const [detectedRuntimes, setDetectedRuntimes] = useState<DetectedRuntimeInfo[]>([]);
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

  // Apply appearance dynamically & respond to OS color scheme changes when theme === 'system'
  useEffect(() => {
    applyAppearanceToDom(settings);
    maxLogBufferRef.current = settings.logs.maxBufferLines || 2000;
    if (settings.appearance.theme !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyAppearanceToDom(settings);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [settings]);

  // Live SSE subscription
  useEffect(() => {
    const es = new EventSource('/api/stream');
    es.onopen = () => setStreamConnected(true);
    es.onerror = () => setStreamConnected(false);

    es.addEventListener('metrics', (ev) => {
      try {
        const snapshot = JSON.parse((ev as MessageEvent).data) as HostMetricsSnapshot;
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
      } catch {
        // ignore parse errors
      }
    });

    es.addEventListener('servers', (ev) => {
      try {
        const list = JSON.parse((ev as MessageEvent).data) as ManagedServer[];
        setServers(list);
      } catch {
        // ignore
      }
    });

    es.addEventListener('log', (ev) => {
      try {
        const entry = JSON.parse((ev as MessageEvent).data) as LogEntry;
        setLogs((prev) => {
          const next = [...prev, entry];
          const max = maxLogBufferRef.current || 2000;
          return next.length > max ? next.slice(next.length - max) : next;
        });
      } catch {
        // ignore
      }
    });

    es.addEventListener('alerts', (ev) => {
      try {
        const nextAlerts = JSON.parse((ev as MessageEvent).data) as AlertItem[];
        setAlerts(nextAlerts);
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

    return () => es.close();
  }, []);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const k = e.key.toLowerCase();
      if (k === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((o) => !o);
      } else if (k === 'b') {
        e.preventDefault();
        setSidebarCollapsed((c) => !c);
      } else if (k === ',') {
        e.preventDefault();
        setRoute('settings');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setRoute]);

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
    async (server: Partial<ManagedServer>) => {
      const res = await api.saveServer(server);
      setServers(res.servers);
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
  }, []);

  const deleteGroup = useCallback(async (id: string) => {
    const res = await api.deleteGroup(id);
    setGroups(res.groups);
    const sRes = await api.listServers();
    setServers(sRes.servers);
  }, []);

  const groupAction = useCallback(async (id: string, action: 'start' | 'stop' | 'restart') => {
    const res = await api.groupAction(id, action);
    setServers(res.servers);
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

  return (
    <ServerHubContext.Provider
      value={{
        route,
        setRoute,
        sidebarCollapsed,
        setSidebarCollapsed,
        commandPaletteOpen,
        setCommandPaletteOpen,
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
        detectedRuntimes,
        updateSettings,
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
      }}
    >
      {children}
    </ServerHubContext.Provider>
  );
}

export function useServerHub() {
  const ctx = useContext(ServerHubContext);
  if (!ctx) throw new Error('useServerHub must be used within ServerHubProvider');
  return ctx;
}
