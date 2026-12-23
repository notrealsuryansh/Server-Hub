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

export function LiquidGlassSvgFilters() {
  return (
    <svg
      width="0"
      height="0"
      aria-hidden="true"
      focusable="false"
      className="pointer-events-none fixed top-0 left-0 w-0 h-0 overflow-hidden"
    >
      <defs>
        <filter
          id="liquid-glass-lens"
          x="-8%"
          y="-8%"
          width="116%"
          height="116%"
          colorInterpolationFilters="sRGB"
        >
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.011 0.014"
            numOctaves="2"
            seed="7"
            result="noise"
          />
          <feGaussianBlur in="noise" stdDeviation="4" result="smoothNoise" />
          <feDisplacementMap
            in="SourceGraphic"
            in2="smoothNoise"
            scale="14"
            xChannelSelector="R"
            yChannelSelector="G"
            result="refracted"
          />
        </filter>
        <filter
          id="liquid-glass-lens-pill"
          x="-6%"
          y="-6%"
          width="112%"
          height="112%"
          colorInterpolationFilters="sRGB"
        >
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.02 0.024"
            numOctaves="2"
            seed="11"
            result="noise"
          />
          <feGaussianBlur in="noise" stdDeviation="2.5" result="smoothNoise" />
          <feDisplacementMap
            in="SourceGraphic"
            in2="smoothNoise"
            scale="7"
            xChannelSelector="R"
            yChannelSelector="G"
            result="refracted"
          />
        </filter>
      </defs>
    </svg>
  );
}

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

export const FloatingServerControlBar = React.memo(function FloatingServerControlBar({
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
                  data-selected={selected}
                  onClick={() => {
                    onSelectServer(srv.id);
                    setSwitcherOpen(false);
                  }}
                  className={`apple-menu-item w-full flex items-center justify-between gap-2 px-2.5 py-2 text-left cursor-pointer ${
                    selected ? 'text-primary font-medium' : 'text-secondary hover:text-primary'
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
          className="h-14 rounded-full border px-2 sm:px-3.5 flex items-center justify-between gap-1.5 sm:gap-3"
        >
          {/* Left: Active / Selected Server Identity & Metrics */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setSwitcherOpen((o) => !o)}
              aria-label="Switch active server in control bar"
              aria-expanded={switcherOpen}
              className="apple-btn apple-btn-ghost flex items-center gap-2 min-w-0 rounded-full px-1.5 sm:px-2.5 py-1 cursor-pointer text-left"
            >
              <RuntimeIcon runtime={activeServer.runtime} size="sm" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[12.5px] sm:text-[13px] font-semibold text-primary truncate max-w-[100px] min-[420px]:max-w-[160px] sm:max-w-[220px]">
                    {activeServer.name}
                  </span>
                  <ChevronUp className={`w-4 h-4 text-muted shrink-0 transition-transform ${switcherOpen ? 'rotate-180' : ''}`} />
                </div>
                <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-secondary truncate">
                  <span className={running ? 'text-success' : 'text-muted'}>
                    {running ? 'Running' : activeServer.status === 'error' ? 'Error' : 'Stopped'}
                  </span>
                  {activeServer.port && <span className="hidden min-[420px]:inline">:{activeServer.port}</span>}
                  {running && (
                    <span className="hidden sm:inline text-muted">
                      {activeServer.cpuPercent.toFixed(1)}% · {formatMb(activeServer.ramMb)}
                    </span>
                  )}
                </div>
              </div>
            </button>
          </div>

          {/* Center: Native Liquid Glass Transport Controls (Play/Stop, Restart) */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleToggle}
              disabled={busyAction !== null}
              aria-label={running ? `Stop ${activeServer.name}` : `Start ${activeServer.name}`}
              title={running ? 'Stop Server' : 'Start Server'}
              className="apple-btn apple-btn-primary w-10 h-10 rounded-full inline-flex items-center justify-center disabled:opacity-50 cursor-pointer"
            >
              {running ? (
                <Square className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-[18px] h-[18px] fill-current ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={handleRestart}
              disabled={busyAction !== null}
              aria-label={`Restart ${activeServer.name}`}
              title="Restart Server"
              className="apple-btn apple-btn-outline w-9 h-9 rounded-full inline-flex items-center justify-center disabled:opacity-50 cursor-pointer"
            >
              <RotateCw className={`w-4 h-4 ${busyAction === 'restart' ? 'animate-spin motion-reduce:animate-none' : ''}`} />
            </button>
          </div>

          <span aria-hidden="true" className="hidden sm:block h-6 w-px bg-border-subtle shrink-0" />

          {/* Right: Quick Destinations (Logs, Terminal, Servers) */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('logs')}
              aria-label="Open Logs"
              title="Open Logs"
              className="apple-btn apple-btn-ghost h-9 px-2.5 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium cursor-pointer whitespace-nowrap"
            >
              <ScrollText className="w-4 h-4" />
              <span className="hidden md:inline">Logs</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('terminal')}
              aria-label="Open Terminal"
              title="Open Terminal"
              className="apple-btn apple-btn-ghost h-9 px-2.5 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium cursor-pointer whitespace-nowrap"
            >
              <Terminal className="w-4 h-4" />
              <span className="hidden md:inline">Terminal</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('servers')}
              aria-label="All Servers"
              title="Manage Servers"
              className="apple-btn apple-btn-outline w-9 h-9 rounded-full inline-flex items-center justify-center cursor-pointer"
            >
              <Server className="w-4 h-4" />
            </button>
          </div>
        </LiquidGlassBar>
      </div>
    </div>
  );
});
