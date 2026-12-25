import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Columns2,
  Loader2,
  Plus,
  RotateCcw,
  Rows2,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { AppSettings } from '../shared/types';
import { api } from '../lib/api';
import { apiUrl } from '../lib/apiBase';
import { useServerHub } from '../context/ServerHubContext';
import { useToast } from '../components/ui/Toast';
import { AnsiOutput } from '../components/terminal/AnsiOutput';

interface TermTab {
  id: string;
  title: string;
  output: string;
  history: string[];
  cwd: string;
  shell: string;
  running: boolean;
  exited: boolean;
  exitCode: number | null;
}

interface TermPalette {
  window: string;
  chrome: string;
  tabActive: string;
  tabInactive: string;
  border: string;
  text: string;
  muted: string;
  promptPath: string;
  promptSymbol: string;
  caret: string;
  button: string;
  buttonActive: string;
  paneDivider: string;
  activeRing: string;
  suggestionBg: string;
  exitedBanner: string;
  isLight: boolean;
}

function getTermPalette(
  theme: AppSettings['terminal']['terminalTheme'],
  appIsLight: boolean
): TermPalette {
  if (theme === 'solarized') {
    return {
      window: 'bg-[#002b36] text-[#93a1a1]',
      chrome: 'bg-[#073642] text-[#93a1a1]',
      tabActive: 'bg-[#002b36] text-[#eee8d5]',
      tabInactive: 'bg-transparent text-[#839496] hover:bg-[#002b36]/50 hover:text-[#eee8d5]',
      border: 'border-[#586e75]/35',
      text: 'text-[#eee8d5]',
      muted: 'text-[#657b83]',
      promptPath: 'text-[#2aa198]',
      promptSymbol: 'text-[#859900]',
      caret: '#2aa198',
      button: 'text-[#93a1a1] hover:text-[#eee8d5] hover:bg-white/8',
      buttonActive: 'text-[#2aa198] bg-[#2aa198]/15',
      paneDivider: 'border-[#586e75]/35',
      activeRing: 'ring-1 ring-inset ring-[#2aa198]/45',
      suggestionBg: 'bg-[#073642] border-[#586e75]/45 text-[#93a1a1]',
      exitedBanner: 'bg-[#073642]/90 border-[#586e75]/40 text-[#eee8d5]',
      isLight: false,
    };
  }
  if (theme === 'match-app') {
    return {
      window: 'bg-surface text-primary',
      chrome: 'bg-elevated text-secondary',
      tabActive: 'bg-surface text-primary',
      tabInactive: 'bg-transparent text-secondary hover:bg-surface/60 hover:text-primary',
      border: 'border-border-subtle',
      text: 'text-primary',
      muted: 'text-muted',
      promptPath: appIsLight ? 'text-sky-700' : 'text-sky-400',
      promptSymbol: appIsLight ? 'text-emerald-700' : 'text-emerald-400',
      caret: appIsLight ? '#0f172a' : '#e4e4e7',
      button: 'text-secondary hover:text-primary hover:bg-hover',
      buttonActive: 'text-[var(--accent-text)] bg-[var(--accent-fill)]/15',
      paneDivider: 'border-border-subtle',
      activeRing: 'ring-1 ring-inset ring-accent/40',
      suggestionBg: 'bg-elevated border-border-subtle text-secondary',
      exitedBanner: 'bg-elevated border-border-subtle text-primary',
      isLight: appIsLight,
    };
  }
  // Default: obsidian dark terminal (self-contained, consistent in both light & dark app themes)
  return {
    window: 'bg-[#0c0d12] text-[#e4e4e7]',
    chrome: 'bg-[#15171e] text-[#a1a1aa]',
    tabActive: 'bg-[#0c0d12] text-[#f4f4f5]',
    tabInactive: 'bg-transparent text-[#8b909d] hover:bg-white/5 hover:text-[#e4e4e7]',
    border: 'border-white/10',
    text: 'text-[#e4e4e7]',
    muted: 'text-[#71717a]',
    promptPath: 'text-[#38bdf8]',
    promptSymbol: 'text-[#4ade80]',
    caret: '#4ade80',
    button: 'text-[#a1a1aa] hover:text-[#f4f4f5] hover:bg-white/8',
    buttonActive: 'text-[#38bdf8] bg-[#38bdf8]/15',
    paneDivider: 'border-white/10',
    activeRing: 'ring-1 ring-inset ring-[#38bdf8]/35',
    suggestionBg: 'bg-[#181a22] border-white/12 text-[#d4d4d8]',
    exitedBanner: 'bg-[#181a22] border-white/12 text-[#e4e4e7]',
    isLight: false,
  };
}

function shortenPath(cwd: string): string {
  if (!cwd) return '~';
  return cwd.replace(/^\/root(?=\/|$)/, '~').replace(/^\/home\/[^/]+(?=\/|$)/, '~');
}

function trimScrollback(text: string, maxLines: number): string {
  if (!maxLines || maxLines <= 0) return text;
  const lines = text.split('\n');
  if (lines.length <= maxLines) return text;
  return lines.slice(lines.length - maxLines).join('\n');
}

function TerminalPane({
  tab,
  isFocused,
  showPaneHeader,
  onFocus,
  onSend,
  onInterrupt,
  onClear,
  onRestart,
  fontSize,
  cursorBlink,
  copyOnSelect,
  palette,
}: {
  tab: TermTab;
  isFocused: boolean;
  showPaneHeader: boolean;
  onFocus: () => void;
  onSend: (id: string, cmd: string) => void;
  onInterrupt: (id: string) => void;
  onClear: (id: string) => void;
  onRestart: (id: string) => void;
  fontSize: number;
  cursorBlink: boolean;
  copyOnSelect: boolean;
  palette: TermPalette;
}) {
  const { pushToast } = useToast();
  const [input, setInput] = useState('');
  const [histIdx, setHistIdx] = useState(-1);
  const [draft, setDraft] = useState('');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const tabCompletingRef = useRef(false);

  // Auto-scroll to bottom when new output, suggestions, or exit state arrives
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'auto' });
  }, [tab.output, tab.exited, suggestions.length]);

  useEffect(() => {
    if (isFocused) {
      inputRef.current?.focus({ preventScroll: true });
    }
  }, [isFocused, tab.id]);

  const handleContainerMouseUp = () => {
    if (copyOnSelect) {
      const sel = window.getSelection()?.toString();
      if (sel && sel.trim().length > 0) {
        navigator.clipboard?.writeText(sel).catch(() => {});
        pushToast('info', 'Selection copied');
        return;
      }
    }
    const sel = window.getSelection()?.toString();
    if (!sel || sel.length === 0) {
      onFocus();
      inputRef.current?.focus({ preventScroll: true });
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSuggestions([]);
    if (tab.exited) {
      onRestart(tab.id);
      setInput('');
      setHistIdx(-1);
      setDraft('');
      return;
    }
    const cmd = input;
    onSend(tab.id, cmd);
    setInput('');
    setHistIdx(-1);
    setDraft('');
  };

  const handleTabComplete = async () => {
    if (tabCompletingRef.current || tab.exited) return;
    tabCompletingRef.current = true;
    try {
      const res = await api.completeTerminalInput(tab.id, input);
      if (res.replacement !== null) {
        setInput(res.replacement);
      }
      if (res.candidates.length > 1) {
        setSuggestions(res.candidates);
      } else {
        setSuggestions([]);
      }
    } catch {
      // ignore completion errors
    } finally {
      tabCompletingRef.current = false;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (tab.history.length === 0) return;
      if (histIdx === -1) setDraft(input);
      const next = Math.min(tab.history.length - 1, histIdx + 1);
      setHistIdx(next);
      setInput(tab.history[tab.history.length - 1 - next] || '');
      setSuggestions([]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (histIdx <= 0) {
        setHistIdx(-1);
        setInput(draft);
      } else {
        const next = histIdx - 1;
        setHistIdx(next);
        setInput(tab.history[tab.history.length - 1 - next] || '');
      }
      setSuggestions([]);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      void handleTabComplete();
    } else if (e.key === 'Escape') {
      setSuggestions([]);
    } else if (e.ctrlKey && e.key.toLowerCase() === 'c') {
      const sel = window.getSelection()?.toString();
      if (sel && sel.length > 0) {
        // Let the browser copy selected text naturally
        return;
      }
      e.preventDefault();
      setSuggestions([]);
      setInput('');
      setHistIdx(-1);
      setDraft('');
      onInterrupt(tab.id);
    } else if (e.ctrlKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      setSuggestions([]);
      onClear(tab.id);
    } else if (e.ctrlKey && e.key.toLowerCase() === 'u') {
      e.preventDefault();
      setInput('');
      setSuggestions([]);
    }
  };

  return (
    <div
      onMouseDown={onFocus}
      className={`relative flex flex-col flex-1 min-w-0 min-h-0 overflow-hidden ${palette.window} ${
        showPaneHeader && isFocused ? palette.activeRing : ''
      }`}
    >
      {showPaneHeader && (
        <div
          className={`flex items-center justify-between gap-2 px-3 h-7 border-b shrink-0 text-[11px] font-mono ${palette.chrome} ${palette.border}`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className={`truncate font-medium ${palette.text}`}>{tab.title}</span>
            <span className={`truncate ${palette.muted}`}>{shortenPath(tab.cwd)}</span>
            {tab.running && (
              <Loader2 className="w-3 h-3 animate-spin motion-reduce:animate-none text-amber-400 shrink-0" />
            )}
          </div>
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => onInterrupt(tab.id)}
              title="Interrupt command (Ctrl+C)"
              className={`px-1.5 py-0.5 rounded text-[11px] cursor-pointer transition-colors ${palette.button}`}
            >
              Ctrl+C
            </button>
            <button
              type="button"
              onClick={() => onClear(tab.id)}
              title="Clear pane (Ctrl+L)"
              className={`px-1.5 py-0.5 rounded text-[11px] cursor-pointer transition-colors ${palette.button}`}
            >
              Clear
            </button>
          </div>
        </div>
      )}

      <div
        ref={scrollRef}
        onMouseUp={handleContainerMouseUp}
        style={{ fontSize: `${fontSize}px` }}
        className="flex-1 min-h-0 overflow-y-auto px-4 py-3 font-mono leading-[1.6] cursor-text select-text"
      >
        {tab.output && (
          <pre className="m-0 whitespace-pre-wrap break-words font-mono">
            <AnsiOutput text={tab.output} light={palette.isLight} />
          </pre>
        )}

        {tab.exited ? (
          <div
            className={`mt-2 inline-flex flex-wrap items-center gap-3 px-3 py-2 rounded-lg border text-[12px] ${palette.exitedBanner}`}
          >
            <span>Shell exited (code {tab.exitCode ?? 0}).</span>
            <button
              type="button"
              onClick={() => onRestart(tab.id)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${palette.buttonActive}`}
            >
              <RotateCcw className="w-3 h-3" />
              Restart Shell
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-1 flex items-center gap-2 min-w-0">
            <span className="shrink-0 select-none flex items-center gap-1.5">
              <span className={`max-w-[260px] truncate ${palette.promptPath}`}>
                {shortenPath(tab.cwd)}
              </span>
              {tab.running ? (
                <Loader2
                  className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none text-amber-400"
                  aria-label="Command running"
                />
              ) : (
                <span className={`font-semibold ${palette.promptSymbol}`}>$</span>
              )}
            </span>
            <input
              ref={inputRef}
              type="text"
              aria-label="Terminal command input"
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                if (suggestions.length > 0) setSuggestions([]);
              }}
              onKeyDown={handleKeyDown}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              style={{
                fontSize: `${fontSize}px`,
                caretColor: palette.caret,
              }}
              placeholder={
                tab.output.trim().length === 0
                  ? 'Type a command (ls -la, pwd, git status, clear)...'
                  : ''
              }
              className={`flex-1 min-w-0 bg-transparent border-0 p-0 font-mono outline-none focus:outline-none focus-visible:outline-none ring-0 focus:ring-0 ${
                palette.text
              } placeholder:opacity-45 ${cursorBlink ? '' : 'caret-current'}`}
            />
          </form>
        )}

        {suggestions.length > 0 && (
          <div
            className={`mt-2 px-3 py-2 rounded-lg border flex flex-wrap gap-x-4 gap-y-1 text-[12px] ${palette.suggestionBg}`}
          >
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
                className="hover:underline cursor-pointer text-left"
              >
                {item}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function TerminalPage() {
  const { settings, terminalTargetSessionId, clearTerminalTargetSession } = useServerHub();
  const [tabs, setTabs] = useState<TermTab[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [secondaryId, setSecondaryId] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [splitMode, setSplitMode] = useState<'none' | 'horizontal' | 'vertical'>('none');
  const [appIsLight, setAppIsLight] = useState<boolean>(() =>
    typeof document !== 'undefined'
      ? document.documentElement.dataset.theme === 'light'
      : false
  );
  const streamsRef = useRef<Map<string, EventSource>>(new Map());
  const scrollbackRef = useRef(settings.terminal.scrollbackLines || 5000);
  const initStartedRef = useRef(false);

  useEffect(() => {
    scrollbackRef.current = settings.terminal.scrollbackLines || 5000;
  }, [settings.terminal.scrollbackLines]);

  useEffect(() => {
    const syncTheme = () => {
      setAppIsLight(document.documentElement.dataset.theme === 'light');
    };
    syncTheme();
    const obs = new MutationObserver(syncTheme);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => obs.disconnect();
  }, []);

  const palette = useMemo(
    () => getTermPalette(settings.terminal.terminalTheme || 'obsidian', appIsLight),
    [settings.terminal.terminalTheme, appIsLight]
  );

  const attachStream = useCallback((id: string) => {
    if (streamsRef.current.has(id)) return;
    const es = new EventSource(apiUrl(`/api/terminal/sessions/${id}/stream`));
    let isFirstSnapshot = true;

    es.addEventListener('data', (ev) => {
      try {
        const chunk = JSON.parse((ev as MessageEvent).data) as string;
        setTabs((prev) =>
          prev.map((t) => {
            if (t.id !== id) return t;
            const nextOutput = isFirstSnapshot
              ? trimScrollback(chunk, scrollbackRef.current)
              : trimScrollback(t.output + chunk, scrollbackRef.current);
            return { ...t, output: nextOutput };
          })
        );
        isFirstSnapshot = false;
      } catch {
        // ignore malformed chunk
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
        setTabs((prev) =>
          prev.map((t) =>
            t.id === id
              ? {
                  ...t,
                  cwd: meta.cwd ?? t.cwd,
                  shell: meta.shell ?? t.shell,
                  running: meta.running ?? t.running,
                  exited: meta.exited ?? t.exited,
                  exitCode: meta.exitCode !== undefined ? meta.exitCode : t.exitCode,
                }
              : t
          )
        );
      } catch {
        // ignore
      }
    });

    es.addEventListener('clear', () => {
      isFirstSnapshot = false;
      setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, output: '' } : t)));
    });

    streamsRef.current.set(id, es);
  }, []);

  const createTab = useCallback(async (): Promise<string> => {
    const res = await api.createTerminalSession();
    const s = res.session;
    const newTab: TermTab = {
      id: s.id,
      title: s.title,
      output: '',
      history: s.commands || [],
      cwd: s.cwd || '~',
      shell: s.shell || 'bash',
      running: Boolean(s.running),
      exited: Boolean(s.exited),
      exitCode: s.exitCode ?? null,
    };
    setTabs((prev) => [...prev, newTab]);
    attachStream(newTab.id);
    return newTab.id;
  }, [attachStream]);

  useEffect(() => {
    if (initStartedRef.current) return;
    initStartedRef.current = true;

    api.listTerminalSessions().then(async (res) => {
      if (res.sessions.length > 0) {
        const loaded: TermTab[] = res.sessions.map((s) => ({
          id: s.id,
          title: s.title,
          output: '',
          history: s.commands || [],
          cwd: s.cwd || res.cwd || '~',
          shell: s.shell || 'bash',
          running: Boolean(s.running),
          exited: Boolean(s.exited),
          exitCode: s.exitCode ?? null,
        }));
        setTabs(loaded);
        setActiveId((prev) => prev || loaded[0].id);
        setFocusedId((prev) => prev || loaded[0].id);
        if (loaded.length > 1) setSecondaryId((prev) => prev || loaded[1].id);
        for (const s of loaded) attachStream(s.id);
      } else {
        const newId = await createTab();
        setActiveId(newId);
        setFocusedId(newId);
      }
    });

    const streams = streamsRef.current;
    return () => {
      for (const es of streams.values()) es.close();
      streams.clear();
    };
  }, [attachStream, createTab]);

  useEffect(() => {
    if (!terminalTargetSessionId) return;
    let cancelled = false;
    api
      .listTerminalSessions()
      .then((res) => {
        if (cancelled) return;
        const found = res.sessions.find((s) => s.id === terminalTargetSessionId);
        if (!found) {
          clearTerminalTargetSession();
          return;
        }
        setTabs((prev) => {
          if (prev.some((t) => t.id === found.id)) return prev;
          return [
            ...prev,
            {
              id: found.id,
              title: found.title,
              output: '',
              history: found.commands || [],
              cwd: found.cwd || res.cwd || '~',
              shell: found.shell || 'bash',
              running: Boolean(found.running),
              exited: Boolean(found.exited),
              exitCode: found.exitCode ?? null,
            },
          ];
        });
        attachStream(found.id);
        setActiveId(found.id);
        setFocusedId(found.id);
        clearTerminalTargetSession();
      })
      .catch(() => {
        if (!cancelled) clearTerminalTargetSession();
      });
    return () => {
      cancelled = true;
    };
  }, [attachStream, clearTerminalTargetSession, terminalTargetSessionId]);

  const handleNewTab = async () => {
    const newId = await createTab();
    if (splitMode !== 'none' && focusedId === secondaryId) {
      setSecondaryId(newId);
    } else {
      setActiveId(newId);
    }
    setFocusedId(newId);
  };

  const closeTab = async (id: string) => {
    streamsRef.current.get(id)?.close();
    streamsRef.current.delete(id);
    await api.closeTerminalSession(id);
    setTabs((prev) => {
      const next = prev.filter((t) => t.id !== id);
      if (next.length === 0) {
        setActiveId(null);
        setSecondaryId(null);
        setFocusedId(null);
        setSplitMode('none');
        void createTab().then((newId) => {
          setActiveId(newId);
          setFocusedId(newId);
        });
        return [];
      }
      if (activeId === id) {
        const replacement = next[0].id;
        setActiveId(replacement);
        if (focusedId === id) setFocusedId(replacement);
      }
      if (secondaryId === id) {
        const alt = next.find((t) => t.id !== (activeId === id ? next[0].id : activeId));
        if (alt) setSecondaryId(alt.id);
        else {
          setSecondaryId(null);
          setSplitMode('none');
        }
      }
      if (next.length < 2) setSplitMode('none');
      return next;
    });
  };

  const toggleSplit = async (mode: 'vertical' | 'horizontal') => {
    if (splitMode === mode) {
      setSplitMode('none');
      return;
    }
    let alt = tabs.find((t) => t.id !== (activeId || tabs[0]?.id));
    if (!alt) {
      const newId = await createTab();
      setSecondaryId(newId);
      setFocusedId(newId);
    } else {
      setSecondaryId(alt.id);
    }
    setSplitMode(mode);
  };

  const sendCommand = async (id: string, cmd: string) => {
    if (cmd.trim() === 'clear' || cmd.trim() === 'cls') {
      await clearPane(id);
      return;
    }
    if (cmd.trim()) {
      setTabs((prev) =>
        prev.map((t) =>
          t.id === id && t.history[t.history.length - 1] !== cmd
            ? { ...t, history: [...t.history, cmd] }
            : t
        )
      );
    }
    await api.execTerminalCommand(id, cmd);
  };

  const clearPane = async (id: string) => {
    await api.clearTerminal(id);
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, output: '' } : t)));
  };

  const restartPane = async (id: string) => {
    const res = await api.restartTerminalSession(id);
    const s = res.session;
    setTabs((prev) =>
      prev.map((t) =>
        t.id === id
          ? {
              ...t,
              cwd: s.cwd || t.cwd,
              shell: s.shell || t.shell,
              running: false,
              exited: false,
              exitCode: null,
            }
          : t
      )
    );
  };

  const primaryTab = tabs.find((t) => t.id === activeId) || tabs[0] || null;
  const secondaryTab =
    splitMode !== 'none' && tabs.length > 1
      ? tabs.find((t) => t.id === secondaryId && t.id !== primaryTab?.id) ||
        tabs.find((t) => t.id !== primaryTab?.id) ||
        null
      : null;

  const currentActionTab =
    tabs.find((t) => t.id === focusedId) || primaryTab || null;

  return (
    <div
      className={`flex flex-col flex-1 w-full h-full min-h-0 rounded-2xl border overflow-hidden shadow-[0_8px_28px_rgba(0,0,0,0.18)] ${palette.window} ${palette.border}`}
    >
      {/* Unified Terminal Tab & Toolbar Chrome */}
      <div
        className={`flex items-center justify-between gap-2 h-10 px-2 border-b shrink-0 select-none ${palette.chrome} ${palette.border}`}
      >
        <div
          className="flex items-center gap-1 min-w-0 flex-1 overflow-x-auto h-full pt-1.5"
          role="tablist"
          aria-label="Terminal tabs"
        >
          {tabs.map((t) => {
            const isPrimary = t.id === primaryTab?.id;
            const isSecondary = t.id === secondaryTab?.id;
            const isActive = isPrimary || isSecondary;
            return (
              <div
                key={t.id}
                className={`group inline-flex items-center h-full rounded-t-lg text-[12px] font-mono transition-colors shrink-0 border-x border-t ${
                  isActive
                    ? `${palette.tabActive} ${palette.border}`
                    : `${palette.tabInactive} border-transparent`
                }`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={t.id === (focusedId || primaryTab?.id)}
                  onClick={() => {
                    if (splitMode !== 'none' && t.id === secondaryTab?.id) {
                      setFocusedId(t.id);
                    } else {
                      setActiveId(t.id);
                      setFocusedId(t.id);
                    }
                  }}
                  className="h-full pl-3 pr-2 flex items-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  {t.running && (
                    <Loader2 className="w-3 h-3 animate-spin motion-reduce:animate-none text-amber-400 shrink-0" />
                  )}
                  <span>{t.title}</span>
                  {t.exited && (
                    <span className={`text-[10px] ${palette.muted}`}>exited</span>
                  )}
                </button>
                <button
                  type="button"
                  aria-label={`Close ${t.title}`}
                  onClick={() => void closeTab(t.id)}
                  className={`h-full pr-2 pl-0.5 flex items-center cursor-pointer opacity-60 hover:opacity-100 transition-opacity ${palette.muted}`}
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}

          <button
            type="button"
            onClick={() => void handleNewTab()}
            aria-label="New terminal tab"
            title="New Tab"
            className={`w-7 h-7 mb-1 ml-0.5 rounded-md inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors ${palette.button}`}
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {currentActionTab && (
            <>
              <span
                className={`hidden lg:inline text-[11px] font-mono mr-1.5 truncate max-w-[180px] ${palette.muted}`}
                title={currentActionTab.cwd}
              >
                {currentActionTab.shell} · {shortenPath(currentActionTab.cwd)}
              </span>

              <button
                type="button"
                onClick={() => void api.interruptTerminal(currentActionTab.id)}
                title="Send SIGINT (Ctrl+C)"
                className={`inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11.5px] font-medium whitespace-nowrap cursor-pointer transition-colors ${palette.button}`}
              >
                <Square className="w-3 h-3 text-amber-400" />
                <span className="hidden sm:inline">Ctrl+C</span>
              </button>

              <button
                type="button"
                onClick={() => void clearPane(currentActionTab.id)}
                title="Clear terminal (Ctrl+L)"
                className={`inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11.5px] font-medium whitespace-nowrap cursor-pointer transition-colors ${palette.button}`}
              >
                <Trash2 className="w-3 h-3" />
                <span className="hidden sm:inline">Clear</span>
              </button>

              <span className={`w-px h-4 mx-0.5 ${palette.border} border-l`} aria-hidden="true" />
            </>
          )}

          <button
            type="button"
            onClick={() => void toggleSplit('vertical')}
            title="Split Vertical"
            aria-label="Split Vertical"
            className={`inline-flex items-center justify-center h-7 w-7 rounded-md cursor-pointer transition-colors ${
              splitMode === 'vertical' ? palette.buttonActive : palette.button
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => void toggleSplit('horizontal')}
            title="Split Horizontal"
            aria-label="Split Horizontal"
            className={`inline-flex items-center justify-center h-7 w-7 rounded-md cursor-pointer transition-colors ${
              splitMode === 'horizontal' ? palette.buttonActive : palette.button
            }`}
          >
            <Rows2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Full-Window Terminal Canvas */}
      <div
        className={`flex-1 min-h-0 flex ${
          splitMode === 'horizontal' ? 'flex-col' : 'flex-row'
        }`}
      >
        {primaryTab && (
          <TerminalPane
            tab={primaryTab}
            isFocused={(focusedId || primaryTab.id) === primaryTab.id}
            showPaneHeader={Boolean(secondaryTab)}
            onFocus={() => setFocusedId(primaryTab.id)}
            onSend={sendCommand}
            onInterrupt={(id) => void api.interruptTerminal(id)}
            onClear={(id) => void clearPane(id)}
            onRestart={(id) => void restartPane(id)}
            fontSize={settings.terminal.fontSize || 13}
            cursorBlink={settings.terminal.cursorBlink}
            copyOnSelect={settings.terminal.copyOnSelect}
            palette={palette}
          />
        )}

        {secondaryTab && (
          <div
            className={`flex flex-1 min-w-0 min-h-0 ${
              splitMode === 'horizontal'
                ? `border-t ${palette.paneDivider}`
                : `border-l ${palette.paneDivider}`
            }`}
          >
            <TerminalPane
              tab={secondaryTab}
              isFocused={focusedId === secondaryTab.id}
              showPaneHeader
              onFocus={() => setFocusedId(secondaryTab.id)}
              onSend={sendCommand}
              onInterrupt={(id) => void api.interruptTerminal(id)}
              onClear={(id) => void clearPane(id)}
              onRestart={(id) => void restartPane(id)}
              fontSize={settings.terminal.fontSize || 13}
              cursorBlink={settings.terminal.cursorBlink}
              copyOnSelect={settings.terminal.copyOnSelect}
              palette={palette}
            />
          </div>
        )}
      </div>
    </div>
  );
}
