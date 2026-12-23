import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Columns2,
  HeartPulse,
  Play,
  Plus,
  RotateCw,
  ScrollText,
  Square,
  Terminal as TerminalIcon,
  Trash2,
  X,
} from 'lucide-react';
import type { LogLevel } from '../../shared/types';
import { api } from '../../lib/api';
import { apiUrl } from '../../lib/apiBase';
import { formatMb, formatTimestamp } from '../../lib/format';
import { useServerHub } from '../../context/ServerHubContext';
import { Button, SearchField, Select, StatusIndicator } from '../ui/Primitives';

interface WorkbenchTerm {
  id: string;
  title: string;
  output: string;
  history: string[];
}

export function SplitWorkbench() {
  const {
    workbenchOpen,
    setWorkbenchOpen,
    servers,
    logs,
    settings,
    selectedControlServerId,
    setSelectedControlServerId,
    startServer,
    stopServer,
    restartServer,
    checkServerHealth,
    clearLogs,
    setRoute,
  } = useServerHub();

  const [logScope, setLogScope] = useState<'selected' | 'all'>('selected');
  const [logLevel, setLogLevel] = useState<'ALL' | LogLevel>('ALL');
  const [logQuery, setLogQuery] = useState('');
  const [term, setTerm] = useState<WorkbenchTerm | null>(null);
  const [termInput, setTermInput] = useState('');
  const [histIdx, setHistIdx] = useState(-1);
  const logViewportRef = useRef<HTMLDivElement>(null);
  const termViewportRef = useRef<HTMLPreElement>(null);
  const streamRef = useRef<EventSource | null>(null);

  const activeServer = useMemo(() => {
    if (selectedControlServerId) {
      const found = servers.find((s) => s.id === selectedControlServerId);
      if (found) return found;
    }
    return servers.find((s) => s.status === 'running') || servers[0] || null;
  }, [selectedControlServerId, servers]);

  const attachTermStream = useCallback((id: string) => {
    streamRef.current?.close();
    const es = new EventSource(apiUrl(`/api/terminal/sessions/${id}/stream`));
    es.addEventListener('data', (ev) => {
      try {
        const chunk = JSON.parse((ev as MessageEvent).data) as string;
        setTerm((prev) =>
          prev && prev.id === id
            ? { ...prev, output: (prev.output + chunk).slice(-32000) }
            : prev
        );
      } catch {
        // ignore parse errors
      }
    });
    streamRef.current = es;
  }, []);

  const createNewTerminal = useCallback(async () => {
    const res = await api.createTerminalSession();
    const created: WorkbenchTerm = {
      id: res.session.id,
      title: res.session.title,
      output: '',
      history: [],
    };
    setTerm(created);
    attachTermStream(created.id);
  }, [attachTermStream]);

  useEffect(() => {
    if (!workbenchOpen) return;
    let cancelled = false;
    api.listTerminalSessions().then(async (res) => {
      if (cancelled) return;
      if (res.sessions.length > 0) {
        const first = res.sessions[0];
        setTerm((prev) =>
          prev && prev.id === first.id
            ? prev
            : { id: first.id, title: first.title, output: '', history: [] }
        );
        attachTermStream(first.id);
      } else {
        await createNewTerminal();
      }
    });
    return () => {
      cancelled = true;
      streamRef.current?.close();
      streamRef.current = null;
    };
  }, [attachTermStream, createNewTerminal, workbenchOpen]);

  useEffect(() => {
    if (!workbenchOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setWorkbenchOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setWorkbenchOpen, workbenchOpen]);

  const filteredLogs = useMemo(() => {
    const q = logQuery.trim().toLowerCase();
    return logs
      .filter((entry) => {
        if (logScope === 'selected' && activeServer && entry.serverId !== activeServer.id) {
          return false;
        }
        if (logLevel !== 'ALL' && entry.level !== logLevel) return false;
        if (q) {
          return (
            entry.message.toLowerCase().includes(q) ||
            entry.serverName.toLowerCase().includes(q)
          );
        }
        return true;
      })
      .slice(-140);
  }, [activeServer, logLevel, logQuery, logScope, logs]);

  useEffect(() => {
    if (logViewportRef.current) {
      logViewportRef.current.scrollTop = logViewportRef.current.scrollHeight;
    }
  }, [filteredLogs.length, workbenchOpen]);

  useEffect(() => {
    if (termViewportRef.current) {
      termViewportRef.current.scrollTop = termViewportRef.current.scrollHeight;
    }
  }, [term?.output, workbenchOpen]);

  if (!workbenchOpen) return null;

  const sendCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!term) return;
    const cmd = termInput;
    setTermInput('');
    setHistIdx(-1);
    if (cmd.trim()) {
      setTerm((prev) => (prev ? { ...prev, history: [...prev.history, cmd] } : prev));
    }
    await api.execTerminalCommand(term.id, cmd);
  };

  const handleTermKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!term) return;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (term.history.length === 0) return;
      const next = Math.min(term.history.length - 1, histIdx + 1);
      setHistIdx(next);
      setTermInput(term.history[term.history.length - 1 - next] || '');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (histIdx <= 0) {
        setHistIdx(-1);
        setTermInput('');
      } else {
        const next = histIdx - 1;
        setHistIdx(next);
        setTermInput(term.history[term.history.length - 1 - next] || '');
      }
    } else if (e.ctrlKey && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      void api.interruptTerminal(term.id);
    }
  };

  const glassEnabled = settings.appearance.glassEffects;

  return (
    <div
      className="fixed inset-0 z-40 bg-slate-900/35 dark:bg-black/55 flex items-center justify-center p-3 md:p-5 apple-backdrop-fade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setWorkbenchOpen(false);
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Split-View Operational Workbench"
        className={`w-full max-w-[1380px] h-[88vh] rounded-[24px] border border-border-subtle flex flex-col overflow-hidden apple-modal-zoom ${
          glassEnabled ? 'liquid-glass-panel liquid-glass-modal' : 'bg-surface shadow-2xl'
        }`}
      >
        {/* Top Server Control Ribbon */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-border-subtle bg-elevated/45 shrink-0">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <div className="inline-flex items-center gap-2 text-[14px] font-semibold text-primary">
              <Columns2 className="w-4 h-4 text-[var(--accent-text)]" />
              <span>Split Workbench</span>
            </div>

            {servers.length > 0 ? (
              <Select
                ariaLabel="Select workbench server"
                value={activeServer?.id || ''}
                onChange={(id) => setSelectedControlServerId(id)}
                options={servers.map((s) => ({
                  value: s.id,
                  label: `${s.name}${s.port ? ` :${s.port}` : ''}`,
                }))}
                className="w-52"
              />
            ) : (
              <span className="text-[12px] text-muted">No managed servers configured</span>
            )}

            {activeServer && (
              <div className="flex flex-wrap items-center gap-3 text-[12px]">
                <StatusIndicator status={activeServer.status} />
                <span className="font-mono tabular-nums text-secondary">
                  PID {activeServer.pid || '—'}
                </span>
                <span className="font-mono tabular-nums text-secondary">
                  CPU {activeServer.status === 'running' ? `${activeServer.cpuPercent.toFixed(1)}%` : '—'}
                </span>
                <span className="font-mono tabular-nums text-secondary">
                  RAM {activeServer.status === 'running' ? formatMb(activeServer.ramMb) : '—'}
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeServer && (
              <>
                {activeServer.status === 'running' ? (
                  <Button
                    size="xs"
                    variant="danger"
                    icon={<Square className="w-3 h-3" />}
                    onClick={() => void stopServer(activeServer.id)}
                  >
                    Stop
                  </Button>
                ) : (
                  <Button
                    size="xs"
                    variant="primary"
                    icon={<Play className="w-3 h-3" />}
                    onClick={() => void startServer(activeServer.id)}
                  >
                    Start
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="secondary"
                  icon={<RotateCw className="w-3 h-3" />}
                  onClick={() => void restartServer(activeServer.id)}
                >
                  Restart
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  icon={<HeartPulse className="w-3 h-3" />}
                  onClick={() => void checkServerHealth(activeServer.id)}
                >
                  Health
                </Button>
              </>
            )}

            <button
              type="button"
              onClick={() => setWorkbenchOpen(false)}
              aria-label="Close Split-View Workbench"
              className="apple-btn apple-btn-ghost w-8 h-8 inline-flex items-center justify-center rounded-full text-muted hover:text-primary cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Side-by-Side Split Content */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-border-subtle">
          {/* Left Pane: Live Logs */}
          <div className="flex flex-col min-h-0 bg-app/75">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 border-b border-border-subtle bg-surface/65 shrink-0">
              <div className="flex items-center gap-2">
                <ScrollText className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                <span className="text-[13px] font-semibold text-primary">Live Logs</span>
                <div className="apple-segment-group ml-1">
                  <button
                    type="button"
                    data-active={logScope === 'selected'}
                    onClick={() => setLogScope('selected')}
                    className={`apple-segment-item h-6 px-2.5 text-[11px] font-medium cursor-pointer ${
                      logScope === 'selected' ? 'text-primary' : 'text-secondary'
                    }`}
                  >
                    {activeServer ? activeServer.name : 'Selected'}
                  </button>
                  <button
                    type="button"
                    data-active={logScope === 'all'}
                    onClick={() => setLogScope('all')}
                    className={`apple-segment-item h-6 px-2.5 text-[11px] font-medium cursor-pointer ${
                      logScope === 'all' ? 'text-primary' : 'text-secondary'
                    }`}
                  >
                    All
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <Select
                  ariaLabel="Workbench log severity"
                  value={logLevel}
                  onChange={(v) => setLogLevel(v as 'ALL' | LogLevel)}
                  options={[
                    { value: 'ALL', label: 'All Levels' },
                    { value: 'INFO', label: 'INFO' },
                    { value: 'WARN', label: 'WARN' },
                    { value: 'ERROR', label: 'ERROR' },
                  ]}
                  className="w-28"
                />
                <SearchField
                  value={logQuery}
                  onChange={setLogQuery}
                  placeholder="Filter..."
                  className="w-36"
                />
                <Button
                  size="xs"
                  variant="ghost"
                  icon={<Trash2 className="w-3 h-3" />}
                  onClick={() =>
                    void clearLogs(logScope === 'selected' && activeServer ? activeServer.id : 'all')
                  }
                  title="Clear logs"
                />
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setWorkbenchOpen(false);
                    setRoute('logs');
                  }}
                >
                  Full
                </Button>
              </div>
            </div>

            <div
              ref={logViewportRef}
              className="flex-1 min-h-0 overflow-y-auto p-3 font-mono text-[12px] leading-relaxed space-y-1"
            >
              {filteredLogs.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center text-muted py-12">
                  <ScrollText className="w-5 h-5 mb-2 opacity-60" />
                  <p className="text-[13px] text-secondary">No log entries matching the current filter.</p>
                </div>
              ) : (
                filteredLogs.map((l) => (
                  <div key={l.id} className="flex items-baseline gap-2">
                    <span className="text-muted shrink-0 text-[11px]">
                      {formatTimestamp(l.timestamp, settings.logs.timestampFormat)}
                    </span>
                    <span className="text-secondary shrink-0 text-[11px] max-w-[110px] truncate">
                      [{l.serverName}]
                    </span>
                    <span
                      className={`shrink-0 text-[11px] font-semibold ${
                        l.level === 'ERROR'
                          ? 'text-error'
                          : l.level === 'WARN'
                          ? 'text-warning'
                          : 'text-[var(--accent-text)]'
                      }`}
                    >
                      {l.level}
                    </span>
                    <span className="text-primary break-all">{l.message}</span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Right Pane: Embedded Interactive Terminal */}
          <div className="flex flex-col min-h-0 bg-[#050507] text-[#E4E4E7]">
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-border-subtle bg-surface/80 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <TerminalIcon className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                <span className="text-[13px] font-semibold text-primary">Interactive Terminal</span>
                {term && (
                  <span className="text-[11px] font-mono text-muted truncate">{term.title}</span>
                )}
              </div>

              <div className="flex items-center gap-1">
                {term && (
                  <>
                    <Button
                      size="xs"
                      variant="ghost"
                      icon={<Square className="w-3 h-3 text-warning" />}
                      onClick={() => void api.interruptTerminal(term.id)}
                    >
                      Ctrl+C
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      icon={<Trash2 className="w-3 h-3" />}
                      onClick={async () => {
                        await api.clearTerminal(term.id);
                        setTerm((prev) => (prev ? { ...prev, output: '' } : prev));
                      }}
                    >
                      Clear
                    </Button>
                  </>
                )}
                <Button
                  size="xs"
                  variant="ghost"
                  icon={<Plus className="w-3 h-3" />}
                  onClick={() => void createNewTerminal()}
                  title="New shell session"
                />
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setWorkbenchOpen(false);
                    setRoute('terminal');
                  }}
                >
                  Full
                </Button>
              </div>
            </div>

            <pre
              ref={termViewportRef}
              style={{ fontSize: `${settings.terminal.fontSize || 13}px` }}
              className="flex-1 min-h-0 overflow-y-auto p-3.5 font-mono leading-relaxed whitespace-pre-wrap break-words m-0"
            >
              {term?.output || 'Connected to workspace shell...\n'}
            </pre>

            <form
              onSubmit={sendCommand}
              className="flex items-center gap-2 px-3.5 py-2.5 border-t border-border-subtle bg-surface/40 shrink-0"
            >
              <span className="font-mono text-[13px] text-[var(--accent-text)] select-none">$</span>
              <input
                type="text"
                aria-label="Workbench terminal command"
                value={termInput}
                onChange={(e) => setTermInput(e.target.value)}
                onKeyDown={handleTermKey}
                style={{ fontSize: `${settings.terminal.fontSize || 13}px` }}
                placeholder="Run shell command (e.g. pwd, ls, docker ps)..."
                className="flex-1 bg-transparent font-mono text-primary placeholder:text-muted focus:outline-none"
              />
            </form>
          </div>
        </div>
      </section>
    </div>
  );
}
