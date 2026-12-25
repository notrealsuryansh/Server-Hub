import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, Loader2, RotateCcw, Square, Trash2 } from 'lucide-react';
import type { ManagedServer } from '../../shared/types';
import { api } from '../../lib/api';
import { apiUrl } from '../../lib/apiBase';
import { AnsiOutput } from '../terminal/AnsiOutput';

function shortenPath(cwd: string): string {
  if (!cwd) return '~';
  return cwd.replace(/^\/root(?=\/|$)/, '~').replace(/^\/home\/[^/]+(?=\/|$)/, '~');
}

export function ServerTerminalPanel({
  server,
  fontSize = 13,
  onOpenFullTerminal,
}: {
  server: ManagedServer;
  fontSize?: number;
  onOpenFullTerminal: () => void;
}) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [cwd, setCwd] = useState(server.cwd || '.');
  const [shell, setShell] = useState('bash');
  const [output, setOutput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [exited, setExited] = useState(false);
  const [exitCode, setExitCode] = useState<number | null>(null);
  const [connecting, setConnecting] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [input, setInput] = useState('');
  const [histIdx, setHistIdx] = useState(-1);
  const [draft, setDraft] = useState('');
  const [suggestions, setSuggestions] = useState<string[]>([]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<EventSource | null>(null);
  const sessionMapRef = useRef<Map<string, string>>(new Map());

  const attachStream = useCallback((id: string) => {
    streamRef.current?.close();
    const es = new EventSource(apiUrl(`/api/terminal/sessions/${id}/stream`));
    let isFirst = true;

    es.addEventListener('data', (ev) => {
      try {
        const chunk = JSON.parse((ev as MessageEvent).data) as string;
        setOutput((prev) => {
          const next = isFirst ? chunk : prev + chunk;
          return next.length > 160_000 ? next.slice(next.length - 160_000) : next;
        });
        isFirst = false;
      } catch {
        // ignore
      }
    });

    es.addEventListener('meta', (ev) => {
      try {
        const meta = JSON.parse((ev as MessageEvent).data) as {
          cwd?: string;
          shell?: string;
          running?: boolean;
          exited?: boolean;
          exitCode?: number | null;
        };
        if (meta.cwd) setCwd(meta.cwd);
        if (meta.shell) setShell(meta.shell);
        if (meta.running !== undefined) setRunning(meta.running);
        if (meta.exited !== undefined) setExited(meta.exited);
        if (meta.exitCode !== undefined) setExitCode(meta.exitCode);
      } catch {
        // ignore
      }
    });

    es.addEventListener('clear', () => {
      isFirst = false;
      setOutput('');
    });

    streamRef.current = es;
  }, []);

  useEffect(() => {
    let cancelled = false;
    setConnecting(true);
    setError(null);
    setOutput('');
    setInput('');
    setHistIdx(-1);
    setDraft('');
    setSuggestions([]);

    const ensureSession = async () => {
      try {
        const list = await api.listTerminalSessions();
        const mappedId = sessionMapRef.current.get(server.id);
        const existing =
          (mappedId && list.sessions.find((s) => s.id === mappedId)) ||
          list.sessions.find((s) => s.title === `Server: ${server.name}`);

        if (existing) {
          if (cancelled) return;
          sessionMapRef.current.set(server.id, existing.id);
          setSessionId(existing.id);
          setCwd(existing.cwd || server.cwd || '.');
          setShell(existing.shell || 'bash');
          setHistory(existing.commands || []);
          setRunning(Boolean(existing.running));
          setExited(Boolean(existing.exited));
          setExitCode(existing.exitCode ?? null);
          attachStream(existing.id);
          return;
        }

        const created = await api.createTerminalSession(`Server: ${server.name}`, server.cwd);
        if (cancelled) return;
        const s = created.session;
        sessionMapRef.current.set(server.id, s.id);
        setSessionId(s.id);
        setCwd(s.cwd || server.cwd || '.');
        setShell(s.shell || 'bash');
        setHistory(s.commands || []);
        setRunning(Boolean(s.running));
        setExited(Boolean(s.exited));
        setExitCode(s.exitCode ?? null);
        attachStream(s.id);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to start server shell.');
        }
      } finally {
        if (!cancelled) setConnecting(false);
      }
    };

    void ensureSession();
    return () => {
      cancelled = true;
      streamRef.current?.close();
      streamRef.current = null;
    };
  }, [attachStream, server.cwd, server.id, server.name]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'auto' });
  }, [output, exited, suggestions.length]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionId) return;
    setSuggestions([]);
    if (exited) {
      await handleRestart();
      return;
    }
    const cmd = input;
    setInput('');
    setHistIdx(-1);
    setDraft('');
    if (cmd.trim() === 'clear' || cmd.trim() === 'cls') {
      await api.clearTerminal(sessionId);
      setOutput('');
      return;
    }
    if (cmd.trim()) {
      setHistory((prev) => (prev[prev.length - 1] === cmd ? prev : [...prev, cmd]));
    }
    await api.execTerminalCommand(sessionId, cmd);
  };

  const handleRestart = async () => {
    if (!sessionId) return;
    const res = await api.restartTerminalSession(sessionId);
    setCwd(res.session.cwd || server.cwd || '.');
    setShell(res.session.shell || shell);
    setRunning(false);
    setExited(false);
    setExitCode(null);
  };

  const handleKeyDown = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!sessionId) return;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length === 0) return;
      if (histIdx === -1) setDraft(input);
      const next = Math.min(history.length - 1, histIdx + 1);
      setHistIdx(next);
      setInput(history[history.length - 1 - next] || '');
      setSuggestions([]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (histIdx <= 0) {
        setHistIdx(-1);
        setInput(draft);
      } else {
        const next = histIdx - 1;
        setHistIdx(next);
        setInput(history[history.length - 1 - next] || '');
      }
      setSuggestions([]);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      if (exited) return;
      try {
        const res = await api.completeTerminalInput(sessionId, input);
        if (res.replacement !== null) setInput(res.replacement);
        setSuggestions(res.candidates.length > 1 ? res.candidates : []);
      } catch {
        // ignore
      }
    } else if (e.ctrlKey && e.key.toLowerCase() === 'c') {
      const sel = window.getSelection()?.toString();
      if (sel && sel.length > 0) return;
      e.preventDefault();
      setInput('');
      setSuggestions([]);
      await api.interruptTerminal(sessionId);
    } else if (e.ctrlKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      setSuggestions([]);
      await api.clearTerminal(sessionId);
      setOutput('');
    }
  };

  if (error) {
    return (
      <div className="rounded-xl border border-error/35 bg-error/10 p-4 text-[12px] text-error">
        {error}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-white/10 bg-[#0c0d12] text-[#e4e4e7] overflow-hidden flex flex-col min-h-[340px] max-h-[540px]">
      <div className="flex items-center justify-between gap-2 px-3 h-9 border-b border-white/10 bg-[#15171e] shrink-0">
        <div className="flex items-center gap-2 min-w-0 font-mono text-[11px]">
          <span className="text-[#f4f4f5] font-semibold truncate">{shell}</span>
          <span className="text-[#71717a]">·</span>
          <span className="text-[#38bdf8] truncate">{shortenPath(cwd)}</span>
          {running && (
            <Loader2 className="w-3 h-3 animate-spin motion-reduce:animate-none text-amber-400 shrink-0" />
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {sessionId && (
            <>
              <button
                type="button"
                onClick={() => void api.interruptTerminal(sessionId)}
                title="Interrupt command (Ctrl+C)"
                className="inline-flex items-center gap-1 h-6 px-2 rounded text-[11px] text-[#d4d4d8] hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <Square className="w-2.5 h-2.5 text-amber-400" />
                Ctrl+C
              </button>
              <button
                type="button"
                onClick={async () => {
                  await api.clearTerminal(sessionId);
                  setOutput('');
                }}
                title="Clear terminal (Ctrl+L)"
                className="inline-flex items-center gap-1 h-6 px-2 rounded text-[11px] text-[#d4d4d8] hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                Clear
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onOpenFullTerminal}
            title="Open full-window Terminal"
            className="inline-flex items-center gap-1 h-6 px-2 rounded text-[11px] text-[#38bdf8] hover:bg-[#38bdf8]/15 cursor-pointer"
          >
            <ExternalLink className="w-3 h-3" />
            Full
          </button>
        </div>
      </div>

      <div
        ref={scrollRef}
        onMouseUp={() => {
          const sel = window.getSelection()?.toString();
          if (!sel) inputRef.current?.focus({ preventScroll: true });
        }}
        style={{ fontSize: `${Math.min(14, Math.max(12, fontSize - 1))}px` }}
        className="flex-1 min-h-0 overflow-y-auto px-3.5 py-2.5 font-mono leading-[1.55] cursor-text select-text"
      >
        {connecting ? (
          <div className="text-[#71717a] flex items-center gap-2 text-[12px]">
            <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" />
            Opening shell in {server.cwd}...
          </div>
        ) : (
          <>
            {output && (
              <pre className="m-0 whitespace-pre-wrap break-words font-mono">
                <AnsiOutput text={output} />
              </pre>
            )}

            {exited ? (
              <div className="mt-2 inline-flex flex-wrap items-center gap-2.5 px-2.5 py-1.5 rounded-lg border border-white/12 bg-[#181a22] text-[12px]">
                <span>Shell exited (code {exitCode ?? 0}).</span>
                <button
                  type="button"
                  onClick={() => void handleRestart()}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#38bdf8]/15 text-[#38bdf8] hover:bg-[#38bdf8]/25 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Restart
                </button>
              </div>
            ) : (
              <form onSubmit={(e) => void handleSubmit(e)} className="mt-1 flex items-center gap-2">
                <span className="shrink-0 select-none flex items-center gap-1.5">
                  <span className="text-[#38bdf8] max-w-[160px] truncate">{shortenPath(cwd)}</span>
                  <span className="text-[#4ade80] font-semibold">$</span>
                </span>
                <input
                  ref={inputRef}
                  type="text"
                  value={input}
                  onChange={(e) => {
                    setInput(e.target.value);
                    if (suggestions.length > 0) setSuggestions([]);
                  }}
                  onKeyDown={(e) => void handleKeyDown(e)}
                  spellCheck={false}
                  autoComplete="off"
                  style={{ caretColor: '#4ade80' }}
                  placeholder="Run command inside this server directory..."
                  className="flex-1 min-w-0 bg-transparent border-0 p-0 font-mono text-[#e4e4e7] placeholder:text-[#71717a] outline-none focus:outline-none focus-visible:outline-none"
                />
              </form>
            )}

            {suggestions.length > 0 && (
              <div className="mt-2 px-2.5 py-1.5 rounded border border-white/12 bg-[#181a22] flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#d4d4d8]">
                {suggestions.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => {
                      const match = input.match(/^(.*?)([^\s'"]*)$/);
                      const prefix = match ? match[1] : '';
                      const token = match ? match[2] : '';
                      const slashIdx = Math.max(token.lastIndexOf('/'), token.lastIndexOf('\\'));
                      const dirPart = slashIdx >= 0 ? token.slice(0, slashIdx + 1) : '';
                      setInput(`${prefix}${dirPart}${item}`);
                      setSuggestions([]);
                      inputRef.current?.focus();
                    }}
                    className="hover:underline cursor-pointer"
                  >
                    {item}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
