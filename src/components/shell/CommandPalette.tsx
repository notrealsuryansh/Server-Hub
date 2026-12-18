import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Blocks,
  Columns2,
  Contrast,
  Cpu,
  FolderOpen,
  GitBranch,
  Globe,
  KeyRound,
  Layers,
  LayoutDashboard,
  Network,
  Palette,
  Play,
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
  Upload,
  ZoomIn,
  ZoomOut,
  RotateCcw,
} from 'lucide-react';
import type { RouteId } from '../../shared/types';
import { useServerHub } from '../../context/ServerHubContext';

type SpotlightScope = 'all' | 'servers' | 'navigation' | 'logs' | 'actions';

interface CommandAction {
  id: string;
  scope: Exclude<SpotlightScope, 'all'>;
  category: string;
  label: string;
  hint?: string;
  icon: React.ReactNode;
  run: () => void;
}

const SCOPE_FILTERS: Array<{ id: SpotlightScope; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'servers', label: 'Servers' },
  { id: 'navigation', label: 'Views' },
  { id: 'logs', label: 'Logs & Alerts' },
  { id: 'actions', label: 'Actions' },
];

export function CommandPalette() {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    commandPaletteQuery,
    setCommandPaletteQuery,
    setRoute,
    setWorkbenchOpen,
    setAddServerModalOpen,
    setImportConfigModalOpen,
    setSelectedControlServerId,
    servers,
    groups,
    remotes,
    alerts,
    logs,
    incidents,
    startServer,
    stopServer,
    restartServer,
    settings,
    updateSettings,
    setUiZoom,
    adjustUiZoom,
  } = useServerHub();

  const [scope, setScope] = useState<SpotlightScope>('all');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (commandPaletteOpen) {
      setScope('all');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    } else {
      setCommandPaletteQuery('');
    }
  }, [commandPaletteOpen, setCommandPaletteQuery]);

  const actions = useMemo<CommandAction[]>(() => {
    if (!commandPaletteOpen) return [];
    const navRoutes: Array<{ id: RouteId; label: string; hint: string; icon: React.ReactNode }> = [
      { id: 'dashboard', label: 'Dashboard', hint: 'Host overview & telemetry', icon: <LayoutDashboard className="w-4 h-4" /> },
      { id: 'servers', label: 'Servers', hint: 'Manage local runtimes', icon: <Server className="w-4 h-4" /> },
      { id: 'groups', label: 'Groups', hint: 'Dependency stacks', icon: <Layers className="w-4 h-4" /> },
      { id: 'doctor', label: 'Server Doctor', hint: 'Diagnostics & incidents', icon: <Stethoscope className="w-4 h-4" /> },
      { id: 'logs', label: 'Logs', hint: 'Live log stream', icon: <ScrollText className="w-4 h-4" /> },
      { id: 'metrics', label: 'Metrics', hint: 'CPU, RAM & network', icon: <Activity className="w-4 h-4" /> },
      { id: 'processes', label: 'Processes', hint: 'OS process explorer', icon: <Cpu className="w-4 h-4" /> },
      { id: 'ports', label: 'Ports', hint: 'Active TCP listeners', icon: <Network className="w-4 h-4" /> },
      { id: 'alerts', label: 'Alerts', hint: 'Warnings & crashes', icon: <Bell className="w-4 h-4" /> },
      { id: 'git', label: 'Git Manager', hint: 'Branches, diff, worktrees', icon: <GitBranch className="w-4 h-4" /> },
      { id: 'api-client', label: 'API Client & Webhooks', hint: 'HTTP requests & hooks', icon: <Send className="w-4 h-4" /> },
      { id: 'files', label: 'Files', hint: 'Workspace browser', icon: <FolderOpen className="w-4 h-4" /> },
      { id: 'terminal', label: 'Terminal', hint: 'Interactive shell', icon: <Terminal className="w-4 h-4" /> },
      { id: 'mcp', label: 'MCP Server', hint: 'AI tools & tokens', icon: <Blocks className="w-4 h-4" /> },
      { id: 'remote', label: 'Remote Servers', hint: 'SSH targets', icon: <Globe className="w-4 h-4" /> },
      { id: 'environments', label: 'Environments', hint: 'Env vars & secrets', icon: <KeyRound className="w-4 h-4" /> },
      { id: 'settings', label: 'Settings', hint: 'Preferences & Developer Mode', icon: <Settings className="w-4 h-4" /> },
    ];

    const list: CommandAction[] = [
      {
        id: 'action-toggle-workbench',
        scope: 'actions',
        category: 'Workspace',
        label: 'Toggle Split-View Workbench (Logs + Terminal + Controls)',
        hint: 'Ctrl+Shift+W',
        icon: <Columns2 className="w-4 h-4 text-[var(--accent-text)]" />,
        run: () => setWorkbenchOpen((o) => !o),
      },
      {
        id: 'action-add-server',
        scope: 'actions',
        category: 'Action',
        label: 'Add New Server',
        hint: 'Configure process',
        icon: <Plus className="w-4 h-4 text-[var(--accent-text)]" />,
        run: () => {
          setRoute('servers');
          setAddServerModalOpen(true);
        },
      },
      {
        id: 'action-import-batch',
        scope: 'actions',
        category: 'Action',
        label: 'Import package.json / Batch Configure / JSON Formatter',
        hint: 'Multi-server setup',
        icon: <Upload className="w-4 h-4 text-[var(--accent-text)]" />,
        run: () => {
          setRoute('servers');
          setImportConfigModalOpen(true);
        },
      },
      {
        id: 'action-telegram-alerts',
        scope: 'actions',
        category: 'Alerts',
        label: 'Configure Telegram Bot Alerts & Auto-Heal Rules',
        hint: 'tg notifications',
        icon: <Bell className="w-4 h-4 text-[var(--accent-text)]" />,
        run: () => setRoute('alerts'),
      },
      {
        id: 'action-toggle-theme',
        scope: 'actions',
        category: 'Appearance',
        label:
          settings.appearance.theme === 'light'
            ? 'Switch to True Black Theme'
            : 'Switch to Light Theme',
        hint: 'Theme mode',
        icon: <Palette className="w-4 h-4 text-[var(--accent-text)]" />,
        run: () =>
          void updateSettings({
            ...settings,
            appearance: {
              ...settings.appearance,
              theme: settings.appearance.theme === 'light' ? 'true-black' : 'light',
            },
          }),
      },
      {
        id: 'action-toggle-glass',
        scope: 'actions',
        category: 'Appearance',
        label: settings.appearance.glassEffects
          ? 'Disable Liquid Glass Material'
          : 'Enable Liquid Glass Material',
        hint: 'Floating bars',
        icon: <Contrast className="w-4 h-4 text-[var(--accent-text)]" />,
        run: () =>
          void updateSettings({
            ...settings,
            appearance: {
              ...settings.appearance,
              glassEffects: !settings.appearance.glassEffects,
            },
          }),
      },
      {
        id: 'action-zoom-in',
        scope: 'actions',
        category: 'Zoom',
        label: `Zoom In Workspace (${Math.min(130, (settings.appearance.zoomPercent || 100) + 10)}%)`,
        hint: 'Ctrl+=',
        icon: <ZoomIn className="w-4 h-4 text-[var(--accent-text)]" />,
        run: () => adjustUiZoom(10),
      },
      {
        id: 'action-zoom-out',
        scope: 'actions',
        category: 'Zoom',
        label: `Zoom Out Workspace (${Math.max(80, (settings.appearance.zoomPercent || 100) - 10)}%)`,
        hint: 'Ctrl+-',
        icon: <ZoomOut className="w-4 h-4 text-[var(--accent-text)]" />,
        run: () => adjustUiZoom(-10),
      },
      {
        id: 'action-zoom-reset',
        scope: 'actions',
        category: 'Zoom',
        label: 'Reset Interface Zoom (100%)',
        hint: 'Ctrl+0',
        icon: <RotateCcw className="w-4 h-4 text-[var(--accent-text)]" />,
        run: () => setUiZoom(100),
      },
      ...servers.flatMap<CommandAction>((s) => [
        {
          id: `srv-toggle-${s.id}`,
          scope: 'servers',
          category: s.status === 'running' ? 'Running' : 'Stopped',
          label: `${s.status === 'running' ? 'Stop' : 'Start'} ${s.name}`,
          hint: `${s.runtime}${s.port ? ` :${s.port}` : ''}`,
          icon:
            s.status === 'running' ? (
              <Square className="w-4 h-4 text-error" />
            ) : (
              <Play className="w-4 h-4 text-success" />
            ),
          run: () => {
            setSelectedControlServerId(s.id);
            void (s.status === 'running' ? stopServer(s.id) : startServer(s.id));
          },
        },
        {
          id: `srv-restart-${s.id}`,
          scope: 'servers',
          category: 'Server',
          label: `Restart ${s.name}`,
          hint: s.command,
          icon: <RotateCw className="w-4 h-4 text-[var(--accent-text)]" />,
          run: () => {
            setSelectedControlServerId(s.id);
            void restartServer(s.id);
          },
        },
      ]),
      ...navRoutes.map((r) => ({
        id: `nav-${r.id}`,
        scope: 'navigation' as const,
        category: 'View',
        label: r.label,
        hint: r.hint,
        icon: r.icon,
        run: () => setRoute(r.id),
      })),
      ...groups.map((g) => ({
        id: `grp-${g.id}`,
        scope: 'servers' as const,
        category: 'Group',
        label: `Open Group: ${g.name}`,
        hint: `${g.serverIds.length} servers`,
        icon: <Layers className="w-4 h-4" />,
        run: () => setRoute('groups'),
      })),
      ...remotes.map((r) => ({
        id: `rem-${r.id}`,
        scope: 'navigation' as const,
        category: 'Remote',
        label: `Inspect Remote: ${r.name}`,
        hint: `${r.username}@${r.host}`,
        icon: <Globe className="w-4 h-4" />,
        run: () => setRoute('remote'),
      })),
      ...alerts.slice(0, 12).map((a) => ({
        id: `alt-${a.id}`,
        scope: 'logs' as const,
        category: a.severity === 'critical' ? 'Critical' : a.severity === 'warning' ? 'Warning' : 'Alert',
        label: a.title,
        hint: a.source,
        icon: <Bell className="w-4 h-4 text-warning" />,
        run: () => setRoute('alerts'),
      })),
      ...incidents.slice(0, 10).map((inc) => ({
        id: `inc-${inc.id}`,
        scope: 'logs' as const,
        category: 'Incident',
        label: inc.title,
        hint: inc.serverName,
        icon: <AlertTriangle className="w-4 h-4 text-error" />,
        run: () => setRoute('doctor'),
      })),
      ...logs
        .slice(-25)
        .reverse()
        .map((l) => ({
          id: `log-${l.id}`,
          scope: 'logs' as const,
          category: `Log ${l.level}`,
          label: l.message,
          hint: l.serverName,
          icon: <ScrollText className="w-4 h-4 text-secondary" />,
          run: () => setRoute('logs'),
        })),
    ];

    const q = commandPaletteQuery.trim().toLowerCase();
    return list.filter((item) => {
      if (scope !== 'all' && item.scope !== scope) return false;
      if (!q) {
        return item.scope !== 'logs' || scope === 'logs';
      }
      return (
        item.label.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        (item.hint && item.hint.toLowerCase().includes(q))
      );
    });
  }, [
    alerts,
    commandPaletteOpen,
    commandPaletteQuery,
    groups,
    incidents,
    logs,
    remotes,
    restartServer,
    scope,
    servers,
    setAddServerModalOpen,
    setImportConfigModalOpen,
    setRoute,
    setWorkbenchOpen,
    setSelectedControlServerId,
    settings,
    startServer,
    stopServer,
    updateSettings,
    adjustUiZoom,
    setUiZoom,
  ]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [commandPaletteQuery, scope]);

  useEffect(() => {
    if (!commandPaletteOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setCommandPaletteOpen(false);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        const curIdx = SCOPE_FILTERS.findIndex((s) => s.id === scope);
        const nextIdx = (curIdx + 1) % SCOPE_FILTERS.length;
        setScope(SCOPE_FILTERS[nextIdx].id);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((i) => (actions.length ? (i + 1) % actions.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((i) => (actions.length ? (i - 1 + actions.length) % actions.length : 0));
      } else if (e.key === 'Enter' && actions[selectedIndex]) {
        e.preventDefault();
        actions[selectedIndex].run();
        setCommandPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [actions, commandPaletteOpen, scope, selectedIndex, setCommandPaletteOpen]);

  if (!commandPaletteOpen) return null;

  const glassEnabled = settings.appearance.glassEffects;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center pt-[12vh] px-4 apple-backdrop-fade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setCommandPaletteOpen(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Spotlight Search & Command Palette"
        className={`w-full max-w-2xl rounded-[24px] border overflow-hidden apple-modal-zoom ${
          glassEnabled
            ? 'liquid-glass-panel liquid-glass-modal'
            : 'bg-surface border-border-strong shadow-2xl'
        }`}
      >
        <div className="flex items-center gap-3 px-4 h-13 border-b border-border-subtle">
          <Search className="w-4.5 h-4.5 text-[var(--accent-text)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            aria-label="Search commands, routes, servers, or logs"
            value={commandPaletteQuery}
            onChange={(e) => setCommandPaletteQuery(e.target.value)}
            placeholder="Search servers, views, logs, alerts, or actions..."
            className="flex-1 bg-transparent text-[15px] text-primary placeholder:text-muted rounded focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2"
          />
          <kbd className="px-2 py-0.5 text-[11px] font-mono text-secondary bg-elevated/60 border border-border-subtle rounded-full">
            Esc
          </kbd>
        </div>

        <div className="flex items-center gap-1 px-3 py-2 border-b border-border-subtle overflow-x-auto">
          {SCOPE_FILTERS.map((f) => {
            const active = scope === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setScope(f.id)}
                className={`apple-segment-item h-7 px-3 rounded-full text-[12px] whitespace-nowrap cursor-pointer ${
                  active
                    ? glassEnabled
                      ? 'liquid-glass-active-pill text-primary font-semibold'
                      : 'bg-elevated text-primary font-semibold border border-border-subtle'
                    : 'text-secondary font-medium hover:text-primary hover:bg-hover/40'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        <div className="max-h-88 overflow-y-auto p-2">
          {actions.length === 0 ? (
            <div className="py-12 text-center text-[13px] text-muted">
              No matching servers, views, logs, or actions found.
            </div>
          ) : (
            actions.slice(0, 40).map((item, idx) => {
              const active = idx === selectedIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => {
                    item.run();
                    setCommandPaletteOpen(false);
                  }}
                  className={`apple-menu-item w-full flex items-center justify-between gap-3 px-3 py-2 text-left cursor-pointer ${
                    active ? 'bg-hover/70 text-primary' : 'text-secondary'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span className="text-muted shrink-0">{item.icon}</span>
                    <span className="text-[13px] font-medium truncate">{item.label}</span>
                  </span>
                  <span className="flex items-center gap-2 shrink-0 max-w-[44%]">
                    {item.hint && (
                      <span className="text-[11px] font-mono text-muted truncate">{item.hint}</span>
                    )}
                    <span className="text-[11px] text-secondary px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/[0.08] shrink-0">
                      {item.category}
                    </span>
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between px-4 py-2 border-t border-border-subtle text-[11px] text-muted">
          <div className="flex items-center gap-3">
            <span>↑↓ Navigate</span>
            <span>↵ Select</span>
            <span>Tab Switch filter</span>
          </div>
          <span>{actions.length} results</span>
        </div>
      </div>
    </div>
  );
}
