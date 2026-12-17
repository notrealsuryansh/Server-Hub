import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronUp,
  Play,
  RotateCw,
  ScrollText,
  Server,
  Square,
  Terminal,
} from 'lucide-react';
import { formatMb } from '../../lib/format';
import type { ManagedServer, RouteId } from '../../shared/types';
import { RuntimeIcon } from './RuntimeIcon';

export function TrafficLightControls({
  onClose,
  onMinimize,
  onMaximize,
  windowFocused = true,
}: {
  onClose: () => void;
  onMinimize: () => void;
  onMaximize: () => void;
  windowFocused?: boolean;
}) {
  return (
    <div
      data-tauri-drag-region="false"
      className="group/lights inline-flex items-center gap-1.5 shrink-0"
      aria-label="Window controls"
    >
      <button
        type="button"
        title="Close / Hide Window"
        aria-label="Close window"
        onClick={onClose}
        className="relative inline-flex items-center justify-center rounded-full p-0.5 cursor-pointer transition-transform duration-150 active:scale-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <svg width="13" height="13" viewBox="0 0 13 13" aria-hidden="true">
          <circle
            cx="6.5"
            cy="6.5"
            r="6"
            fill={windowFocused ? '#FF5F57' : '#3A3A3D'}
            stroke={windowFocused ? '#E0443E' : '#52525B'}
            strokeWidth="0.6"
          />
          <path
            d="M4.3 4.3L8.7 8.7M8.7 4.3L4.3 8.7"
            stroke="#4D0000"
            strokeWidth="1.25"
            strokeLinecap="round"
            className="opacity-0 group-hover/lights:opacity-95 transition-opacity"
          />
        </svg>
      </button>

      <button
        type="button"
        title="Minimize Window"
        aria-label="Minimize window"
        onClick={onMinimize}
        className="relative inline-flex items-center justify-center rounded-full p-0.5 cursor-pointer transition-transform duration-150 active:scale-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <svg width="13" height="13" viewBox="0 0 13 13" aria-hidden="true">
          <circle
            cx="6.5"
            cy="6.5"
            r="6"
            fill={windowFocused ? '#FEBC2E' : '#3A3A3D'}
            stroke={windowFocused ? '#DEA123' : '#52525B'}
            strokeWidth="0.6"
          />
          <path
            d="M3.8 6.5H9.2"
            stroke="#704000"
            strokeWidth="1.25"
            strokeLinecap="round"
            className="opacity-0 group-hover/lights:opacity-95 transition-opacity"
          />
        </svg>
      </button>

      <button
        type="button"
        title="Maximize / Fullscreen"
        aria-label="Maximize or toggle fullscreen"
        onClick={onMaximize}
        className="relative inline-flex items-center justify-center rounded-full p-0.5 cursor-pointer transition-transform duration-150 active:scale-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <svg width="13" height="13" viewBox="0 0 13 13" aria-hidden="true">
          <circle
            cx="6.5"
            cy="6.5"
            r="6"
            fill={windowFocused ? '#28C840' : '#3A3A3D'}
            stroke={windowFocused ? '#1AAB29' : '#52525B'}
            strokeWidth="0.6"
          />
          <path
            d="M4.2 8.8L8.8 4.2M5.8 4.2H8.8V7.2M4.2 5.8V8.8H7.2"
            stroke="#004D08"
            strokeWidth="1.15"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="opacity-0 group-hover/lights:opacity-95 transition-opacity"
          />
        </svg>
      </button>
    </div>
  );
}

export function LiquidGlassBar({
  children,
  className = '',
  glassEnabled = true,
  variant = 'dock',
}: {
  children: React.ReactNode;
  className?: string;
  glassEnabled?: boolean;
  variant?: 'dock' | 'pill' | 'panel';
}) {
  const variantClass =
    glassEnabled
      ? variant === 'dock'
        ? 'liquid-glass-dock'
        : variant === 'pill'
        ? 'liquid-glass-pill'
        : 'liquid-glass-panel'
      : 'bg-elevated border-border-subtle shadow-lg';

  return <div className={`${variantClass} ${className}`}>{children}</div>;
}

export function FloatingServerControlBar({
  servers,
  selectedServerId,
  onSelectServer,
  onStart,
  onStop,
  onRestart,
  onNavigate,
  glassEnabled,
}: {
  servers: ManagedServer[];
  selectedServerId: string | null;
  onSelectServer: (id: string) => void;
  onStart: (id: string) => Promise<void>;
  onStop: (id: string) => Promise<void>;
  onRestart: (id: string) => Promise<void>;
  onNavigate: (route: RouteId) => void;
  glassEnabled: boolean;
}) {
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [busyAction, setBusyAction] = useState<'toggle' | 'restart' | null>(null);
  const switcherRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!switcherOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSwitcherOpen(false);
    };
    window.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [switcherOpen]);

  const activeServer =
    servers.find((s) => s.id === selectedServerId) ||
    servers.find((s) => s.status === 'running') ||
    servers[0] ||
    null;

  if (!activeServer) {
    return null;
  }

  const running = activeServer.status === 'running';
  const runningTotal = servers.filter((s) => s.status === 'running').length;

  const handleToggle = async () => {
    setBusyAction('toggle');
    try {
      if (running) await onStop(activeServer.id);
      else await onStart(activeServer.id);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRestart = async () => {
    setBusyAction('restart');
    try {
      await onRestart(activeServer.id);
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="pointer-events-none sticky bottom-3 z-30 flex justify-center px-3 md:px-6 pb-1">
      <div ref={switcherRef} className="pointer-events-auto relative w-full max-w-[740px]">
        {switcherOpen && (
          <div
            role="menu"
            aria-label="Switch quick control server"
            className={`absolute bottom-full left-0 mb-2 w-72 max-h-64 overflow-y-auto rounded-2xl border p-1.5 z-40 apple-popover-zoom origin-bottom-left ${
              glassEnabled
                ? 'liquid-glass-panel'
                : 'bg-elevated border-border-strong shadow-2xl'
            }`}
          >
            <div className="px-2.5 py-1.5 text-[11px] font-medium text-muted flex items-center justify-between">
              <span>Quick Control Target</span>
              <span className="font-mono tabular-nums">{runningTotal}/{servers.length} active</span>
            </div>
            {servers.map((srv) => {
              const selected = srv.id === activeServer.id;
              return (
                <button
                  key={srv.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onSelectServer(srv.id);
                    setSwitcherOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                    selected ? 'bg-white/[0.1] text-primary' : 'text-secondary hover:bg-white/[0.06] hover:text-primary'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <RuntimeIcon runtime={srv.runtime} size="sm" />
                    <span className="text-[13px] font-medium truncate">{srv.name}</span>
                  </span>
                  <span className="text-[11px] font-mono tabular-nums shrink-0 text-muted">
                    {srv.status === 'running' ? 'Running' : 'Stopped'}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <LiquidGlassBar
          glassEnabled={glassEnabled}
          variant="dock"
          className="h-14 rounded-2xl border px-3 flex items-center justify-between gap-3"
        >
          {/* Left: Active / Selected Server Identity & Metrics */}
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setSwitcherOpen((o) => !o)}
              aria-label="Switch active server in control bar"
              aria-expanded={switcherOpen}
              className="flex items-center gap-2.5 min-w-0 rounded-xl px-1.5 py-1 hover:bg-white/[0.06] transition-colors cursor-pointer text-left"
            >
              <RuntimeIcon runtime={activeServer.runtime} size="sm" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[13px] font-semibold text-primary truncate max-w-[160px] sm:max-w-[220px]">
                    {activeServer.name}
                  </span>
                  <ChevronUp className={`w-3.5 h-3.5 text-muted shrink-0 transition-transform ${switcherOpen ? 'rotate-180' : ''}`} />
                </div>
                <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-secondary truncate">
                  <span className={running ? 'text-success' : 'text-muted'}>
                    {running ? 'Running' : activeServer.status === 'error' ? 'Error' : 'Stopped'}
                  </span>
                  {activeServer.port && <span>:{activeServer.port}</span>}
                  {running && (
                    <span className="hidden sm:inline text-muted">
                      {activeServer.cpuPercent.toFixed(1)}% · {formatMb(activeServer.ramMb)}
                    </span>
                  )}
                </div>
              </div>
            </button>
          </div>

          {/* Center: Native Transport Controls (Play/Stop, Restart) */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleToggle}
              disabled={busyAction !== null}
              aria-label={running ? `Stop ${activeServer.name}` : `Start ${activeServer.name}`}
              title={running ? 'Stop Server' : 'Start Server'}
              className="w-9 h-9 rounded-full inline-flex items-center justify-center bg-[var(--accent-fill)] text-[var(--accent-contrast)] hover:brightness-110 active:scale-95 transition-[transform,filter] disabled:opacity-50 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {running ? (
                <Square className="w-3.5 h-3.5 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={handleRestart}
              disabled={busyAction !== null}
              aria-label={`Restart ${activeServer.name}`}
              title="Restart Server"
              className="w-8 h-8 rounded-full inline-flex items-center justify-center text-secondary hover:text-primary hover:bg-white/[0.08] transition-colors disabled:opacity-50 cursor-pointer focus-visible:outline-2 focus-visible:outline-accent"
            >
              <RotateCw className={`w-3.5 h-3.5 ${busyAction === 'restart' ? 'animate-spin motion-reduce:animate-none' : ''}`} />
            </button>
          </div>

          {/* Right: Quick Destinations (Logs, Terminal, Servers) */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('logs')}
              aria-label="Open Logs"
              title="Open Logs"
              className="h-8 px-2.5 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium text-secondary hover:text-primary hover:bg-white/[0.08] transition-colors cursor-pointer whitespace-nowrap"
            >
              <ScrollText className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Logs</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('terminal')}
              aria-label="Open Terminal"
              title="Open Terminal"
              className="h-8 px-2.5 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium text-secondary hover:text-primary hover:bg-white/[0.08] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Terminal className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Terminal</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('servers')}
              aria-label="All Servers"
              title="Manage Servers"
              className="w-8 h-8 rounded-full inline-flex items-center justify-center text-secondary hover:text-primary hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <Server className="w-3.5 h-3.5" />
            </button>
          </div>
        </LiquidGlassBar>
      </div>
    </div>
  );
}
