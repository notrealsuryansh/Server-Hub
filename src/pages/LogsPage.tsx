import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Braces,
  CheckCircle2,
  Copy,
  Download,
  Pause,
  Play,
  Regex,
  ScrollText,
  Stethoscope,
  Trash2,
  WrapText,
} from 'lucide-react';
import type { LogEntry, LogLevel } from '../shared/types';
import { api } from '../lib/api';
import { downloadTextFile, formatTimestamp } from '../lib/format';
import { useServerHub } from '../context/ServerHubContext';
import { Dialog } from '../components/ui/DialogAndMenu';
import { Button, EmptyState, SearchField, Select, Switch } from '../components/ui/Primitives';
import { RuntimeIcon } from '../components/ui/RuntimeIcon';
import { useToast } from '../components/ui/Toast';

const LEVELS: LogLevel[] = ['INFO', 'WARN', 'ERROR', 'DEBUG'];
const ROW_HEIGHT = 28;

interface AnsiSegment {
  text: string;
  className: string;
}

const ANSI_COLOR_CLASSES: Record<string, string> = {
  '30': 'text-zinc-500',
  '31': 'text-red-400',
  '32': 'text-emerald-400',
  '33': 'text-amber-400',
  '34': 'text-sky-400',
  '35': 'text-purple-400',
  '36': 'text-teal-400',
  '37': 'text-zinc-200',
  '90': 'text-zinc-400',
  '91': 'text-red-300',
  '92': 'text-emerald-300',
  '93': 'text-amber-300',
  '94': 'text-sky-300',
  '95': 'text-purple-300',
  '96': 'text-teal-300',
  '97': 'text-white',
};

function parseAnsiSegments(raw: string, enableColors: boolean): AnsiSegment[] {
  const ansiRegex = /\u001b\[([0-9;]*)m/g;
  const segments: AnsiSegment[] = [];
  let lastIndex = 0;
  let currentColor = '';
  let bold = false;
  let match: RegExpExecArray | null;

  while ((match = ansiRegex.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      const text = raw.slice(lastIndex, match.index);
      if (text) {
        segments.push({
          text,
          className: enableColors ? [currentColor, bold ? 'font-semibold' : ''].filter(Boolean).join(' ') : '',
        });
      }
    }
    const codes = (match[1] || '0').split(';');
    for (const code of codes) {
      if (code === '0' || code === '') {
        currentColor = '';
        bold = false;
      } else if (code === '1') {
        bold = true;
      } else if (code === '39') {
        currentColor = '';
      } else if (ANSI_COLOR_CLASSES[code]) {
        currentColor = ANSI_COLOR_CLASSES[code];
      }
    }
    lastIndex = ansiRegex.lastIndex;
  }

  if (lastIndex < raw.length) {
    const rest = raw.slice(lastIndex).replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');
    if (rest) {
      segments.push({
        text: rest,
        className: enableColors ? [currentColor, bold ? 'font-semibold' : ''].filter(Boolean).join(' ') : '',
      });
    }
  }

  if (segments.length === 0) {
    return [{ text: raw.replace(/\u001b\[[0-9;]*[A-Za-z]/g, ''), className: '' }];
  }
  return segments;
}

function extractJsonPayload(message: string): unknown | null {
  const clean = message.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '').trim();
  const objIdx = clean.indexOf('{');
  const arrIdx = clean.indexOf('[');
  const start =
    objIdx >= 0 && arrIdx >= 0 ? Math.min(objIdx, arrIdx) : Math.max(objIdx, arrIdx);
  if (start < 0) return null;
  const candidate = clean.slice(start);
  try {
    return JSON.parse(candidate);
  } catch {
    return null;
  }
}

function renderHighlightedText(text: string, query: string, regexMode: boolean): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  try {
    const pattern = regexMode ? new RegExp(`(${q})`, 'gi') : new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
    const parts = text.split(pattern);
    if (parts.length <= 1) return text;
    return parts.map((part, idx) =>
      idx % 2 === 1 ? (
        <mark key={idx} className="bg-accent/30 text-primary rounded px-0.5">
          {part}
        </mark>
      ) : (
        <React.Fragment key={idx}>{part}</React.Fragment>
      )
    );
  } catch {
    return text;
  }
}

function buildLevelsState(defaultLevel: LogLevel | 'ALL'): Record<LogLevel, boolean> {
  if (defaultLevel === 'ALL') {
    return { INFO: true, WARN: true, ERROR: true, DEBUG: true };
  }
  return {
    INFO: defaultLevel === 'INFO',
    WARN: defaultLevel === 'WARN',
    ERROR: defaultLevel === 'ERROR',
    DEBUG: defaultLevel === 'DEBUG',
  };
}

export function LogsPage() {
  const { logs, servers, groups, settings, clearLogs } = useServerHub();
  const { pushToast } = useToast();

  const [groupFilter, setGroupFilter] = useState('all');
  const [serverFilter, setServerFilter] = useState('all');
  const [httpFilter, setHttpFilter] = useState<'all' | '2xx' | '4xx' | '5xx'>('all');
  const [enabledLevels, setEnabledLevels] = useState<Record<LogLevel, boolean>>(() =>
    buildLevelsState(settings.logs.defaultLevel || 'ALL')
  );
  const [search, setSearch] = useState('');
  const [regexMode, setRegexMode] = useState(false);
  const [paused, setPaused] = useState(false);
  const [autoScroll, setAutoScroll] = useState(settings.logs.autoScroll);
  const [lineWrap, setLineWrap] = useState(settings.logs.lineWrap);
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const [bookmarks, setBookmarks] = useState<Set<string>>(() => new Set());
  const [snapshotLogs, setSnapshotLogs] = useState(logs);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(480);

  const [jsonInspectEntry, setJsonInspectEntry] = useState<{ entry: LogEntry; parsed: unknown } | null>(null);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiMode, setAiMode] = useState<'errors' | 'stacktrace' | 'summary'>('errors');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiModels, setAiModels] = useState<string[]>([]);
  const [aiSelectedModel, setAiSelectedModel] = useState(settings.integrations.ollamaModel || '');
  const [aiResult, setAiResult] = useState<Awaited<ReturnType<typeof api.analyzeLogsWithAi>> | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setAutoScroll(settings.logs.autoScroll);
    setLineWrap(settings.logs.lineWrap);
  }, [settings.logs.autoScroll, settings.logs.lineWrap]);

  useEffect(() => {
    if (!paused) {
      setSnapshotLogs(logs);
    }
  }, [logs, paused]);

  const activeGroupServerIds = useMemo(() => {
    if (groupFilter === 'all') return null;
    const grp = groups.find((g) => g.id === groupFilter);
    return grp ? new Set(grp.serverIds) : null;
  }, [groupFilter, groups]);

  const availableServers = useMemo(() => {
    if (!activeGroupServerIds) return servers;
    return servers.filter((s) => activeGroupServerIds.has(s.id));
  }, [activeGroupServerIds, servers]);

  const { filtered, regexError } = useMemo(() => {
    let re: RegExp | null = null;
    let error = '';
    if (search.trim() && regexMode) {
      try {
        re = new RegExp(search.trim(), 'i');
      } catch (err) {
        error = err instanceof Error ? err.message : 'Invalid regex';
      }
    }
    const q = search.trim().toLowerCase();

    const list = snapshotLogs.filter((entry) => {
      if (activeGroupServerIds && !activeGroupServerIds.has(entry.serverId)) return false;
      if (serverFilter !== 'all' && entry.serverId !== serverFilter) return false;
      if (!enabledLevels[entry.level]) return false;
      if (bookmarkedOnly && !bookmarks.has(entry.id)) return false;

      const cleanMsg = entry.message.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');
      if (httpFilter === '2xx' && !/\b2\d\d\b/.test(cleanMsg)) return false;
      if (httpFilter === '4xx' && !/\b4\d\d\b/.test(cleanMsg)) return false;
      if (httpFilter === '5xx' && !/\b5\d\d\b/.test(cleanMsg)) return false;

      if (!q) return true;
      if (re) return re.test(cleanMsg) || re.test(entry.serverName);
      return (
        cleanMsg.toLowerCase().includes(q) ||
        entry.serverName.toLowerCase().includes(q)
      );
    });

    return { filtered: list, regexError: error };
  }, [
    activeGroupServerIds,
    bookmarkedOnly,
    bookmarks,
    enabledLevels,
    httpFilter,
    regexMode,
    search,
    serverFilter,
    snapshotLogs,
  ]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setViewportHeight(el.clientHeight || 480);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [lineWrap]);

  useEffect(() => {
    if (autoScroll && !paused && containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [autoScroll, filtered.length, paused, lineWrap]);

  const totalHeight = filtered.length * ROW_HEIGHT;
  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - 6);
  const visibleCount = Math.ceil(viewportHeight / ROW_HEIGHT) + 14;
  const visibleRows = lineWrap
    ? filtered.slice(-600)
    : filtered.slice(startIndex, startIndex + visibleCount);

  const toggleBookmark = (id: string) => {
    setBookmarks((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleExport = (format: 'txt' | 'json' | 'csv') => {
    if (format === 'json') {
      downloadTextFile(
        `serverhub-logs-${Date.now()}.json`,
        JSON.stringify(filtered, null, 2),
        'application/json'
      );
      return;
    }
    if (format === 'csv') {
      const escapeCsv = (val: string | number) => `"${String(val).replace(/"/g, '""')}"`;
      const header = 'seq,timestamp,serverId,serverName,level,message';
      const rows = filtered.map((l) =>
        [
          escapeCsv(l.seq),
          escapeCsv(l.timestamp),
          escapeCsv(l.serverId),
          escapeCsv(l.serverName),
          escapeCsv(l.level),
          escapeCsv(l.message.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')),
        ].join(',')
      );
      downloadTextFile(`serverhub-logs-${Date.now()}.csv`, [header, ...rows].join('\n'), 'text/csv;charset=utf-8');
      return;
    }
    const lines = filtered
      .map(
        (l) =>
          `[${l.timestamp}] [${l.serverName}] [${l.level}] ${l.message.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')}`
      )
      .join('\n');
    downloadTextFile(`serverhub-logs-${Date.now()}.txt`, lines);
  };

  const runLogAnalysis = async (modeOverride?: 'errors' | 'stacktrace' | 'summary') => {
    const mode = modeOverride || aiMode;
    setAiLoading(true);
    try {
      const [statusRes, analysisRes] = await Promise.all([
        api.getOllamaStatus(),
        api.analyzeLogsWithAi({
          serverId: serverFilter,
          mode,
          model: aiSelectedModel || settings.integrations.ollamaModel,
        }),
      ]);
      setAiModels(statusRes.models);
      if (!aiSelectedModel && statusRes.models[0]) {
        setAiSelectedModel(statusRes.models[0]);
      }
      setAiResult(analysisRes);
    } catch (err) {
      pushToast('error', 'Log analysis failed', err instanceof Error ? err.message : undefined);
    } finally {
      setAiLoading(false);
    }
  };

  const openAiAnalyzer = () => {
    setAiModalOpen(true);
    void runLogAnalysis(aiMode);
  };

  const renderRow = (entry: LogEntry, style?: React.CSSProperties) => {
    const lvlBadge =
      entry.level === 'ERROR'
        ? 'text-error bg-error/10'
        : entry.level === 'WARN'
        ? 'text-warning bg-warning/10'
        : entry.level === 'DEBUG'
        ? 'text-muted bg-elevated'
        : 'text-accent bg-accent/10';
    const isBookmarked = bookmarks.has(entry.id);
    const jsonPayload = extractJsonPayload(entry.message);
    const segments = parseAnsiSegments(entry.message, settings.logs.ansiColors);

    return (
      <div
        key={entry.id}
        style={style}
        className={`flex ${lineWrap ? 'items-start py-1.5' : 'items-center'} gap-2.5 px-3.5 hover:bg-hover/50 border-b border-border-subtle/40`}
      >
        <button
          type="button"
          onClick={() => toggleBookmark(entry.id)}
          aria-label={isBookmarked ? `Remove bookmark on line ${entry.seq}` : `Bookmark line ${entry.seq}`}
          className={`apple-btn apple-btn-ghost shrink-0 p-1 rounded-md cursor-pointer ${
            isBookmarked ? 'text-amber-400' : 'text-muted/50 hover:text-secondary'
          }`}
        >
          <Bookmark className={`w-3.5 h-3.5 ${isBookmarked ? 'fill-amber-400' : ''}`} />
        </button>

        <span className="text-[11px] text-muted tabular-nums w-9 shrink-0 text-right">
          {entry.seq}
        </span>
        <span className="text-[12px] text-secondary tabular-nums shrink-0">
          {formatTimestamp(entry.timestamp, settings.logs.timestampFormat)}
        </span>
        <span className="inline-flex items-center gap-1.5 w-28 shrink-0 truncate">
          <RuntimeIcon runtime={entry.runtime} size="sm" />
          <span className="text-[12px] text-primary font-sans truncate">
            {entry.serverName}
          </span>
        </span>
        <span
          className={`text-[11px] font-medium px-1.5 py-0.5 rounded w-14 text-center shrink-0 ${lvlBadge}`}
        >
          {entry.level}
        </span>

        {entry.commitHash && (
          <span
            title={entry.branch ? `Branch ${entry.branch}` : 'Active commit'}
            className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-elevated text-accent shrink-0"
          >
            {entry.commitHash}
          </span>
        )}

        <span
          style={{ fontSize: `${settings.logs.fontSize || 13}px` }}
          className={`flex-1 min-w-0 text-primary ${
            lineWrap ? 'whitespace-pre-wrap break-all' : 'truncate'
          }`}
        >
          {segments.map((seg, i) => (
            <span key={i} className={seg.className}>
              {renderHighlightedText(seg.text, search, regexMode)}
            </span>
          ))}
        </span>

        {jsonPayload !== null && (
          <button
            type="button"
            onClick={() => setJsonInspectEntry({ entry, parsed: jsonPayload })}
            title="Inspect formatted JSON payload"
            aria-label={`Format JSON on line ${entry.seq}`}
            className="apple-btn apple-btn-outline shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] text-accent cursor-pointer"
          >
            <Braces className="w-3 h-3" />
            <span>JSON</span>
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5 flex flex-col h-[calc(100vh-12rem)] min-h-[380px]">
      <div className="flex flex-wrap items-start justify-between gap-4 shrink-0">
        <div>
          <h1 className="page-title">Logs</h1>
          <p className="text-[14px] text-secondary mt-1">
            Real-time log stream with ANSI colors, bookmarks, JSON inspection, and AI crash diagnostics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="primary"
            icon={<Stethoscope className="w-3.5 h-3.5" />}
            onClick={openAiAnalyzer}
          >
            Analyze Logs
          </Button>
          <Button
            size="sm"
            variant={paused ? 'primary' : 'secondary'}
            icon={paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            onClick={() => setPaused((p) => !p)}
          >
            {paused ? 'Resume' : 'Pause'}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            icon={<Trash2 className="w-3.5 h-3.5" />}
            onClick={() => clearLogs(serverFilter)}
          >
            Clear
          </Button>
          <Button
            size="sm"
            variant="outline"
            icon={<Download className="w-3.5 h-3.5" />}
            disabled={filtered.length === 0}
            onClick={() => handleExport(settings.logs.defaultExportFormat || 'txt')}
          >
            Export {(settings.logs.defaultExportFormat || 'txt').toUpperCase()}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={filtered.length === 0}
            onClick={() => handleExport('json')}
          >
            JSON
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={filtered.length === 0}
            onClick={() => handleExport('csv')}
          >
            CSV
          </Button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          {groups.length > 0 && (
            <Select
              ariaLabel="Filter by group"
              value={groupFilter}
              onChange={(v) => {
                setGroupFilter(v);
                setServerFilter('all');
              }}
              className="w-40"
              options={[
                { value: 'all', label: `All Groups (${groups.length})` },
                ...groups.map((g) => ({ value: g.id, label: g.name })),
              ]}
            />
          )}

          <Select
            ariaLabel="Filter by server"
            value={serverFilter}
            onChange={setServerFilter}
            className="w-44"
            options={[
              { value: 'all', label: `All Servers (${availableServers.length})` },
              ...availableServers.map((s) => ({ value: s.id, label: s.name })),
            ]}
          />

          <Select
            ariaLabel="Filter by HTTP status"
            value={httpFilter}
            onChange={(v) => setHttpFilter(v as typeof httpFilter)}
            className="w-28"
            options={[
              { value: 'all', label: 'All Status' },
              { value: '2xx', label: 'HTTP 2xx' },
              { value: '4xx', label: 'HTTP 4xx' },
              { value: '5xx', label: 'HTTP 5xx' },
            ]}
          />

          <div className="apple-segment-group">
            {LEVELS.map((lvl) => {
              const active = enabledLevels[lvl];
              const accentText =
                lvl === 'ERROR'
                  ? 'text-error'
                  : lvl === 'WARN'
                  ? 'text-warning'
                  : lvl === 'DEBUG'
                  ? 'text-secondary'
                  : 'text-accent';
              return (
                <button
                  key={lvl}
                  type="button"
                  data-active={active}
                  onClick={() =>
                    setEnabledLevels((prev) => ({ ...prev, [lvl]: !prev[lvl] }))
                  }
                  className={`apple-segment-item px-2 py-1 text-[12px] font-mono font-medium cursor-pointer ${
                    active ? accentText : 'text-muted opacity-65 hover:opacity-100'
                  }`}
                >
                  {lvl}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SearchField
            value={search}
            onChange={setSearch}
            placeholder={regexMode ? 'Regex pattern...' : 'Search logs...'}
            mono
            className="w-56"
          />
          <Button
            size="sm"
            variant={regexMode ? 'primary' : 'outline'}
            onClick={() => setRegexMode((r) => !r)}
            title="Toggle regular expression search"
            icon={<Regex className="w-3.5 h-3.5" />}
          >
            Regex
          </Button>
          <Button
            size="sm"
            variant={bookmarkedOnly ? 'primary' : 'outline'}
            onClick={() => setBookmarkedOnly((b) => !b)}
            title="Show bookmarked log lines only"
            icon={<Bookmark className="w-3.5 h-3.5" />}
          >
            {bookmarks.size > 0 ? `Saved (${bookmarks.size})` : 'Saved'}
          </Button>
          <Button
            size="sm"
            variant={lineWrap ? 'primary' : 'outline'}
            onClick={() => setLineWrap((w) => !w)}
            title="Toggle line wrap"
            icon={<WrapText className="w-3.5 h-3.5" />}
          >
            Wrap
          </Button>
        </div>
      </div>

      {regexError && (
        <div className="text-[12px] text-error font-mono shrink-0">Regex error: {regexError}</div>
      )}

      {/* Virtualized / Wrapped Log Canvas */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<ScrollText className="w-5 h-5" />}
          title="No log entries to display"
          description={
            servers.length === 0
              ? 'Configure and start a server to capture live stdout and stderr streams here.'
              : 'No logs match the active server, group, severity, or search filters.'
          }
        />
      ) : (
        <div className="flex-1 min-h-0 rounded-xl border border-border-subtle bg-surface flex flex-col overflow-hidden">
          <div
            ref={containerRef}
            onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
            className="flex-1 overflow-y-auto font-mono text-[13px]"
          >
            {lineWrap ? (
              <div>{visibleRows.map((entry) => renderRow(entry))}</div>
            ) : (
              <div style={{ height: totalHeight, position: 'relative' }}>
                {visibleRows.map((entry, idx) => {
                  const absIndex = startIndex + idx;
                  return renderRow(entry, {
                    position: 'absolute',
                    top: absIndex * ROW_HEIGHT,
                    left: 0,
                    right: 0,
                    height: ROW_HEIGHT,
                  });
                })}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between px-4 py-2 border-t border-border-subtle bg-elevated/40 text-[12px] text-secondary shrink-0">
            <div className="flex items-center gap-3 font-mono tabular-nums">
              <span>{paused ? 'Paused' : 'Streaming'}</span>
              <span>-</span>
              <span>{filtered.length} lines</span>
              {bookmarks.size > 0 && (
                <>
                  <span>-</span>
                  <span>{bookmarks.size} bookmarked</span>
                </>
              )}
            </div>
            <div className="flex items-center gap-2.5">
              <span>Auto-scroll</span>
              <Switch checked={autoScroll} onChange={setAutoScroll} ariaLabel="Auto-scroll logs" />
            </div>
          </div>
        </div>
      )}

      {/* JSON Log Inspector Dialog */}
      <Dialog
        open={Boolean(jsonInspectEntry)}
        onClose={() => setJsonInspectEntry(null)}
        title="Formatted JSON Log Entry"
        description={
          jsonInspectEntry
            ? `${jsonInspectEntry.entry.serverName} (${jsonInspectEntry.entry.level})`
            : undefined
        }
        maxWidth="max-w-2xl"
        footer={
          <>
            <Button
              variant="outline"
              icon={<Copy className="w-3.5 h-3.5" />}
              onClick={() => {
                if (!jsonInspectEntry) return;
                navigator.clipboard?.writeText(JSON.stringify(jsonInspectEntry.parsed, null, 2));
                pushToast('info', 'Formatted JSON copied');
              }}
            >
              Copy JSON
            </Button>
            <Button variant="primary" onClick={() => setJsonInspectEntry(null)}>
              Close
            </Button>
          </>
        }
      >
        {jsonInspectEntry && (
          <pre className="rounded-xl border border-border-subtle bg-app p-4 font-mono text-[12px] leading-relaxed text-primary overflow-x-auto max-h-[60vh]">
            {JSON.stringify(jsonInspectEntry.parsed, null, 2)}
          </pre>
        )}
      </Dialog>

      {/* Local AI & Deterministic Log Analyzer Dialog */}
      <Dialog
        open={aiModalOpen}
        onClose={() => setAiModalOpen(false)}
        title="Log & Crash Analyzer"
        description="Deterministic error detection paired with optional local Ollama inference."
        maxWidth="max-w-2xl"
        footer={
          <>
            <Button variant="ghost" onClick={() => setAiModalOpen(false)}>
              Close
            </Button>
            <Button
              variant="primary"
              loading={aiLoading}
              icon={<Stethoscope className="w-3.5 h-3.5" />}
              onClick={() => runLogAnalysis()}
            >
              Re-analyze
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="apple-segment-group">
              {(
                [
                  ['errors', 'Explain Errors'],
                  ['stacktrace', 'Stacktrace Root Cause'],
                  ['summary', 'Health Summary'],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  data-active={aiMode === m}
                  onClick={() => {
                    setAiMode(m);
                    void runLogAnalysis(m);
                  }}
                  className={`apple-segment-item px-2.5 py-1 text-[12px] font-medium cursor-pointer ${
                    aiMode === m ? 'text-primary' : 'text-secondary hover:text-primary'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {aiModels.length > 0 && (
              <Select
                ariaLabel="Select Ollama model"
                value={aiSelectedModel}
                onChange={setAiSelectedModel}
                className="w-44"
                options={aiModels.map((m) => ({ value: m, label: m }))}
              />
            )}
          </div>

          {aiResult && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-elevated/40 px-3.5 py-2.5 text-[12px]">
                <span className="inline-flex items-center gap-2 text-primary font-medium">
                  <CheckCircle2
                    className={`w-4 h-4 ${
                      aiResult.ollamaReachable ? 'text-success' : 'text-warning'
                    }`}
                  />
                  {aiResult.ollamaReachable
                    ? `Local Ollama connected (${aiResult.modelUsed || 'ready'})`
                    : 'Local Ollama offline - using deterministic log diagnostics'}
                </span>
                <span className="font-mono text-muted">
                  {aiResult.deterministic.totalAnalyzed} lines scanned
                </span>
              </div>

              <div className="grid grid-cols-1 min-[420px]:grid-cols-3 gap-3">
                <div className="rounded-lg border border-border-subtle bg-elevated/35 p-3">
                  <div className="text-[11px] text-muted">Errors</div>
                  <div className="text-[18px] font-mono font-semibold text-error mt-0.5">
                    {aiResult.deterministic.errorCount}
                  </div>
                </div>
                <div className="rounded-lg border border-border-subtle bg-elevated/35 p-3">
                  <div className="text-[11px] text-muted">Warnings</div>
                  <div className="text-[18px] font-mono font-semibold text-warning mt-0.5">
                    {aiResult.deterministic.warningCount}
                  </div>
                </div>
                <div className="rounded-lg border border-border-subtle bg-elevated/35 p-3">
                  <div className="text-[11px] text-muted">Affected Services</div>
                  <div className="text-[18px] font-mono font-semibold text-primary mt-0.5">
                    {aiResult.deterministic.affectedServers.length}
                  </div>
                </div>
              </div>

              {aiResult.deterministic.hints.length > 0 && (
                <div className="rounded-lg border border-warning/30 bg-warning/8 p-3.5 space-y-1.5">
                  <div className="text-[12px] font-semibold text-warning">Detected Diagnostic Hints</div>
                  {aiResult.deterministic.hints.map((hint, idx) => (
                    <div key={idx} className="text-[13px] text-primary">
                      - {hint}
                    </div>
                  ))}
                </div>
              )}

              {aiResult.deterministic.affectedServers.length > 0 && (
                <div className="rounded-lg border border-border-subtle divide-y divide-border-subtle">
                  {aiResult.deterministic.affectedServers.map((srv) => (
                    <div key={srv.serverName} className="px-3.5 py-2.5 space-y-1">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="font-medium text-primary">{srv.serverName}</span>
                        <span className="font-mono text-[12px] text-secondary">
                          {srv.errors} errors, {srv.warnings} warnings
                        </span>
                      </div>
                      {srv.lastError && (
                        <div className="font-mono text-[12px] text-error truncate">{srv.lastError}</div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {aiResult.analysis && (
                <div className="space-y-1.5">
                  <div className="text-[12px] font-medium text-secondary">
                    Ollama Explanation ({aiResult.modelUsed})
                  </div>
                  <pre className="rounded-lg border border-border-subtle bg-app p-3.5 font-mono text-[12px] leading-relaxed text-primary whitespace-pre-wrap">
                    {aiResult.analysis}
                  </pre>
                </div>
              )}
            </>
          )}
        </div>
      </Dialog>
    </div>
  );
}
