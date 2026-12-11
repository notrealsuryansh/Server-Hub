import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  Blocks,
  ChevronLeft,
  ChevronRight,
  Cpu,
  FolderOpen,
  Globe,
  KeyRound,
  Layers,
  LayoutDashboard,
  Menu,
  Minus,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RotateCw,
  ScrollText,
  Search,
  Server,
  Settings,
  Square,
  Terminal,
  X,
} from 'lucide-react';
import type { RouteId } from '../../shared/types';
import { detectClientOs } from '../../lib/format';
import { useServerHub } from '../../context/ServerHubContext';

interface NavItem {
  id: RouteId;
  label: string;
  icon: typeof LayoutDashboard;
}

const PRIMARY_NAV: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'servers', label: 'Servers', icon: Server },
  { id: 'groups', label: 'Groups', icon: Layers },
  { id: 'logs', label: 'Logs', icon: ScrollText },
  { id: 'metrics', label: 'Metrics', icon: Activity },
  { id: 'processes', label: 'Processes', icon: Cpu },
  { id: 'ports', label: 'Ports', icon: Network },
  { id: 'files', label: 'Files', icon: FolderOpen },
  { id: 'terminal', label: 'Terminal', icon: Terminal },
  { id: 'remote', label: 'Remote Servers', icon: Globe },
  { id: 'environments', label: 'Environments', icon: KeyRound },
  { id: 'alerts', label: 'Alerts', icon: Bell },
  { id: 'mcp', label: 'MCP Server', icon: Blocks },
];

function AppleTrafficLights({
  onClose,
  onMinimize,
  onFullscreen,
}: {
  onClose: () => void;
  onMinimize: () => void;
  onFullscreen: () => void;
}) {
  return (
    <div className="group inline-flex items-center gap-2 shrink-0" aria-label="Window controls">
      <button
        type="button"
        title="Return to Dashboard"
        aria-label="Close to Dashboard"
        onClick={onClose}
        className="relative inline-flex items-center justify-center rounded-full p-0.5 hover:brightness-110 transition-[filter] focus-visible:outline-2 focus-visible:outline-accent cursor-pointer"
      >
        <svg width="13" height="13" viewBox="0 0 13 13" aria-hidden="true">
          <circle cx="6.5" cy="6.5" r="6" fill="#FF5F57" stroke="#E0443E" strokeWidth="0.6" />
          <path
            d="M4.3 4.3L8.7 8.7M8.7 4.3L4.3 8.7"
            stroke="#4D0000"
            strokeWidth="1.25"
            strokeLinecap="round"
            className="opacity-0 group-hover:opacity-90 transition-opacity"
          />
        </svg>
      </button>
      <button
        type="button"
        title="Collapse Sidebar"
        aria-label="Minimize / Collapse sidebar"
        onClick={onMinimize}
        className="relative inline-flex items-center justify-center rounded-full p-0.5 hover:brightness-110 transition-[filter] focus-visible:outline-2 focus-visible:outline-accent cursor-pointer"
      >
        <svg width="13" height="13" viewBox="0 0 13 13" aria-hidden="true">
          <circle cx="6.5" cy="6.5" r="6" fill="#FEBC2E" stroke="#DEA123" strokeWidth="0.6" />
          <path
            d="M3.8 6.5H9.2"
            stroke="#7A4800"
            strokeWidth="1.25"
            strokeLinecap="round"
            className="opacity-0 group-hover:opacity-90 transition-opacity"
          />
        </svg>
      </button>
      <button
        type="button"
        title="Toggle Fullscreen"
        aria-label="Toggle fullscreen"
        onClick={onFullscreen}
        className="relative inline-flex items-center justify-center rounded-full p-0.5 hover:brightness-110 transition-[filter] focus-visible:outline-2 focus-visible:outline-accent cursor-pointer"
      >
        <svg width="13" height="13" viewBox="0 0 13 13" aria-hidden="true">
          <circle cx="6.5" cy="6.5" r="6" fill="#28C840" stroke="#1AAB29" strokeWidth="0.6" />
          <path
            d="M4.2 8.8L8.8 4.2M5.8 4.2H8.8V7.2M4.2 5.8V8.8H7.2"
            stroke="#005509"
            strokeWidth="1.1"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="opacity-0 group-hover:opacity-90 transition-opacity"
          />
        </svg>
      </button>
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const {
    route,
    setRoute,
    sidebarCollapsed,
    setSidebarCollapsed,
    setCommandPaletteOpen,
    setAddServerModalOpen,
    refreshAll,
    settings,
    metrics,
    servers,
    groups,
    remotes,
    alerts,
    streamConnected,
  } = useServerHub();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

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

  const getBadgeCount = (id: RouteId): number | null => {
    if (id === 'servers' && servers.length > 0) return servers.length;
    if (id === 'groups' && groups.length > 0) return groups.length;
    if (id === 'remote' && remotes.length > 0) return remotes.length;
    if (id === 'alerts' && unackedAlerts > 0) return unackedAlerts;
    return null;
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  const renderSidebarContent = (isMobile = false) => {
    const collapsed = !isMobile && sidebarCollapsed;
    return (
      <div
        className={`flex flex-col h-full select-none ${
          glassEnabled
            ? 'rounded-2xl border border-border-subtle bg-sidebar liquid-glass-panel overflow-hidden'
            : 'bg-sidebar border-r border-border-subtle'
        }`}
      >
        {/* Brand Header + Apple Traffic Lights */}
        <div
          className={`flex items-center h-13 px-3.5 border-b border-border-subtle/80 ${
            collapsed ? 'justify-center' : 'justify-between gap-2'
          }`}
        >
          {!collapsed && windowControlStyle === 'macos' && (
            <AppleTrafficLights
              onClose={() => setRoute('dashboard')}
              onMinimize={() => setSidebarCollapsed(true)}
              onFullscreen={toggleFullscreen}
            />
          )}

          <button
            type="button"
            onClick={() => {
              setRoute('dashboard');
              if (isMobile) setMobileMenuOpen(false);
            }}
            className="flex items-center gap-2 text-left cursor-pointer min-w-0 rounded-md focus-visible:outline-2 focus-visible:outline-accent"
          >
            <span className="w-6 h-6 rounded-lg bg-accent/18 border border-accent/35 flex items-center justify-center text-accent shrink-0">
              <Server className="w-3.5 h-3.5" />
            </span>
            {!collapsed && (
              <span className="text-[14px] font-semibold tracking-tight text-primary truncate">
                ServerHub
              </span>
            )}
          </button>
        </div>

        {/* Primary Navigation */}
        <nav aria-label="Primary Navigation" className="flex-1 overflow-y-auto px-2.5 py-2.5 space-y-0.5">
          {PRIMARY_NAV.map((item) => {
            const Icon = item.icon;
            const active = route === item.id;
            const badge = getBadgeCount(item.id);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setRoute(item.id);
                  if (isMobile) setMobileMenuOpen(false);
                }}
                title={collapsed ? item.label : undefined}
                className={`w-full h-10 flex items-center rounded-xl transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-accent ${
                  collapsed ? 'justify-center px-0' : 'justify-between px-3'
                } ${
                  active
                    ? glassEnabled
                      ? 'bg-white/[0.1] text-primary border border-white/[0.12] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                      : 'bg-elevated text-primary border border-border-subtle'
                    : 'text-secondary hover:text-primary hover:bg-hover/65 border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon
                    className={`w-[18px] h-[18px] shrink-0 ${
                      active ? 'text-accent' : 'text-secondary'
                    }`}
                  />
                  {!collapsed && (
                    <span className="text-[13px] font-medium truncate">{item.label}</span>
                  )}
                </span>
                {!collapsed && badge !== null && (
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
              </button>
            );
          })}
        </nav>

        {/* Bottom Settings + Compact System Health */}
        <div className="px-2.5 pb-3 pt-2 border-t border-border-subtle/80 space-y-2">
          <button
            type="button"
            onClick={() => {
              setRoute('settings');
              if (isMobile) setMobileMenuOpen(false);
            }}
            title={collapsed ? 'Settings' : undefined}
            className={`w-full h-10 flex items-center rounded-xl transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-accent ${
              collapsed ? 'justify-center px-0' : 'gap-2.5 px-3'
            } ${
              route === 'settings'
                ? glassEnabled
                  ? 'bg-white/[0.1] text-primary border border-white/[0.12] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                  : 'bg-elevated text-primary border border-border-subtle'
                : 'text-secondary hover:text-primary hover:bg-hover/65 border border-transparent'
            }`}
          >
            <Settings
              className={`w-[18px] h-[18px] shrink-0 ${
                route === 'settings' ? 'text-accent' : 'text-secondary'
              }`}
            />
            {!collapsed && <span className="text-[13px] font-medium">Settings</span>}
          </button>

          {!collapsed && (
            <div className="rounded-xl border border-border-subtle bg-surface/80 liquid-glass-surface px-3 py-2.5 space-y-2">
              <div className="flex items-center justify-between text-[12px]">
                <span className="font-medium text-primary">Host System</span>
                <span className="inline-flex items-center gap-1.5 text-[11px] text-secondary">
                  <Activity
                    className={`w-3.5 h-3.5 ${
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
                <div className="h-1 rounded-full bg-elevated overflow-hidden">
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
                <div className="h-1 rounded-full bg-elevated overflow-hidden">
                  <div
                    className="h-full w-full origin-left rounded-full bg-sky-500 transition-transform duration-300"
                    style={{ transform: `scaleX(${Math.min(100, metrics?.ramPercent || 0) / 100})` }}
                  />
                </div>

                <div className="flex items-center justify-between text-[11px] pt-0.5">
                  <span className="text-muted">Disk</span>
                  <span className="font-mono tabular-nums text-secondary">
                    {metrics ? `${metrics.diskPercent.toFixed(0)}%` : '—'}
                  </span>
                </div>
                <div className="h-1 rounded-full bg-elevated overflow-hidden">
                  <div
                    className="h-full w-full origin-left rounded-full bg-indigo-400 transition-transform duration-300"
                    style={{ transform: `scaleX(${Math.min(100, metrics?.diskPercent || 0) / 100})` }}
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
        glassEnabled ? 'md:p-2.5 md:gap-2.5' : ''
      }`}
    >
      {/* Desktop Sidebar */}
      <aside
        className={`hidden md:block shrink-0 h-full ${
          sidebarCollapsed
            ? 'w-16'
            : settings.appearance.sidebarWidth === 'compact'
            ? 'w-[212px]'
            : settings.appearance.sidebarWidth === 'wide'
            ? 'w-[260px]'
            : 'w-[232px]'
        }`}
      >
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 md:hidden bg-black/60 flex p-2.5"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMobileMenuOpen(false);
          }}
        >
          <div className="w-64 h-full">{renderSidebarContent(true)}</div>
        </div>
      )}

      {/* Main Content Frame */}
      <div
        className={`flex-1 min-w-0 flex flex-col overflow-hidden ${
          glassEnabled
            ? 'md:rounded-2xl md:border md:border-border-subtle/80 bg-app/75'
            : 'bg-app'
        }`}
      >
        {/* Top Liquid Glass Navigation & Command Bar */}
        <header className="h-14 shrink-0 flex items-center justify-between gap-3 px-4 md:px-5 border-b border-border-subtle/70 select-none">
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((o) => !o)}
              aria-label="Toggle navigation menu"
              className={`md:hidden w-9 h-9 inline-flex items-center justify-center rounded-full text-secondary hover:text-primary cursor-pointer ${
                glassEnabled ? 'liquid-glass-pill' : 'bg-surface border border-border-subtle hover:bg-hover'
              }`}
            >
              <Menu className="w-4 h-4" />
            </button>

            {windowControlStyle === 'macos' && (sidebarCollapsed || mobileMenuOpen) && (
              <div className="hidden md:flex items-center px-2">
                <AppleTrafficLights
                  onClose={() => setRoute('dashboard')}
                  onMinimize={() => setSidebarCollapsed((c) => !c)}
                  onFullscreen={toggleFullscreen}
                />
              </div>
            )}

            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              title={sidebarCollapsed ? 'Expand sidebar (Ctrl+B)' : 'Collapse sidebar (Ctrl+B)'}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className={`hidden md:inline-flex w-9 h-9 items-center justify-center rounded-full text-secondary hover:text-primary transition-colors cursor-pointer ${
                glassEnabled ? 'liquid-glass-pill' : 'bg-surface border border-border-subtle hover:bg-hover'
              }`}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>

            {/* Navigation & Refresh Glass Capsule */}
            <div
              className={`hidden sm:inline-flex items-center h-9 px-1 rounded-full gap-0.5 ${
                glassEnabled ? 'liquid-glass-pill' : 'bg-surface border border-border-subtle'
              }`}
            >
              <button
                type="button"
                onClick={goBack}
                disabled={!canGoBack}
                aria-label="Go back"
                title="Back"
                className="w-7 h-7 inline-flex items-center justify-center rounded-full text-secondary hover:text-primary hover:bg-white/[0.08] disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={goForward}
                disabled={!canGoForward}
                aria-label="Go forward"
                title="Forward"
                className="w-7 h-7 inline-flex items-center justify-center rounded-full text-secondary hover:text-primary hover:bg-white/[0.08] disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleRefresh}
                aria-label="Refresh host telemetry"
                title="Refresh telemetry"
                className="w-7 h-7 inline-flex items-center justify-center rounded-full text-secondary hover:text-primary hover:bg-white/[0.08] transition-colors cursor-pointer"
              >
                <RotateCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin motion-reduce:animate-none' : ''}`} />
              </button>
            </div>
          </div>

          {/* Center Liquid Glass Search Capsule */}
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className={`h-9 w-full max-w-md px-3.5 rounded-full flex items-center justify-between gap-2 text-[13px] text-secondary hover:text-primary transition-colors cursor-pointer ${
              glassEnabled
                ? 'liquid-glass-pill'
                : 'bg-surface border border-border-subtle hover:border-border-strong'
            }`}
          >
            <span className="flex items-center gap-2 truncate">
              <Search className="w-3.5 h-3.5 text-muted shrink-0" />
              <span className="truncate">Search routes, servers, processes...</span>
            </span>
            <kbd className="px-2 py-0.5 text-[10px] font-mono bg-black/25 border border-white/[0.08] rounded-full text-secondary shrink-0">
              Ctrl+K
            </kbd>
          </button>

          {/* Right Action Pills + Optional Windows Controls */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setAddServerModalOpen(true)}
              aria-label="Add Server"
              className={`hidden sm:inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full text-[12px] font-medium text-primary transition-colors cursor-pointer ${
                glassEnabled
                  ? 'liquid-glass-pill'
                  : 'bg-surface border border-border-subtle hover:bg-hover'
              }`}
            >
              <Plus className="w-3.5 h-3.5 text-accent" />
              <span>New Server</span>
            </button>

            <button
              type="button"
              onClick={() => setRoute('alerts')}
              aria-label={unackedAlerts > 0 ? `Open alerts (${unackedAlerts} unread)` : 'Open alerts'}
              className={`inline-flex items-center justify-center gap-1.5 h-9 min-w-9 px-2.5 rounded-full text-secondary hover:text-primary transition-colors cursor-pointer ${
                glassEnabled
                  ? 'liquid-glass-pill'
                  : 'bg-surface border border-border-subtle hover:bg-hover'
              }`}
            >
              <Bell className={`w-4 h-4 ${unackedAlerts > 0 ? 'text-error' : ''}`} />
              {unackedAlerts > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-error/15 text-error text-[11px] font-mono tabular-nums leading-none">
                  {unackedAlerts}
                </span>
              )}
            </button>

            {windowControlStyle === 'windows' && (
              <div className="hidden sm:flex items-center ml-1 border-l border-border-subtle pl-1.5 gap-0.5">
                <button
                  type="button"
                  title="Collapse Sidebar"
                  aria-label="Collapse Sidebar"
                  onClick={() => setSidebarCollapsed((c) => !c)}
                  className="w-7 h-7 flex items-center justify-center rounded-full text-secondary hover:text-primary hover:bg-hover cursor-pointer"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title="Toggle Fullscreen"
                  aria-label="Toggle Fullscreen"
                  onClick={toggleFullscreen}
                  className="w-7 h-7 flex items-center justify-center rounded-full text-secondary hover:text-primary hover:bg-hover cursor-pointer"
                >
                  <Square className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  title="Return to Dashboard"
                  aria-label="Return to Dashboard"
                  onClick={() => setRoute('dashboard')}
                  className="w-7 h-7 flex items-center justify-center rounded-full text-secondary hover:text-error hover:bg-error/15 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Active Page Viewport */}
        <main className="flex-1 min-w-0 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1480px] p-5 md:p-6">{children}</div>
        </main>
      </div>
    </div>
  );
}
