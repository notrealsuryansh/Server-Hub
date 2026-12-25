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
import { SmoothScroll } from './SmoothScroll';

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
  const mainRef = useRef<HTMLElement>(null);

  // Smoothly return main viewport to the top when navigating between pages
  useEffect(() => {
    const el = mainRef.current;
    if (!el || el.scrollTop === 0) return;
    const reduced =
      document.documentElement.dataset.reducedMotion === 'true' ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
  }, [route]);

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
    const navRowActive =
      'bg-zinc-200/90 border border-zinc-300/90 text-zinc-950 font-semibold dark:bg-[#2c2c2e] dark:border-white/[0.12] dark:text-white dark:font-medium';
    const navRowIdle =
      'text-zinc-800 border border-transparent hover:bg-black/[0.05] hover:text-zinc-950 dark:text-zinc-100/90 dark:hover:bg-white/[0.06] dark:hover:text-white';
    const navIconClass = 'text-[#e11d48] dark:text-[#fa2d48]';

    return (
      <div className="flex flex-col h-full select-none rounded-[20px] border border-black/[0.10] dark:border-white/[0.12] bg-white dark:bg-[#050505] overflow-hidden">
        {/* Native Draggable Title Strip + Apple Traffic Lights + Brand */}
        <div
          data-tauri-drag-region="true"
          onDoubleClick={(e) => {
            if ((e.target as HTMLElement).closest('button')) return;
            handleWindowToggleMaximize();
          }}
          className={`flex items-center h-[56px] px-3.5 shrink-0 ${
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
            className="flex items-center gap-2 text-left cursor-pointer min-w-0 rounded-lg px-1 py-0.5 focus-visible:outline-2 focus-visible:outline-[#fa2d48]"
          >
            <span className="w-7 h-7 rounded-lg bg-zinc-100 border border-black/[0.08] text-zinc-900 dark:bg-[#1a1a1c] dark:border-white/[0.12] dark:text-white flex items-center justify-center shrink-0">
              <Server className="w-4 h-4" />
            </span>
            {!collapsed && (
              <span className="text-[17px] font-bold tracking-tight text-zinc-950 dark:text-white truncate">
                ServerHub
              </span>
            )}
          </button>
        </div>

        {/* Matte Pill Search (filters views live + Enter launches global Spotlight search) */}
        {!collapsed && (
          <div className="px-3 pb-3">
            <div className="relative flex items-center">
              <Search className="w-4 h-4 text-zinc-500 dark:text-zinc-400 absolute left-3 pointer-events-none" />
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
                className="h-9 w-full rounded-full bg-zinc-100 border border-black/[0.10] text-zinc-900 placeholder:text-zinc-500 focus:border-zinc-400 dark:bg-[#141416] dark:border-white/[0.16] dark:text-white dark:placeholder:text-zinc-400 dark:focus:border-white/35 pl-9 pr-7 text-[13px] focus:outline-none transition-colors"
              />
              {sidebarFilter && (
                <button
                  type="button"
                  onClick={() => setSidebarFilter('')}
                  aria-label="Clear navigation filter"
                  className="absolute right-2.5 p-0.5 rounded-full text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Collapsible Grouped Navigation */}
        <nav
          aria-label="Primary Navigation"
          className="sidebar-flat-scroll flex-1 min-h-0 overflow-y-auto px-2.5 pb-2 space-y-2.5"
        >
          {!collapsed && !sidebarFilter && pinnedItems.length > 0 && (
            <div className="space-y-0.5 pb-2 border-b border-black/[0.08] dark:border-white/[0.10]">
              <div className="w-full flex items-center justify-between px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-zinc-500 dark:text-zinc-400">
                <span>Pinned</span>
                <span className="font-mono text-[11px]">{pinnedItems.length}</span>
              </div>
              {pinnedItems.map((item) => {
                const Icon = item.icon;
                const active = !notFoundPath && route === item.id;
                const badge = getBadgeCount(item.id);
                return (
                  <div
                    key={`pinned-${item.id}`}
                    className={`group/nav w-full h-[34px] flex items-center rounded-full transition-colors duration-150 ${
                      active ? navRowActive : navRowIdle
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setRoute(item.id);
                        if (isMobile) setMobileMenuOpen(false);
                      }}
                      className="flex-1 h-full flex items-center gap-3 min-w-0 pl-3 pr-1 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-[#fa2d48] rounded-l-full"
                    >
                      <Icon className={`w-[18px] h-[18px] shrink-0 ${navIconClass}`} />
                      <span className="text-[13.5px] font-medium truncate">{item.label}</span>
                    </button>
                    <div className="flex items-center gap-1 pr-2 shrink-0">
                      {badge !== null && (
                        <span
                          className={`text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded-full ${
                            item.id === 'alerts' && unackedAlerts > 0
                              ? 'bg-[#fa2d48]/18 text-[#e11d48] dark:text-[#ff6b81]'
                              : 'text-zinc-500 dark:text-zinc-400'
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
                        className="opacity-0 group-hover/nav:opacity-100 focus-visible:opacity-100 p-0.5 rounded text-[#e11d48] dark:text-[#fa2d48] hover:opacity-80 transition-opacity cursor-pointer"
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
                    className="w-full flex items-center justify-between px-3 pt-1.5 pb-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200 transition-colors cursor-pointer"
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
                          aria-label={item.label}
                          className={`w-full h-[36px] flex items-center justify-center px-0 rounded-full transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#fa2d48] ${
                            active ? navRowActive : navRowIdle
                          }`}
                        >
                          <Icon className={`w-[19px] h-[19px] shrink-0 ${navIconClass}`} />
                        </button>
                      );
                    }
                    return (
                      <div
                        key={item.id}
                        className={`group/nav w-full h-[34px] flex items-center rounded-full transition-colors duration-150 ${
                          active ? navRowActive : navRowIdle
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setRoute(item.id);
                            if (isMobile) setMobileMenuOpen(false);
                          }}
                          className="flex-1 h-full flex items-center gap-3 min-w-0 pl-3 pr-1 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-[#fa2d48] rounded-l-full"
                        >
                          <Icon className={`w-[18px] h-[18px] shrink-0 ${navIconClass}`} />
                          <span className="text-[13.5px] font-medium truncate">{item.label}</span>
                        </button>
                        <div className="flex items-center gap-1 pr-2 shrink-0">
                          {badge !== null && (
                            <span
                              className={`text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded-full ${
                                item.id === 'alerts' && unackedAlerts > 0
                                  ? 'bg-[#fa2d48]/18 text-[#e11d48] dark:text-[#ff6b81]'
                                  : 'text-zinc-500 dark:text-zinc-400'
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
                                ? 'opacity-90 hover:opacity-100 text-[#e11d48] dark:text-[#fa2d48]'
                                : 'opacity-0 group-hover/nav:opacity-100 focus-visible:opacity-100 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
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
              className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-full text-[12.5px] font-medium text-zinc-900 bg-zinc-100 hover:bg-zinc-200 border border-black/[0.08] dark:text-white dark:bg-[#1a1a1c] dark:hover:bg-[#252528] dark:border-white/[0.12] transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 truncate">
                <Search className={`w-4 h-4 shrink-0 ${navIconClass}`} />
                <span className="truncate">Search all for "{sidebarFilter.trim()}"</span>
              </span>
              <ChevronRight className="w-4 h-4 shrink-0 text-zinc-400" />
            </button>
          )}
        </nav>

        {/* Bottom Settings + Clean Profile/Host Row */}
        <div className="px-2.5 pb-2.5 pt-2 border-t border-black/[0.08] dark:border-white/[0.10] space-y-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setRoute('settings');
              if (isMobile) setMobileMenuOpen(false);
            }}
            title={collapsed ? 'Settings' : undefined}
            className={`w-full h-[34px] flex items-center rounded-full transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#fa2d48] ${
              collapsed ? 'justify-center px-0' : 'gap-3 px-3'
            } ${route === 'settings' ? navRowActive : navRowIdle}`}
          >
            <Settings className={`w-[18px] h-[18px] shrink-0 ${navIconClass}`} />
            {!collapsed && <span className="text-[13.5px] font-medium truncate">Settings</span>}
            {!collapsed && updateStatus?.status === 'available' && (
              <span
                className="ml-auto inline-flex items-center gap-1 text-[11px] font-mono px-1.5 py-0.5 rounded-full bg-[#fa2d48]/15 text-[#e11d48] dark:text-[#ff6b81] shrink-0"
                title={`Update v${updateStatus.latestVersion} available`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[#fa2d48]" />
                Upd
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setRoute('metrics');
              if (isMobile) setMobileMenuOpen(false);
            }}
            title={
              metrics
                ? `Host System (${streamConnected ? 'Live' : 'Syncing'}) · CPU ${metrics.cpuPercent.toFixed(0)}% · RAM ${metrics.ramPercent.toFixed(0)}%`
                : 'Host System'
            }
            className={`w-full flex items-center rounded-full px-2 py-1.5 transition-colors cursor-pointer hover:bg-black/[0.04] dark:hover:bg-white/[0.05] ${
              collapsed ? 'justify-center' : 'gap-2.5'
            }`}
          >
            <span className="relative w-8 h-8 rounded-full bg-zinc-200 text-zinc-700 border border-black/[0.08] dark:bg-[#7d6c67] dark:text-white dark:border-white/[0.12] flex items-center justify-center text-[13px] font-semibold shrink-0">
              S
              <span
                className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white dark:border-[#050505] ${
                  streamConnected ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
                aria-hidden="true"
              />
            </span>
            {!collapsed && (
              <div className="min-w-0 text-left leading-tight">
                <div className="text-[13px] font-semibold text-zinc-950 dark:text-white truncate">
                  ServerHub
                </div>
                <div className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400 truncate">
                  {metrics
                    ? `CPU ${metrics.cpuPercent.toFixed(0)}% · RAM ${metrics.ramPercent.toFixed(0)}%`
                    : streamConnected
                    ? 'Live'
                    : 'Syncing...'}
                </div>
              </div>
            )}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="h-screen w-screen flex overflow-hidden bg-app text-primary liquid-glass-canvas md:p-1.5 md:gap-1.5">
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
          className="desktop-titlebar shrink-0 z-20 flex items-center justify-between gap-2.5 px-3 sm:px-3.5 h-[56px] select-none overflow-hidden bg-transparent border-b border-black/[0.06] dark:border-white/[0.06]"
        >
          <div
            data-tauri-drag-region="false"
            className="desktop-no-drag flex items-center gap-2.5 shrink-0 min-w-0"
          >
            {windowControlStyle === 'macos' && (sidebarCollapsed || viewportWidth < 768) && (
              <div className="toolbar-glass-pill flex items-center px-2.5 h-10 rounded-full shrink-0">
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
              className="toolbar-glass-pill md:hidden w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-full text-zinc-700 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white cursor-pointer"
            >
              <Menu className="w-5 h-5 stroke-[1.9]" />
            </button>

            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              title={sidebarCollapsed ? 'Expand sidebar (Ctrl+B)' : 'Collapse sidebar (Ctrl+B)'}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="toolbar-glass-pill hidden md:inline-flex w-10 h-10 shrink-0 items-center justify-center rounded-full text-zinc-700 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white cursor-pointer"
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-5 h-5 stroke-[1.85]" />
              ) : (
                <PanelLeftClose className="w-5 h-5 stroke-[1.85]" />
              )}
            </button>

            <div className="toolbar-glass-pill hidden sm:inline-flex items-center h-10 px-1.5 rounded-full gap-1 shrink-0">
              <button
                type="button"
                onClick={goBack}
                disabled={!canGoBack}
                aria-label="Go back"
                title="Back"
                className="w-8 h-8 inline-flex items-center justify-center rounded-full text-zinc-700 hover:text-zinc-950 hover:bg-black/[0.05] dark:text-zinc-300 dark:hover:text-white dark:hover:bg-white/[0.08] disabled:opacity-45 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-[21px] h-[21px] stroke-[2]" />
              </button>
              <button
                type="button"
                onClick={goForward}
                disabled={!canGoForward}
                aria-label="Go forward"
                title="Forward"
                className="w-8 h-8 inline-flex items-center justify-center rounded-full text-zinc-700 hover:text-zinc-950 hover:bg-black/[0.05] dark:text-zinc-300 dark:hover:text-white dark:hover:bg-white/[0.08] disabled:opacity-45 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                <ChevronRight className="w-[21px] h-[21px] stroke-[2]" />
              </button>
              <button
                type="button"
                onClick={handleRefresh}
                aria-label="Refresh host telemetry"
                title="Refresh telemetry"
                className="w-8 h-8 inline-flex items-center justify-center rounded-full text-zinc-700 hover:text-zinc-950 hover:bg-black/[0.05] dark:text-zinc-300 dark:hover:text-white dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
              >
                <RotateCw className={`w-[19px] h-[19px] stroke-[2] ${refreshing ? 'animate-spin motion-reduce:animate-none' : ''}`} />
              </button>
            </div>
          </div>

          {/* Right-aligned Switcher Capsule + Utility Buttons */}
          <div
            data-tauri-drag-region="false"
            className="desktop-no-drag flex items-center gap-2.5 ml-auto shrink-0 min-w-0"
          >
            <div className="toolbar-glass-pill hidden xl:inline-flex items-center h-10 p-1 rounded-full gap-1 shrink-0">
              {QUICK_ROUTES.map((qr) => {
                const active = !notFoundPath && route === qr.id;
                return (
                  <button
                    key={qr.id}
                    type="button"
                    onClick={() => setRoute(qr.id)}
                    className={`h-8 px-4 rounded-full text-[13.5px] whitespace-nowrap shrink-0 truncate transition-colors cursor-pointer ${
                      active
                        ? 'toolbar-glass-active text-zinc-950 dark:text-white font-semibold'
                        : 'text-zinc-600 dark:text-zinc-300 font-medium hover:text-zinc-950 dark:hover:text-white'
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
                className="inline-flex items-center gap-1.5 h-10 px-4 rounded-full text-[13px] font-semibold shrink-0 whitespace-nowrap bg-[var(--accent-fill)]/15 border border-[var(--accent)]/40 text-[var(--accent-text)] hover:bg-[var(--accent-fill)]/25 transition-colors cursor-pointer"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] shrink-0" />
                <span className="truncate max-w-[130px]">Update v{updateStatus.latestVersion}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setWorkbenchOpen((o) => !o)}
              aria-label="Toggle Split-View Workbench (Ctrl+Shift+W)"
              title="Split-View Workbench (Ctrl+Shift+W)"
              className={`toolbar-glass-pill inline-flex items-center gap-2 h-10 px-4 rounded-full text-[13.5px] font-medium shrink-0 whitespace-nowrap cursor-pointer ${
                workbenchOpen
                  ? 'text-[var(--accent-text)] font-semibold'
                  : 'text-zinc-700 hover:text-zinc-950 dark:text-zinc-200 dark:hover:text-white'
              }`}
            >
              <Columns2 className="w-[19px] h-[19px] shrink-0 stroke-[1.9]" />
              <span className="hidden sm:inline truncate">Workbench</span>
            </button>

            <button
              type="button"
              onClick={() => openCommandPalette('')}
              aria-label="Search routes, servers, logs, and commands"
              title="Search everything (Ctrl+K)"
              className="toolbar-glass-pill w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-full text-zinc-700 hover:text-zinc-950 dark:text-zinc-200 dark:hover:text-white cursor-pointer"
            >
              <Search className="w-[19px] h-[19px] stroke-[2]" />
            </button>

            <button
              type="button"
              onClick={() => setAddServerModalOpen(true)}
              aria-label="Add Server"
              title="New Server"
              className="toolbar-glass-pill hidden sm:inline-flex w-10 h-10 shrink-0 items-center justify-center rounded-full text-zinc-700 hover:text-zinc-950 dark:text-zinc-200 dark:hover:text-white cursor-pointer"
            >
              <Plus className="w-5 h-5 stroke-[2.1] text-[#e11d48] dark:text-[#fa2d48]" />
            </button>

            <button
              type="button"
              onClick={() => setRoute('alerts')}
              aria-label={unackedAlerts > 0 ? `Open alerts (${unackedAlerts} unread)` : 'Open alerts'}
              title="Alerts"
              className="toolbar-glass-pill relative inline-flex items-center justify-center h-10 min-w-10 px-2.5 rounded-full shrink-0 text-zinc-700 hover:text-zinc-950 dark:text-zinc-200 dark:hover:text-white cursor-pointer"
            >
              <Bell className={`w-[19px] h-[19px] stroke-[1.9] ${unackedAlerts > 0 ? 'text-error' : ''}`} />
              {unackedAlerts > 0 && (
                <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-error/15 text-error text-[11.5px] font-mono tabular-nums leading-none">
                  {unackedAlerts}
                </span>
              )}
            </button>

            {windowControlStyle === 'windows' && (
              <div className="toolbar-glass-pill flex items-center h-10 px-1.5 rounded-full gap-0.5 shrink-0">
                <button
                  type="button"
                  title="Minimize"
                  aria-label="Minimize window"
                  onClick={handleWindowMinimize}
                  className="w-7 h-7 flex items-center justify-center rounded-full text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.06] dark:hover:bg-white/[0.1] cursor-pointer"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Maximize / Restore"
                  aria-label="Toggle maximize"
                  onClick={handleWindowToggleMaximize}
                  className="w-7 h-7 flex items-center justify-center rounded-full text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.06] dark:hover:bg-white/[0.1] cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title="Close / Hide"
                  aria-label="Close window"
                  onClick={handleWindowClose}
                  className="w-7 h-7 flex items-center justify-center rounded-full text-zinc-700 dark:text-zinc-300 hover:text-error hover:bg-error/15 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </header>

        {!streamConnected && !loading && (
          <div
            role="status"
            aria-live="polite"
            className="shrink-0 z-10 flex items-center justify-between gap-3 px-4 py-1.5 bg-warning/12 border-b border-warning/30 text-[12.5px] text-warning"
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

        <main
          ref={mainRef}
          className={`flex-1 min-w-0 min-h-0 relative ${
            route === 'terminal' ? 'overflow-hidden flex flex-col' : 'overflow-y-auto'
          }`}
        >
          {/* Active Page Viewport */}
          {route === 'terminal' ? (
            <div className="w-full h-full min-h-0 p-1.5 sm:p-2 flex flex-col">
              <div key={route} className="apple-zoom-enter flex-1 min-h-0 flex flex-col">
                {children}
              </div>
            </div>
          ) : (
            <div
              className={`w-full px-3 pt-2.5 sm:px-4 md:px-5 md:pt-3 ${
                servers.length > 0 ? 'pb-20' : 'pb-4'
              }`}
            >
              <div key={route} className="apple-zoom-enter">
                {children}
              </div>
            </div>
          )}

          {route !== 'terminal' && (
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
          )}
          <SplitWorkbench />
          <SmoothScroll />
        </main>
      </div>
    </div>
  );
}
