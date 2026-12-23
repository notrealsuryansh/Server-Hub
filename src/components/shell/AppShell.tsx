import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  Blocks,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Cpu,
  FolderOpen,
  GitBranch,
  Globe,
  KeyRound,
  Layers,
  LayoutDashboard,
  Menu,
  Minus,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Plus,
  RotateCw,
  ScrollText,
  Search,
  Send,
  Server,
  Settings,
  Square,
  Stethoscope,
  Terminal,
  X,
} from 'lucide-react';
import type { RouteId } from '../../shared/types';
import { detectClientOs } from '../../lib/format';
import {
  nativeWindowCloseOrHide,
  nativeWindowMinimize,
  nativeWindowToggleFullscreen,
  nativeWindowToggleMaximize,
} from '../../lib/tauriBridge';
import { useServerHub } from '../../context/ServerHubContext';
import { FloatingServerControlBar, TrafficLightControls } from '../ui/LiquidGlass';
import { SplitWorkbench } from './SplitWorkbench';

interface NavItem {
  id: RouteId;
  label: string;
  icon: typeof LayoutDashboard;
}

interface NavSection {
  id: string;
  label: string;
  items: NavItem[];
}

const NAV_SECTIONS: NavSection[] = [
  {
    id: 'workspace',
    label: 'Workspace',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'servers', label: 'Servers', icon: Server },
      { id: 'groups', label: 'Groups', icon: Layers },
      { id: 'doctor', label: 'Server Doctor', icon: Stethoscope },
    ],
  },
  {
    id: 'observe',
    label: 'Observe',
    items: [
      { id: 'logs', label: 'Logs', icon: ScrollText },
      { id: 'metrics', label: 'Metrics', icon: Activity },
      { id: 'processes', label: 'Processes', icon: Cpu },
      { id: 'ports', label: 'Ports', icon: Network },
      { id: 'alerts', label: 'Alerts', icon: Bell },
    ],
  },
  {
    id: 'developer',
    label: 'Developer',
    items: [
      { id: 'git', label: 'Git Manager', icon: GitBranch },
      { id: 'api-client', label: 'API Client', icon: Send },
      { id: 'files', label: 'Files', icon: FolderOpen },
      { id: 'terminal', label: 'Terminal', icon: Terminal },
      { id: 'mcp', label: 'MCP Server', icon: Blocks },
    ],
  },
  {
    id: 'infrastructure',
    label: 'Infrastructure',
    items: [
      { id: 'remote', label: 'Remote Servers', icon: Globe },
      { id: 'environments', label: 'Environments', icon: KeyRound },
    ],
  },
];

const QUICK_ROUTES: Array<{ id: RouteId; label: string }> = [
  { id: 'dashboard', label: 'Overview' },
  { id: 'servers', label: 'Servers' },
  { id: 'logs', label: 'Logs' },
  { id: 'git', label: 'Git' },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const {
    route,
    setRoute,
    sidebarCollapsed,
    setSidebarCollapsed,
    openCommandPalette,
    workbenchOpen,
    setWorkbenchOpen,
    togglePinnedRoute,
    setAddServerModalOpen,
    refreshAll,
    settings,
    metrics,
    servers,
    groups,
    remotes,
    alerts,
    incidents,
    streamConnected,
    selectedControlServerId,
    setSelectedControlServerId,
    startServer,
    stopServer,
    restartServer,
    updateStatus,
    openUpdateWizard,
    notFoundPath,
    loading,
  } = useServerHub();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [sidebarFilter, setSidebarFilter] = useState('');
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [windowFocused, setWindowFocused] = useState(true);
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );
  const [customSidebarWidth, setCustomSidebarWidth] = useState<number | null>(null);
  const resizingSidebarRef = useRef(false);

  // Track viewport width so sidebar and controls adapt smoothly to half-screen and compact sizes
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Track window focus so macOS traffic lights dim naturally when window loses focus
  useEffect(() => {
    const onFocus = () => setWindowFocused(true);
    const onBlur = () => setWindowFocused(false);
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  // Resizable desktop sidebar edge drag
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!resizingSidebarRef.current) return;
      const next = Math.min(300, Math.max(204, e.clientX - 10));
      setCustomSidebarWidth(next);
    };
    const onUp = () => {
      if (resizingSidebarRef.current) {
        resizingSidebarRef.current = false;
        document.body.style.cursor = '';
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  // Route navigation history for Back / Forward Liquid Glass toolbar capsule
  const historyRef = useRef<{ stack: RouteId[]; index: number }>({
    stack: [route],
    index: 0,
  });
  const navigatingHistoryRef = useRef(false);
  const [, setHistoryTick] = useState(0);

  useEffect(() => {
    if (navigatingHistoryRef.current) {
      navigatingHistoryRef.current = false;
      return;
    }
    const cur = historyRef.current;
    if (cur.stack[cur.index] !== route) {
      const nextStack = [...cur.stack.slice(0, cur.index + 1), route];
      historyRef.current = { stack: nextStack, index: nextStack.length - 1 };
      setHistoryTick((t) => t + 1);
    }
  }, [route]);

  const canGoBack = historyRef.current.index > 0;
  const canGoForward = historyRef.current.index < historyRef.current.stack.length - 1;

  const goBack = () => {
    if (!canGoBack) return;
    navigatingHistoryRef.current = true;
    const nextIdx = historyRef.current.index - 1;
    historyRef.current.index = nextIdx;
    setRoute(historyRef.current.stack[nextIdx]);
    setHistoryTick((t) => t + 1);
  };

  const goForward = () => {
    if (!canGoForward) return;
    navigatingHistoryRef.current = true;
    const nextIdx = historyRef.current.index + 1;
    historyRef.current.index = nextIdx;
    setRoute(historyRef.current.stack[nextIdx]);
    setHistoryTick((t) => t + 1);
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshAll();
    } finally {
      setTimeout(() => setRefreshing(false), 350);
    }
  };

  const glassEnabled = settings.appearance.glassEffects;

  const windowControlStyle = useMemo(() => {
    const pref = settings.general.windowControls;
    if (pref !== 'auto') return pref;
    const os = detectClientOs();
    return os === 'windows' ? 'windows' : 'macos';
  }, [settings.general.windowControls]);

  const unackedAlerts = useMemo(
    () => alerts.filter((a) => !a.acknowledged).length,
    [alerts]
  );

  const openIncidents = useMemo(
    () => incidents.filter((i) => !i.resolved).length,
    [incidents]
  );

  const getBadgeCount = (id: RouteId): number | null => {
    if (id === 'servers' && servers.length > 0) return servers.length;
    if (id === 'groups' && groups.length > 0) return groups.length;
    if (id === 'remote' && remotes.length > 0) return remotes.length;
    if (id === 'doctor' && openIncidents > 0) return openIncidents;
    if (id === 'alerts' && unackedAlerts > 0) return unackedAlerts;
    return null;
  };

  const handleWindowClose = () => {
    void nativeWindowCloseOrHide(settings.general.minimizeToTray, () => setRoute('dashboard'));
  };

  const handleWindowMinimize = () => {
    void nativeWindowMinimize(() => setSidebarCollapsed((c) => !c));
  };

  const toggleFullscreen = () => {
    void nativeWindowToggleFullscreen(() => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });
  };

  const handleWindowToggleMaximize = () => {
    void nativeWindowToggleMaximize(() => {
      toggleFullscreen();
    });
  };

  const desktopSidebarWidth = useMemo(() => {
    if (sidebarCollapsed) return 72;
    const maxForViewport = viewportWidth < 960 ? 204 : 280;
    if (customSidebarWidth) return Math.min(customSidebarWidth, maxForViewport);
    if (settings.appearance.sidebarWidth === 'compact') return Math.min(210, maxForViewport);
    if (settings.appearance.sidebarWidth === 'wide') return Math.min(260, maxForViewport);
    return Math.min(230, maxForViewport);
  }, [customSidebarWidth, settings.appearance.sidebarWidth, sidebarCollapsed, viewportWidth]);

  const filteredSections = useMemo(() => {
    const q = sidebarFilter.trim().toLowerCase();
    if (!q) return NAV_SECTIONS;
    return NAV_SECTIONS.map((sec) => ({
      ...sec,
      items: sec.items.filter((it) => it.label.toLowerCase().includes(q)),
    })).filter((sec) => sec.items.length > 0);
  }, [sidebarFilter]);

  const navItemLookup = useMemo(() => {
    const map = new Map<RouteId, NavItem>();
    for (const sec of NAV_SECTIONS) {
      for (const item of sec.items) map.set(item.id, item);
    }
    map.set('settings', { id: 'settings', label: 'Settings', icon: Settings });
    return map;
  }, []);

  const pinnedItems = useMemo(() => {
    const ids = settings.appearance.pinnedRoutes || [];
    return ids.map((id) => navItemLookup.get(id)).filter((item): item is NavItem => Boolean(item));
  }, [navItemLookup, settings.appearance.pinnedRoutes]);

  const toggleSection = (id: string) => {
    setCollapsedSections((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderSidebarContent = (isMobile = false) => {
    const collapsed = !isMobile && sidebarCollapsed;
    return (
      <div
        className={`flex flex-col h-full select-none ${
          glassEnabled
            ? 'rounded-[24px] border border-border-subtle liquid-glass-panel overflow-hidden'
            : 'bg-sidebar border-r border-border-subtle'
        }`}
      >
        {/* Native Draggable Title Strip + Apple Traffic Lights */}
        <div
          data-tauri-drag-region="true"
          onDoubleClick={(e) => {
            if ((e.target as HTMLElement).closest('button')) return;
            handleWindowToggleMaximize();
          }}
          className={`flex items-center h-12 px-3.5 shrink-0 ${
            collapsed ? 'justify-center' : 'justify-between gap-2'
          }`}
        >
          {!collapsed && windowControlStyle === 'macos' && (
            <TrafficLightControls
              windowFocused={windowFocused}
              onClose={handleWindowClose}
              onMinimize={handleWindowMinimize}
              onMaximize={toggleFullscreen}
            />
          )}

          <button
            type="button"
            onClick={() => {
              setRoute('dashboard');
              if (isMobile) setMobileMenuOpen(false);
            }}
            className="flex items-center gap-2 text-left cursor-pointer min-w-0 rounded-lg px-1 py-0.5 focus-visible:outline-2 focus-visible:outline-accent"
          >
            <span className="w-7 h-7 rounded-lg bg-[var(--accent-fill)]/15 border border-[var(--accent)]/35 flex items-center justify-center text-[var(--accent-text)] shrink-0">
              <Server className="w-4 h-4" />
            </span>
            {!collapsed && (
              <span className="text-[15.5px] font-bold tracking-tight text-primary truncate">
                ServerHub
              </span>
            )}
          </button>
        </div>

        {/* Pill-Shaped Sidebar Search (filters views live + Enter launches global Spotlight search) */}
        {!collapsed && (
          <div className="px-3 pb-2">
            <div className="relative flex items-center">
              <Search className="w-4 h-4 text-muted absolute left-3 pointer-events-none" />
              <input
                type="text"
                aria-label="Filter navigation"
                value={sidebarFilter}
                onChange={(e) => setSidebarFilter(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && sidebarFilter.trim()) {
                    e.preventDefault();
                    openCommandPalette(sidebarFilter.trim());
                    if (isMobile) setMobileMenuOpen(false);
                  } else if (e.key === 'Escape' && sidebarFilter) {
                    setSidebarFilter('');
                  }
                }}
                placeholder="Search"
                className="h-8.5 w-full rounded-full liquid-glass-search-well pl-9 pr-7 text-[12.5px] text-primary placeholder:text-muted focus:outline-none focus:border-accent transition-colors"
              />
              {sidebarFilter && (
                <button
                  type="button"
                  onClick={() => setSidebarFilter('')}
                  aria-label="Clear navigation filter"
                  className="absolute right-2.5 p-0.5 rounded-full text-muted hover:text-primary cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Collapsible Grouped Navigation */}
        <nav aria-label="Primary Navigation" className="flex-1 min-h-0 overflow-y-auto px-2.5 pb-1.5 space-y-1.5">
          {!collapsed && !sidebarFilter && pinnedItems.length > 0 && (
            <div className="space-y-0.5 pb-1 border-b border-border-subtle/70">
              <div className="w-full flex items-center justify-between px-2.5 py-0.5 text-[11px] font-semibold text-muted">
                <span>Pinned</span>
                <span className="font-mono text-[10px]">{pinnedItems.length}</span>
              </div>
              {pinnedItems.map((item) => {
                const Icon = item.icon;
                const active = !notFoundPath && route === item.id;
                const badge = getBadgeCount(item.id);
                return (
                  <div
                    key={`pinned-${item.id}`}
                    className={`group/nav apple-btn w-full h-[32px] flex items-center rounded-xl transition-colors duration-150 ${
                      active
                        ? glassEnabled
                          ? 'liquid-glass-active-pill text-primary font-semibold'
                          : 'bg-elevated text-primary border border-border-subtle font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.05)]'
                        : 'apple-btn-ghost text-secondary hover:text-primary border border-transparent'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setRoute(item.id);
                        if (isMobile) setMobileMenuOpen(false);
                      }}
                      className="flex-1 h-full flex items-center gap-2.5 min-w-0 pl-2.5 pr-1 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-accent rounded-l-xl"
                    >
                      <Icon
                        className={`w-[19px] h-[19px] shrink-0 ${
                          active ? 'text-[var(--accent-text)]' : 'text-secondary'
                        }`}
                      />
                      <span className="text-[13px] font-medium truncate">{item.label}</span>
                    </button>
                    <div className="flex items-center gap-1 pr-1.5 shrink-0">
                      {badge !== null && (
                        <span
                          className={`text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded-md ${
                            item.id === 'alerts' && unackedAlerts > 0
                              ? 'bg-error/15 text-error'
                              : 'text-muted'
                          }`}
                        >
                          {badge}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => togglePinnedRoute(item.id)}
                        title={`Unpin ${item.label}`}
                        aria-label={`Unpin ${item.label}`}
                        className="opacity-0 group-hover/nav:opacity-100 focus-visible:opacity-100 p-0.5 rounded text-[var(--accent-text)] hover:text-primary transition-opacity cursor-pointer"
                      >
                        <Pin className="w-3.5 h-3.5 fill-current" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {filteredSections.map((section) => {
            const isSecCollapsed = Boolean(collapsedSections[section.id]) && !sidebarFilter;
            return (
              <div key={section.id} className="space-y-0.5">
                {!collapsed && (
                  <button
                    type="button"
                    onClick={() => toggleSection(section.id)}
                    aria-expanded={!isSecCollapsed}
                    className="w-full flex items-center justify-between px-2.5 py-0.5 text-[11px] font-semibold text-muted hover:text-secondary transition-colors cursor-pointer"
                  >
                    <span>{section.label}</span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform duration-150 ${
                        isSecCollapsed ? '-rotate-90' : ''
                      }`}
                    />
                  </button>
                )}

                {(!isSecCollapsed || collapsed) &&
                  section.items.map((item) => {
                    const Icon = item.icon;
                    const active = !notFoundPath && route === item.id;
                    const badge = getBadgeCount(item.id);
                    const isPinned = (settings.appearance.pinnedRoutes || []).includes(item.id);
                    if (collapsed) {
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setRoute(item.id);
                            if (isMobile) setMobileMenuOpen(false);
                          }}
                          title={item.label}
                          className={`apple-btn w-full h-[34px] flex items-center justify-center px-0 rounded-xl transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-accent ${
                            active
                              ? glassEnabled
                                ? 'liquid-glass-active-pill text-primary font-semibold'
                                : 'bg-elevated text-primary border border-border-subtle font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.05)]'
                              : 'apple-btn-ghost text-secondary hover:text-primary border border-transparent'
                          }`}
                        >
                          <Icon
                            className={`w-[20px] h-[20px] shrink-0 ${
                              active ? 'text-[var(--accent-text)]' : 'text-secondary'
                            }`}
                          />
                        </button>
                      );
                    }
                    return (
                      <div
                        key={item.id}
                        className={`group/nav apple-btn w-full h-[32px] flex items-center rounded-xl transition-colors duration-150 ${
                          active
                            ? glassEnabled
                              ? 'liquid-glass-active-pill text-primary font-semibold'
                              : 'bg-elevated text-primary border border-border-subtle font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.05)]'
                            : 'apple-btn-ghost text-secondary hover:text-primary border border-transparent'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setRoute(item.id);
                            if (isMobile) setMobileMenuOpen(false);
                          }}
                          className="flex-1 h-full flex items-center gap-2.5 min-w-0 pl-2.5 pr-1 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-accent rounded-l-xl"
                        >
                          <Icon
                            className={`w-[19px] h-[19px] shrink-0 ${
                              active ? 'text-[var(--accent-text)]' : 'text-secondary'
                            }`}
                          />
                          <span className="text-[13px] font-medium truncate">{item.label}</span>
                        </button>
                        <div className="flex items-center gap-1 pr-1.5 shrink-0">
                          {badge !== null && (
                            <span
                              className={`text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded-md ${
                                item.id === 'alerts' && unackedAlerts > 0
                                  ? 'bg-error/15 text-error'
                                  : 'text-muted'
                              }`}
                            >
                              {badge}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => togglePinnedRoute(item.id)}
                            title={isPinned ? `Unpin ${item.label}` : `Pin ${item.label}`}
                            aria-label={isPinned ? `Unpin ${item.label}` : `Pin ${item.label}`}
                            className={`p-0.5 rounded transition-opacity cursor-pointer ${
                              isPinned
                                ? 'opacity-80 hover:opacity-100 text-[var(--accent-text)]'
                                : 'opacity-0 group-hover/nav:opacity-100 focus-visible:opacity-100 text-muted hover:text-primary'
                            }`}
                          >
                            <Pin className={`w-3.5 h-3.5 ${isPinned ? 'fill-current' : ''}`} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
              </div>
            );
          })}

          {!collapsed && sidebarFilter.trim().length > 0 && (
            <button
              type="button"
              onClick={() => {
                openCommandPalette(sidebarFilter.trim());
                if (isMobile) setMobileMenuOpen(false);
              }}
              className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-[12px] font-medium text-[var(--accent-text)] bg-elevated/70 hover:bg-elevated border border-border-subtle transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 truncate">
                <Search className="w-4 h-4 shrink-0" />
                <span className="truncate">Search all for "{sidebarFilter.trim()}"</span>
              </span>
              <ChevronRight className="w-4 h-4 shrink-0" />
            </button>
          )}
        </nav>

        {/* Bottom Settings + Compact Host Summary */}
        <div className="px-2.5 pb-2.5 pt-1.5 border-t border-border-subtle space-y-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setRoute('settings');
              if (isMobile) setMobileMenuOpen(false);
            }}
            title={collapsed ? 'Settings' : undefined}
            className={`apple-btn w-full h-9 flex items-center rounded-xl transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-accent ${
              collapsed ? 'justify-center px-0' : 'gap-2.5 px-2.5'
            } ${
              route === 'settings'
                ? glassEnabled
                  ? 'liquid-glass-active-pill text-primary font-semibold'
                  : 'bg-elevated text-primary border border-border-subtle font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.05)]'
                : 'apple-btn-ghost text-secondary hover:text-primary border border-transparent'
            }`}
          >
            <Settings
              className={`w-[19px] h-[19px] shrink-0 ${
                route === 'settings' ? 'text-[var(--accent-text)]' : 'text-secondary'
              }`}
            />
            {!collapsed && <span className="text-[13px] font-medium truncate">Settings</span>}
            {!collapsed && updateStatus?.status === 'available' && (
              <span
                className="ml-auto inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-[var(--accent-fill)]/20 text-[var(--accent-text)] shrink-0"
                title={`Update v${updateStatus.latestVersion} available`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]" />
                Upd
              </span>
            )}
          </button>

          {!collapsed && (
            <div className="rounded-2xl border border-border-subtle bg-surface/80 dark:bg-elevated/45 px-3 py-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-[12px]">
                <span className="font-medium text-primary">Host System</span>
                <span className="inline-flex items-center gap-1 text-[11px] text-secondary">
                  <Activity
                    className={`w-4 h-4 ${
                      streamConnected ? 'text-success' : 'text-warning'
                    }`}
                    aria-hidden="true"
                  />
                  {streamConnected ? 'Live' : 'Syncing'}
                </span>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-muted">CPU</span>
                  <span className="font-mono tabular-nums text-secondary">
                    {metrics ? `${metrics.cpuPercent.toFixed(0)}%` : '—'}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-[var(--bar-track)] overflow-hidden">
                  <div
                    className="h-full w-full origin-left rounded-full bg-accent transition-transform duration-300"
                    style={{ transform: `scaleX(${Math.min(100, metrics?.cpuPercent || 0) / 100})` }}
                  />
                </div>

                <div className="flex items-center justify-between text-[11px] pt-0.5">
                  <span className="text-muted">RAM</span>
                  <span className="font-mono tabular-nums text-secondary">
                    {metrics ? `${metrics.ramPercent.toFixed(0)}%` : '—'}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-[var(--bar-track)] overflow-hidden">
                  <div
                    className="h-full w-full origin-left rounded-full bg-sky-500 dark:bg-sky-400 transition-transform duration-300"
                    style={{ transform: `scaleX(${Math.min(100, metrics?.ramPercent || 0) / 100})` }}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      className={`h-screen w-screen flex overflow-hidden bg-app text-primary liquid-glass-canvas ${
        glassEnabled ? 'md:p-2.5 md:gap-2' : ''
      }`}
    >
      {/* Desktop Resizable Sidebar */}
      <aside
        className="hidden md:flex shrink-0 h-full relative"
        style={{ width: desktopSidebarWidth }}
      >
        <div className="w-full h-full">{renderSidebarContent(false)}</div>
        {!sidebarCollapsed && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            onMouseDown={() => {
              resizingSidebarRef.current = true;
              document.body.style.cursor = 'col-resize';
            }}
            onDoubleClick={() => setCustomSidebarWidth(null)}
            title="Drag to resize sidebar (double-click to reset)"
            className="w-1.5 -mr-1 cursor-col-resize hover:bg-accent/35 rounded-full transition-colors shrink-0 z-10"
          />
        )}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 md:hidden bg-slate-900/35 dark:bg-black/65 flex p-2.5"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMobileMenuOpen(false);
          }}
        >
          <div className="w-64 h-full">{renderSidebarContent(true)}</div>
        </div>
      )}

      {/* Main Content Canvas (Fixed draggable titlebar above scrollable content viewport) */}
      <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden relative bg-transparent">
        <header
          data-tauri-drag-region="true"
          onDoubleClick={(e) => {
            const target = e.target as HTMLElement;
            if (target.closest('button') || target.closest('[data-tauri-drag-region="false"]')) return;
            handleWindowToggleMaximize();
          }}
          className={`desktop-titlebar shrink-0 z-20 flex items-center justify-between gap-2 px-3 sm:px-3.5 h-[42px] select-none overflow-hidden ${
            glassEnabled ? 'liquid-glass-top-edge' : 'bg-sidebar border-b border-border-subtle'
          }`}
        >
          <div
            data-tauri-drag-region="false"
            className="desktop-no-drag flex items-center gap-2 shrink-0 min-w-0"
          >
            {windowControlStyle === 'macos' && (sidebarCollapsed || viewportWidth < 768) && (
              <div className="desktop-window-controls flex items-center px-2 h-8 rounded-full shrink-0">
                <TrafficLightControls
                  windowFocused={windowFocused}
                  onClose={handleWindowClose}
                  onMinimize={handleWindowMinimize}
                  onMaximize={handleWindowToggleMaximize}
                />
              </div>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((o) => !o)}
              aria-label="Toggle navigation menu"
              className={`md:hidden w-8 h-8 shrink-0 inline-flex items-center justify-center rounded-full text-secondary hover:text-primary cursor-pointer ${
                glassEnabled ? 'liquid-glass-pill' : 'bg-surface border border-border-subtle hover:bg-hover shadow-[0_1px_2px_rgba(15,23,42,0.04)]'
              }`}
            >
              <Menu className="w-[17px] h-[17px]" />
            </button>

            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              title={sidebarCollapsed ? 'Expand sidebar (Ctrl+B)' : 'Collapse sidebar (Ctrl+B)'}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className={`hidden md:inline-flex w-8 h-8 shrink-0 items-center justify-center rounded-full text-secondary hover:text-primary transition-colors cursor-pointer ${
                glassEnabled ? 'liquid-glass-pill' : 'bg-surface border border-border-subtle hover:bg-hover shadow-[0_1px_2px_rgba(15,23,42,0.04)]'
              }`}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-[17px] h-[17px]" />
              ) : (
                <PanelLeftClose className="w-[17px] h-[17px]" />
              )}
            </button>

            <div
              className={`hidden sm:inline-flex items-center h-8 px-1 rounded-full gap-0.5 shrink-0 ${
                glassEnabled ? 'liquid-glass-pill' : 'bg-surface border border-border-subtle shadow-[0_1px_2px_rgba(15,23,42,0.04)]'
              }`}
            >
              <button
                type="button"
                onClick={goBack}
                disabled={!canGoBack}
                aria-label="Go back"
                title="Back"
                className="apple-btn apple-btn-ghost w-6 h-6 inline-flex items-center justify-center rounded-full disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={goForward}
                disabled={!canGoForward}
                aria-label="Go forward"
                title="Forward"
                className="apple-btn apple-btn-ghost w-6 h-6 inline-flex items-center justify-center rounded-full disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleRefresh}
                aria-label="Refresh host telemetry"
                title="Refresh telemetry"
                className="apple-btn apple-btn-ghost w-6 h-6 inline-flex items-center justify-center rounded-full cursor-pointer"
              >
                <RotateCw className={`w-[15px] h-[15px] ${refreshing ? 'animate-spin motion-reduce:animate-none' : ''}`} />
              </button>
            </div>
          </div>

          {/* Right-aligned Switcher Capsule + Utility Buttons (gap 8px, flex-shrink-0, zero overlap) */}
          <div
            data-tauri-drag-region="false"
            className="desktop-no-drag flex items-center gap-2 ml-auto shrink-0 min-w-0"
          >
            <div
              className={`hidden xl:inline-flex items-center h-8 p-0.5 rounded-full gap-1 shrink-0 ${
                glassEnabled ? 'liquid-glass-pill' : 'bg-elevated border border-border-subtle'
              }`}
            >
              {QUICK_ROUTES.map((qr) => {
                const active = !notFoundPath && route === qr.id;
                return (
                  <button
                    key={qr.id}
                    type="button"
                    onClick={() => setRoute(qr.id)}
                    className={`apple-segment-item h-7 px-3 rounded-full text-[11.5px] whitespace-nowrap shrink-0 truncate cursor-pointer ${
                      active
                        ? glassEnabled
                          ? 'liquid-glass-active-pill text-primary font-semibold'
                          : 'bg-surface text-primary font-semibold border border-border-subtle shadow-[0_1px_3px_rgba(15,23,42,0.08)]'
                        : 'text-secondary font-medium hover:text-primary'
                    }`}
                  >
                    {qr.label}
                  </button>
                );
              })}
            </div>

            {updateStatus?.status === 'available' && (
              <button
                type="button"
                onClick={() => openUpdateWizard()}
                title={`Update ServerHub to v${updateStatus.latestVersion}`}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[11.5px] font-semibold shrink-0 whitespace-nowrap bg-[var(--accent-fill)]/15 border border-[var(--accent)]/40 text-[var(--accent-text)] hover:bg-[var(--accent-fill)]/25 transition-colors cursor-pointer"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] shrink-0" />
                <span className="truncate max-w-[110px]">Update v{updateStatus.latestVersion}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setWorkbenchOpen((o) => !o)}
              aria-label="Toggle Split-View Workbench (Ctrl+Shift+W)"
              title="Split-View Workbench (Ctrl+Shift+W)"
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[11.5px] font-medium shrink-0 whitespace-nowrap transition-colors cursor-pointer ${
                workbenchOpen
                  ? glassEnabled
                    ? 'liquid-glass-active-pill text-[var(--accent-text)] font-semibold'
                    : 'bg-surface border border-accent text-[var(--accent-text)] font-semibold'
                  : glassEnabled
                  ? 'liquid-glass-pill text-secondary hover:text-primary'
                  : 'bg-surface border border-border-subtle text-secondary hover:text-primary hover:bg-hover shadow-[0_1px_2px_rgba(15,23,42,0.04)]'
              }`}
            >
              <Columns2 className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline truncate">Workbench</span>
            </button>

            <button
              type="button"
              onClick={() => openCommandPalette('')}
              aria-label="Search routes, servers, logs, and commands"
              title="Search everything (Ctrl+K)"
              className={`w-8 h-8 shrink-0 inline-flex items-center justify-center rounded-full text-primary/90 hover:text-primary cursor-pointer ${
                glassEnabled
                  ? 'liquid-glass-pill'
                  : 'bg-surface border border-border-subtle hover:bg-hover shadow-[0_1px_2px_rgba(15,23,42,0.04)]'
              }`}
            >
              <Search className="w-[17px] h-[17px]" />
            </button>

            <button
              type="button"
              onClick={() => setAddServerModalOpen(true)}
              aria-label="Add Server"
              title="New Server"
              className={`hidden sm:inline-flex w-8 h-8 shrink-0 items-center justify-center rounded-full text-secondary hover:text-primary cursor-pointer ${
                glassEnabled
                  ? 'liquid-glass-pill'
                  : 'bg-surface border border-border-subtle hover:bg-hover shadow-[0_1px_2px_rgba(15,23,42,0.04)]'
              }`}
            >
              <Plus className="w-[18px] h-[18px] text-[var(--accent-text)]" />
            </button>

            <button
              type="button"
              onClick={() => setRoute('alerts')}
              aria-label={unackedAlerts > 0 ? `Open alerts (${unackedAlerts} unread)` : 'Open alerts'}
              title="Alerts"
              className={`relative inline-flex items-center justify-center h-8 min-w-8 px-2 rounded-full shrink-0 text-secondary hover:text-primary cursor-pointer ${
                glassEnabled
                  ? 'liquid-glass-pill'
                  : 'bg-surface border border-border-subtle hover:bg-hover shadow-[0_1px_2px_rgba(15,23,42,0.04)]'
              }`}
            >
              <Bell className={`w-[17px] h-[17px] ${unackedAlerts > 0 ? 'text-error' : ''}`} />
              {unackedAlerts > 0 && (
                <span className="ml-1 px-1.5 py-0.5 rounded-full bg-error/15 text-error text-[10px] font-mono tabular-nums leading-none">
                  {unackedAlerts}
                </span>
              )}
            </button>

            {windowControlStyle === 'windows' && (
              <div className="desktop-window-controls flex items-center h-8 px-1 rounded-full gap-0.5 shrink-0">
                <button
                  type="button"
                  title="Minimize"
                  aria-label="Minimize window"
                  onClick={handleWindowMinimize}
                  className="w-6 h-6 flex items-center justify-center rounded-full text-secondary hover:text-primary hover:bg-hover cursor-pointer"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title="Maximize / Restore"
                  aria-label="Toggle maximize"
                  onClick={handleWindowToggleMaximize}
                  className="w-6 h-6 flex items-center justify-center rounded-full text-secondary hover:text-primary hover:bg-hover cursor-pointer"
                >
                  <Square className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  title="Close / Hide"
                  aria-label="Close window"
                  onClick={handleWindowClose}
                  className="w-6 h-6 flex items-center justify-center rounded-full text-secondary hover:text-error hover:bg-error/15 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </header>

        {!streamConnected && !loading && (
          <div
            role="status"
            aria-live="polite"
            className="shrink-0 z-10 flex items-center justify-between gap-3 px-4 py-1.5 bg-warning/12 border-b border-warning/30 text-[11.5px] text-warning"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-1.5 h-1.5 rounded-full bg-warning animate-pulse motion-reduce:animate-none shrink-0" />
              <span className="truncate font-medium">
                Local backend disconnected — attempting to reconnect live telemetry…
              </span>
            </div>
            <button
              type="button"
              onClick={handleRefresh}
              className="shrink-0 px-2.5 py-0.5 rounded-md border border-warning/40 hover:bg-warning/15 font-medium transition-colors cursor-pointer"
            >
              Reconnect
            </button>
          </div>
        )}

        <main className="flex-1 min-w-0 min-h-0 overflow-y-auto relative">
          {/* Active Page Viewport (Scrolls cleanly inside main container above bottom dock) */}
          <div className="mx-auto w-full max-w-[1680px] 2xl:max-w-[1920px] min-h-full px-3 pt-2 pb-28 sm:px-5 md:px-7 md:pt-3 md:pb-24">
            <div key={route} className="apple-zoom-enter">
              {children}
            </div>
          </div>

          <FloatingServerControlBar
            servers={servers}
            selectedServerId={selectedControlServerId}
            onSelectServer={setSelectedControlServerId}
            onStart={startServer}
            onStop={stopServer}
            onRestart={restartServer}
            onNavigate={setRoute}
            glassEnabled={glassEnabled}
          />
          <SplitWorkbench />
        </main>
      </div>
    </div>
  );
}
