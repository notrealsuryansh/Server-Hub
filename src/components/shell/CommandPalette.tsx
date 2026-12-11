import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  Blocks,
  Cpu,
  FolderOpen,
  Globe,
  KeyRound,
  Layers,
  LayoutDashboard,
  Network,
  Palette,
  Play,
  Plus,
  ScrollText,
  Search,
  Server,
  Settings,
  Square,
  Terminal,
  Upload,
} from 'lucide-react';
import type { RouteId } from '../../shared/types';
import { useServerHub } from '../../context/ServerHubContext';

interface CommandAction {
  id: string;
  category: string;
  label: string;
  hint?: string;
  icon: React.ReactNode;
  run: () => void;
}

export function CommandPalette() {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    setRoute,
    setAddServerModalOpen,
    setImportConfigModalOpen,
    servers,
    groups,
    remotes,
    startServer,
    stopServer,
    settings,
    updateSettings,
  } = useServerHub();

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (commandPaletteOpen) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [commandPaletteOpen]);

  const actions = useMemo<CommandAction[]>(() => {
    const navRoutes: Array<{ id: RouteId; label: string; icon: React.ReactNode }> = [
      { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" /> },
      { id: 'servers', label: 'Servers', icon: <Server className="w-4 h-4" /> },
      { id: 'groups', label: 'Groups', icon: <Layers className="w-4 h-4" /> },
      { id: 'logs', label: 'Logs', icon: <ScrollText className="w-4 h-4" /> },
      { id: 'metrics', label: 'Metrics', icon: <Activity className="w-4 h-4" /> },
      { id: 'processes', label: 'Processes', icon: <Cpu className="w-4 h-4" /> },
      { id: 'ports', label: 'Ports', icon: <Network className="w-4 h-4" /> },
      { id: 'files', label: 'Files', icon: <FolderOpen className="w-4 h-4" /> },
      { id: 'terminal', label: 'Terminal', icon: <Terminal className="w-4 h-4" /> },
      { id: 'remote', label: 'Remote Servers', icon: <Globe className="w-4 h-4" /> },
      { id: 'environments', label: 'Environments', icon: <KeyRound className="w-4 h-4" /> },
      { id: 'alerts', label: 'Alerts', icon: <Bell className="w-4 h-4" /> },
      { id: 'mcp', label: 'MCP Server', icon: <Blocks className="w-4 h-4" /> },
      { id: 'settings', label: 'Settings', icon: <Settings className="w-4 h-4" /> },
    ];

    const list: CommandAction[] = [
      {
        id: 'action-add-server',
        category: 'Actions',
        label: 'Add New Server',
        hint: 'Configure local process',
        icon: <Plus className="w-4 h-4 text-accent" />,
        run: () => {
          setRoute('servers');
          setAddServerModalOpen(true);
        },
      },
      {
        id: 'action-import-batch',
        category: 'Actions',
        label: 'Import package.json / Batch Configure / JSON Formatter',
        hint: 'Multi-server setup',
        icon: <Upload className="w-4 h-4 text-accent" />,
        run: () => {
          setRoute('servers');
          setImportConfigModalOpen(true);
        },
      },
      {
        id: 'action-toggle-theme',
        category: 'Actions',
        label:
          settings.appearance.theme === 'light'
            ? 'Switch to True Black Theme'
            : 'Switch to Light Theme',
        hint: 'Appearance',
        icon: <Palette className="w-4 h-4 text-accent" />,
        run: () =>
          updateSettings({
            ...settings,
            appearance: {
              ...settings.appearance,
              theme: settings.appearance.theme === 'light' ? 'true-black' : 'light',
            },
          }),
      },
      ...navRoutes.map((r) => ({
        id: `nav-${r.id}`,
        category: 'Navigation',
        label: `Go to ${r.label}`,
        hint: `#/${r.id}`,
        icon: r.icon,
        run: () => setRoute(r.id),
      })),
      ...servers.map((s) => ({
        id: `srv-${s.id}`,
        category: 'Servers',
        label: `${s.status === 'running' ? 'Stop' : 'Start'} ${s.name}`,
        hint: `${s.runtime}${s.port ? ` · :${s.port}` : ''}`,
        icon:
          s.status === 'running' ? (
            <Square className="w-4 h-4 text-error" />
          ) : (
            <Play className="w-4 h-4 text-success" />
          ),
        run: () => (s.status === 'running' ? stopServer(s.id) : startServer(s.id)),
      })),
      ...groups.map((g) => ({
        id: `grp-${g.id}`,
        category: 'Groups',
        label: `Open Group: ${g.name}`,
        hint: `${g.serverIds.length} servers`,
        icon: <Layers className="w-4 h-4" />,
        run: () => setRoute('groups'),
      })),
      ...remotes.map((r) => ({
        id: `rem-${r.id}`,
        category: 'Remote Hosts',
        label: `Inspect Remote: ${r.name}`,
        hint: `${r.username}@${r.host}`,
        icon: <Globe className="w-4 h-4" />,
        run: () => setRoute('remote'),
      })),
    ];

    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (a) =>
        a.label.toLowerCase().includes(q) ||
        a.category.toLowerCase().includes(q) ||
        (a.hint && a.hint.toLowerCase().includes(q))
    );
  }, [
    groups,
    query,
    remotes,
    servers,
    setAddServerModalOpen,
    setImportConfigModalOpen,
    setRoute,
    settings,
    startServer,
    stopServer,
    updateSettings,
  ]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (!commandPaletteOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setCommandPaletteOpen(false);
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
  }, [actions, commandPaletteOpen, selectedIndex, setCommandPaletteOpen]);

  if (!commandPaletteOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-start justify-center pt-[14vh] px-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setCommandPaletteOpen(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command Palette"
        className="w-full max-w-xl rounded-2xl border border-border-subtle bg-surface liquid-glass-panel shadow-2xl overflow-hidden"
      >
        <div className="flex items-center gap-3 px-4 h-12 border-b border-border-subtle">
          <Search className="w-4 h-4 text-muted shrink-0" />
          <input
            ref={inputRef}
            type="text"
            aria-label="Search commands, routes, or servers"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Type a command, route, or server name..."
            className="flex-1 bg-transparent text-[14px] text-primary placeholder:text-muted rounded focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2"
          />
          <kbd className="px-1.5 py-0.5 text-[11px] font-mono text-muted bg-elevated border border-border-subtle rounded">
            Esc
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-1.5">
          {actions.length === 0 ? (
            <div className="py-10 text-center text-[13px] text-muted">
              No matching commands found.
            </div>
          ) : (
            actions.map((item, idx) => {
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
                  className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                    active ? 'bg-elevated text-primary' : 'text-secondary hover:bg-hover/60'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span className="text-muted shrink-0">{item.icon}</span>
                    <span className="text-[13px] font-medium truncate">{item.label}</span>
                  </span>
                  <span className="flex items-center gap-2 shrink-0">
                    {item.hint && (
                      <span className="text-[11px] font-mono text-muted">{item.hint}</span>
                    )}
                    <span className="text-[11px] text-muted px-1.5 py-0.5 rounded bg-app border border-border-subtle">
                      {item.category}
                    </span>
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
