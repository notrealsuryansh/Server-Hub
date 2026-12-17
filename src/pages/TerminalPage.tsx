import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Columns2, Plus, Rows2, Square, Trash2, X } from 'lucide-react';
import type { AppSettings } from '../shared/types';
import { api } from '../lib/api';
import { apiUrl } from '../lib/apiBase';
import { useServerHub } from '../context/ServerHubContext';
import { Button } from '../components/ui/Primitives';
import { useToast } from '../components/ui/Toast';

interface TermTab {
  id: string;
  title: string;
  output: string;
  history: string[];
}

const TERMINAL_THEME_CLASS: Record<AppSettings['terminal']['terminalTheme'], string> = {
  'match-app': 'bg-app text-primary',
  obsidian: 'bg-[#050507] text-[#E4E4E7]',
  solarized: 'bg-[#002B36] text-[#93A1A1]',
};

function trimScrollback(text: string, maxLines: number): string {
  if (!maxLines || maxLines <= 0) return text;
  const lines = text.split('\n');
  if (lines.length <= maxLines) return text;
  return lines.slice(lines.length - maxLines).join('\n');
}

function TerminalPane({
  tab,
  onSend,
  onInterrupt,
  onClear,
  fontSize,
  cursorStyle,
  cursorBlink,
  copyOnSelect,
  terminalTheme,
}: {
  tab: TermTab;
  onSend: (id: string, cmd: string) => void;
  onInterrupt: (id: string) => void;
  onClear: (id: string) => void;
  fontSize: number;
  cursorStyle: AppSettings['terminal']['cursorStyle'];
  cursorBlink: boolean;
  copyOnSelect: boolean;
  terminalTheme: AppSettings['terminal']['terminalTheme'];
}) {
  const { pushToast } = useToast();
  const [input, setInput] = useState('');
  const [histIdx, setHistIdx] = useState(-1);
  const outputRef = useRef<HTMLPreElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (outputRef.current) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, [tab.output]);

  useEffect(() => {
    inputRef.current?.focus();
  }, [tab.id]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = input;
    onSend(tab.id, cmd);
    setInput('');
    setHistIdx(-1);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (tab.history.length === 0) return;
      const next = Math.min(tab.history.length - 1, histIdx + 1);
      setHistIdx(next);
      setInput(tab.history[tab.history.length - 1 - next] || '');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (histIdx <= 0) {
        setHistIdx(-1);
        setInput('');
      } else {
        const next = histIdx - 1;
        setHistIdx(next);
        setInput(tab.history[tab.history.length - 1 - next] || '');
      }
    } else if (e.ctrlKey && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      onInterrupt(tab.id);
    }
  };

  const handleMouseUp = () => {
    if (!copyOnSelect) return;
    const sel = window.getSelection()?.toString();
    if (sel && sel.trim().length > 0) {
      navigator.clipboard?.writeText(sel);
      pushToast('info', 'Selection copied');
    }
  };

  const cursorClass =
    cursorStyle === 'block'
      ? 'w-2 h-3.5 bg-accent/80'
      : cursorStyle === 'underline'
      ? 'w-2.5 h-0.5 bg-accent self-end mb-0.5'
      : 'w-0.5 h-3.5 bg-accent';

  return (
    <div
      className={`flex flex-col flex-1 min-h-0 rounded-xl border border-border-subtle overflow-hidden ${
        TERMINAL_THEME_CLASS[terminalTheme] || TERMINAL_THEME_CLASS.obsidian
      }`}
    >
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-border-subtle bg-surface/80 text-[12px]">
        <span className="font-mono text-secondary">{tab.title}</span>
        <div className="flex items-center gap-1">
          <Button
            size="xs"
            variant="ghost"
            onClick={() => onInterrupt(tab.id)}
            title="Send SIGINT (Ctrl+C)"
            icon={<Square className="w-3 h-3 text-warning" />}
          >
            Ctrl+C
          </Button>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => onClear(tab.id)}
            title="Clear output"
            icon={<Trash2 className="w-3 h-3" />}
          >
            Clear
          </Button>
        </div>
      </div>

      <pre
        ref={outputRef}
        onMouseUp={handleMouseUp}
        style={{ fontSize: `${fontSize}px` }}
        className="flex-1 p-3.5 overflow-y-auto font-mono leading-relaxed whitespace-pre-wrap break-words m-0"
      >
        {tab.output}
      </pre>

      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 px-3.5 py-2.5 border-t border-border-subtle bg-surface/40"
      >
        <span className="font-mono text-[13px] text-accent select-none">$</span>
        <span
          aria-hidden="true"
          className={`inline-block shrink-0 ${cursorClass} ${cursorBlink ? 'opacity-90' : 'opacity-65'}`}
        />
        <input
          ref={inputRef}
          type="text"
          aria-label="Terminal command input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          style={{ fontSize: `${fontSize}px` }}
          placeholder="Enter shell command (e.g. ls -la, pwd, node -v)..."
          className="flex-1 bg-transparent font-mono text-primary placeholder:text-muted rounded focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2"
        />
      </form>
    </div>
  );
}

export function TerminalPage() {
  const { settings } = useServerHub();
  const [tabs, setTabs] = useState<TermTab[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [splitMode, setSplitMode] = useState<'none' | 'horizontal' | 'vertical'>('none');
  const streamsRef = useRef<Map<string, EventSource>>(new Map());
  const scrollbackRef = useRef(settings.terminal.scrollbackLines || 5000);

  useEffect(() => {
    scrollbackRef.current = settings.terminal.scrollbackLines || 5000;
  }, [settings.terminal.scrollbackLines]);

  const attachStream = useCallback((id: string) => {
    if (streamsRef.current.has(id)) return;
    const es = new EventSource(apiUrl(`/api/terminal/sessions/${id}/stream`));
    es.addEventListener('data', (ev) => {
      try {
        const chunk = JSON.parse((ev as MessageEvent).data) as string;
        setTabs((prev) =>
          prev.map((t) =>
            t.id === id
              ? { ...t, output: trimScrollback(t.output + chunk, scrollbackRef.current) }
              : t
          )
        );
      } catch {
        // ignore
      }
    });
    streamsRef.current.set(id, es);
  }, []);

  const createTab = useCallback(async () => {
    const res = await api.createTerminalSession();
    const newTab: TermTab = {
      id: res.session.id,
      title: res.session.title,
      output: '',
      history: [],
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveId(newTab.id);
    attachStream(newTab.id);
  }, [attachStream]);

  useEffect(() => {
    api.listTerminalSessions().then(async (res) => {
      if (res.sessions.length > 0) {
        const loaded: TermTab[] = res.sessions.map((s) => ({
          id: s.id,
          title: s.title,
          output: '',
          history: [],
        }));
        setTabs(loaded);
        setActiveId(loaded[0].id);
        for (const s of loaded) attachStream(s.id);
      } else {
        await createTab();
      }
    });

    const streams = streamsRef.current;
    return () => {
      for (const es of streams.values()) es.close();
      streams.clear();
    };
  }, [attachStream, createTab]);

  const closeTab = async (id: string) => {
    streamsRef.current.get(id)?.close();
    streamsRef.current.delete(id);
    await api.closeTerminalSession(id);
    setTabs((prev) => {
      const next = prev.filter((t) => t.id !== id);
      if (activeId === id) setActiveId(next[0]?.id || null);
      return next;
    });
  };

  const sendCommand = async (id: string, cmd: string) => {
    if (cmd.trim()) {
      setTabs((prev) =>
        prev.map((t) => (t.id === id ? { ...t, history: [...t.history, cmd] } : t))
      );
    }
    await api.execTerminalCommand(id, cmd);
  };

  const clearPane = async (id: string) => {
    await api.clearTerminal(id);
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, output: '' } : t)));
  };

  const activeTab = tabs.find((t) => t.id === activeId) || tabs[0];
  const secondaryTab = tabs.length > 1 ? tabs.find((t) => t.id !== activeTab?.id) : undefined;

  return (
    <div className="space-y-4 flex flex-col h-[calc(100vh-12rem)] min-h-[380px]">
      <div className="flex flex-wrap items-start justify-between gap-4 shrink-0">
        <div>
          <h1 className="page-title">Terminal</h1>
          <p className="text-[14px] text-secondary mt-1">
            Interactive workspace shell with multi-tab sessions and split panes.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant={splitMode === 'vertical' ? 'primary' : 'outline'}
            icon={<Columns2 className="w-3.5 h-3.5" />}
            onClick={async () => {
              if (splitMode === 'vertical') setSplitMode('none');
              else {
                if (tabs.length < 2) await createTab();
                setSplitMode('vertical');
              }
            }}
          >
            Split Vertical
          </Button>
          <Button
            size="sm"
            variant={splitMode === 'horizontal' ? 'primary' : 'outline'}
            icon={<Rows2 className="w-3.5 h-3.5" />}
            onClick={async () => {
              if (splitMode === 'horizontal') setSplitMode('none');
              else {
                if (tabs.length < 2) await createTab();
                setSplitMode('horizontal');
              }
            }}
          >
            Split Horizontal
          </Button>
          <Button size="sm" variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={createTab}>
            New Tab
          </Button>
        </div>
      </div>

      {/* Tab Strip */}
      <div className="flex items-center gap-1.5 overflow-x-auto shrink-0" role="tablist" aria-label="Terminal tabs">
        {tabs.map((t) => {
          const active = t.id === activeTab?.id;
          return (
            <div
              key={t.id}
              className={`inline-flex items-center h-8 rounded-lg border text-[12px] font-mono transition-colors ${
                active
                  ? 'bg-elevated border-border-strong text-primary'
                  : 'bg-surface border-border-subtle text-secondary hover:text-primary'
              }`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveId(t.id)}
                className="apple-btn h-full px-3 cursor-pointer rounded-l-lg focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2"
              >
                {t.title}
              </button>
              {tabs.length > 1 && (
                <button
                  type="button"
                  aria-label={`Close ${t.title}`}
                  onClick={() => closeTab(t.id)}
                  className="apple-btn apple-btn-ghost pr-2.5 pl-1 h-full text-muted hover:text-primary cursor-pointer rounded-r-lg focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Panes */}
      <div
        className={`flex-1 min-h-0 flex gap-3 ${
          splitMode === 'horizontal' ? 'flex-col' : 'flex-row'
        }`}
      >
        {activeTab && (
          <TerminalPane
            tab={activeTab}
            onSend={sendCommand}
            onInterrupt={(id) => api.interruptTerminal(id)}
            onClear={clearPane}
            fontSize={settings.terminal.fontSize || 13}
            cursorStyle={settings.terminal.cursorStyle || 'block'}
            cursorBlink={settings.terminal.cursorBlink}
            copyOnSelect={settings.terminal.copyOnSelect}
            terminalTheme={settings.terminal.terminalTheme || 'obsidian'}
          />
        )}
        {splitMode !== 'none' && secondaryTab && (
          <TerminalPane
            tab={secondaryTab}
            onSend={sendCommand}
            onInterrupt={(id) => api.interruptTerminal(id)}
            onClear={clearPane}
            fontSize={settings.terminal.fontSize || 13}
            cursorStyle={settings.terminal.cursorStyle || 'block'}
            cursorBlink={settings.terminal.cursorBlink}
            copyOnSelect={settings.terminal.copyOnSelect}
            terminalTheme={settings.terminal.terminalTheme || 'obsidian'}
          />
        )}
      </div>
    </div>
  );
}
