import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  Bookmark,
  Braces,
  CaseSensitive,
  CheckCircle2,
  Copy,
  Download,
  Pause,
  Play,
  RefreshCw,
  Regex,
  RotateCcw,
  ScrollText,
  Stethoscope,
  Trash2,
  WrapText,
} from 'lucide-react';
import type {
  LocalAiLogSourceStatus,
  LocalAiLogsResponse,
  LogEntry,
  LogLevel,
} from '../shared/types';
import { api } from '../lib/api';
import { apiUrl } from '../lib/apiBase';
import { downloadTextFile, formatTimestamp } from '../lib/format';
import { useServerHub } from '../context/ServerHubContext';
import { Dialog } from '../components/ui/DialogAndMenu';
import { Button, EmptyState, SearchField, Select, Switch } from '../components/ui/Primitives';
import { RuntimeIcon } from '../components/ui/RuntimeIcon';
import { useToast } from '../components/ui/Toast';

type LogSourceMode = 'all' | 'servers' | 'ollama' | 'llama-cpp';
type TimeRangeMode = 'all' | '5m' | '15m' | '1h' | '24h';

interface SavedBookmarkItem {
  key: string;
  timestamp: string;
  serverName: string;
  runtime: LogEntry['runtime'];
  level: LogLevel;
  message: string;
}

const BOOKMARKS_STORAGE_KEY = 'serverhub.logBookmarks.v1';

function stripAnsi(raw: string): string {
  return raw.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');
}

function getBookmarkKey(entry: LogEntry): string {
  const clean = stripAnsi(entry.message).trim().slice(0, 140);
  return `${entry.serverId}|${entry.timestamp}|${clean}`;
}

function loadSavedBookmarks(): Record<string, SavedBookmarkItem> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(BOOKMARKS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, SavedBookmarkItem>;
    }
    return {};
  } catch {
    return {};
  }
}

function getTimeRangeCutoffMs(range: TimeRangeMode): number | null {
  const now = Date.now();
  if (range === '5m') return now - 5 * 60 * 1000;
  if (range === '15m') return now - 15 * 60 * 1000;
  if (range === '1h') return now - 60 * 60 * 1000;
  if (range === '24h') return now - 24 * 60 * 60 * 1000;
  return null;
}

const LEVELS: LogLevel[] = ['INFO', 'WARN', 'ERROR', 'DEBUG'];
const ROW_HEIGHT = 28;

interface AnsiSegment {
  text: string;
  className: string;
}

const ANSI_COLOR_CLASSES: Record<string, string> = {
  '30': 'text-slate-600 dark:text-zinc-500',
  '31': 'text-red-700 dark:text-red-400',
  '32': 'text-emerald-700 dark:text-emerald-400',
  '33': 'text-amber-700 dark:text-amber-400',
  '34': 'text-sky-700 dark:text-sky-400',
  '35': 'text-purple-700 dark:text-purple-400',
  '36': 'text-teal-700 dark:text-teal-400',
  '37': 'text-slate-800 dark:text-zinc-200',
  '90': 'text-slate-500 dark:text-zinc-400',
  '91': 'text-red-600 dark:text-red-300',
  '92': 'text-emerald-600 dark:text-emerald-300',
  '93': 'text-amber-600 dark:text-amber-300',
  '94': 'text-sky-600 dark:text-sky-300',
  '95': 'text-purple-600 dark:text-purple-300',
  '96': 'text-teal-600 dark:text-teal-300',
  '97': 'text-slate-950 dark:text-white',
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

function renderHighlightedText(
  text: string,
  query: string,
  regexMode: boolean,
  caseSensitive: boolean
): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  try {
    const flags = caseSensitive ? 'g' : 'gi';
    const pattern = regexMode
      ? new RegExp(`(${q})`, flags)
      : new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, flags);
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
  const { logs, servers, groups, settings, clearLogs, logsPreset, clearLogsPreset } = useServerHub();
  const { pushToast } = useToast();

  const [logSource, setLogSource] = useState<LogSourceMode>('all');
  const [groupFilter, setGroupFilter] = useState('all');
  const [serverFilter, setServerFilter] = useState('all');
  const [httpFilter, setHttpFilter] = useState<'all' | '2xx' | '4xx' | '5xx'>('all');
  const [timeRange, setTimeRange] = useState<TimeRangeMode>('all');
  const [enabledLevels, setEnabledLevels] = useState<Record<LogLevel, boolean>>(() =>
    buildLevelsState(settings.logs.defaultLevel || 'ALL')
  );
  const [search, setSearch] = useState('');
  const [excludeQuery, setExcludeQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [regexMode, setRegexMode] = useState(false);
  const [paused, setPaused] = useState(false);
  const [autoScroll, setAutoScroll] = useState(settings.logs.autoScroll);
  const [lineWrap, setLineWrap] = useState(settings.logs.lineWrap);
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const [savedBookmarks, setSavedBookmarks] = useState<Record<string, SavedBookmarkItem>>(() =>
    loadSavedBookmarks()
  );
  const [bookmarksDialogOpen, setBookmarksDialogOpen] = useState(false);
  const [snapshotLogs, setSnapshotLogs] = useState(logs);
  const [localAiData, setLocalAiData] = useState<LocalAiLogsResponse | null>(null);
  const [localAiLoading, setLocalAiLoading] = useState(false);
  const [localAiError, setLocalAiError] = useState<string | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(480);
  const [isAtBottom, setIsAtBottom] = useState(true);

  const [jsonInspectEntry, setJsonInspectEntry] = useState<{ entry: LogEntry; parsed: unknown } | null>(null);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiMode, setAiMode] = useState<'errors' | 'stacktrace' | 'summary'>('errors');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiModels, setAiModels] = useState<string[]>([]);
  const [aiSelectedModel, setAiSelectedModel] = useState(settings.integrations.ollamaModel || '');
  const [aiResult, setAiResult] = useState<Awaited<ReturnType<typeof api.analyzeLogsWithAi>> | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(savedBookmarks));
    } catch {
      // Ignore storage quota errors
    }
  }, [savedBookmarks]);

  useEffect(() => {
    setAutoScroll(settings.logs.autoScroll);
    setLineWrap(settings.logs.lineWrap);
  }, [settings.logs.autoScroll, settings.logs.lineWrap]);

  useEffect(() => {
    if (!logsPreset) return;
    if (logsPreset.source) {
      setLogSource(logsPreset.source);
      if (logsPreset.source === 'ollama' || logsPreset.source === 'llama-cpp') {
        setGroupFilter('all');
        setServerFilter('all');
      }
    }
    if (logsPreset.preset === 'oom') {
      setEnabledLevels({ INFO: true, WARN: true, ERROR: true, DEBUG: true });
      setRegexMode(true);
      setSearch('out of memory|cuda error|oom|kv cache full|failed to allocate|low vram');
      setBookmarkedOnly(false);
      setTimeRange('all');
      setHttpFilter('all');
    } else if (logsPreset.preset === 'errors-warns') {
      setEnabledLevels({ INFO: false, WARN: true, ERROR: true, DEBUG: false });
      setRegexMode(false);
      setSearch(logsPreset.search || '');
      setBookmarkedOnly(false);
    } else if (typeof logsPreset.search === 'string') {
      setSearch(logsPreset.search);
      setRegexMode(Boolean(logsPreset.regexMode));
    }
    clearLogsPreset();
  }, [clearLogsPreset, logsPreset]);

  const fetchLocalAiLogs = async (source: LogSourceMode, silent = false) => {
    if (source === 'servers') return;
    if (!silent) setLocalAiLoading(true);
    try {
      const provider = source === 'ollama' ? 'ollama' : source === 'llama-cpp' ? 'llama-cpp' : 'all';
      const data = await api.getLocalAiLogs(provider, 350);
      setLocalAiData(data);
      setLocalAiError(null);
    } catch (err) {
      setLocalAiError(err instanceof Error ? err.message : 'Unable to fetch local AI logs');
    } finally {
      if (!silent) setLocalAiLoading(false);
    }
  };

  useEffect(() => {
    if (logSource === 'servers') {
      setSseConnected(false);
      return;
    }
    if (paused) {
      setSseConnected(false);
      return;
    }

    const provider = logSource === 'ollama' ? 'ollama' : logSource === 'llama-cpp' ? 'llama-cpp' : 'all';
    let fallbackTimer: number | null = null;
    let sourceClosed = false;

    const startPollingFallback = () => {
      if (fallbackTimer !== null || sourceClosed) return;
      void fetchLocalAiLogs(logSource, true);
      fallbackTimer = window.setInterval(() => {
        void fetchLocalAiLogs(logSource, true);
      }, 5000);
    };

    if (typeof EventSource === 'undefined') {
      void fetchLocalAiLogs(logSource, false);
      startPollingFallback();
      return () => {
        sourceClosed = true;
        if (fallbackTimer !== null) window.clearInterval(fallbackTimer);
      };
    }

    const es = new EventSource(
      apiUrl(`/api/logs/local-ai/stream?provider=${encodeURIComponent(provider)}&limit=350`)
    );

    const onLocalAi = (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(String(ev.data)) as LocalAiLogsResponse;
        setLocalAiData(parsed);
        setLocalAiError(null);
        setSseConnected(true);
      } catch {
        // Ignore malformed SSE payload
      }
    };
    const onStreamError = (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(String(ev.data)) as { error?: string };
        setLocalAiError(parsed.error || 'Local AI log stream error');
      } catch {
        setLocalAiError('Local AI log stream error');
      }
    };

    es.addEventListener('local-ai-logs', onLocalAi as EventListener);
    es.addEventListener('stream-error', onStreamError as EventListener);
    es.onopen = () => {
      setSseConnected(true);
      setLocalAiError(null);
      if (fallbackTimer !== null) {
        window.clearInterval(fallbackTimer);
        fallbackTimer = null;
      }
    };
    es.onerror = () => {
      setSseConnected(false);
      startPollingFallback();
    };

    return () => {
      sourceClosed = true;
      es.close();
      setSseConnected(false);
      if (fallbackTimer !== null) window.clearInterval(fallbackTimer);
    };
  }, [logSource, paused]);

  const mergedLogs = useMemo(() => {
    if (logSource === 'servers') return logs;
    const aiLogs = localAiData?.logs || [];
    if (logSource === 'ollama' || logSource === 'llama-cpp') {
      return aiLogs;
    }
    const existingIds = new Set(logs.map((l) => l.id));
    const externalOnly = aiLogs.filter((l) => !existingIds.has(l.id));
    const combined = [...logs, ...externalOnly];
    combined.sort((a, b) => {
      const ta = new Date(a.timestamp).getTime();
      const tb = new Date(b.timestamp).getTime();
      if (ta !== tb) return ta - tb;
      return a.seq - b.seq;
    });
    return combined.map((entry, idx) => ({ ...entry, seq: idx + 1 }));
  }, [localAiData?.logs, logSource, logs]);

  useEffect(() => {
    if (!paused) {
      setSnapshotLogs(mergedLogs);
    }
  }, [mergedLogs, paused]);

  const activeGroupServerIds = useMemo(() => {
    if (groupFilter === 'all') return null;
    const grp = groups.find((g) => g.id === groupFilter);
    return grp ? new Set(grp.serverIds) : null;
  }, [groupFilter, groups]);

  const availableServers = useMemo(() => {
    if (!activeGroupServerIds) return servers;
    return servers.filter((s) => activeGroupServerIds.has(s.id));
  }, [activeGroupServerIds, servers]);

  const savedBookmarkList = useMemo(
    () =>
      Object.values(savedBookmarks).sort(
        (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
      ),
    [savedBookmarks]
  );

  const bookmarkCount = savedBookmarkList.length;

  const { filtered, regexError } = useMemo(() => {
    const flags = caseSensitive ? '' : 'i';
    let includeRe: RegExp | null = null;
    let excludeRe: RegExp | null = null;
    let error = '';

    if (search.trim() && regexMode) {
      try {
        includeRe = new RegExp(search.trim(), flags);
      } catch (err) {
        error = err instanceof Error ? err.message : 'Invalid regex';
      }
    }
    if (excludeQuery.trim() && regexMode) {
      try {
        excludeRe = new RegExp(excludeQuery.trim(), flags);
      } catch (err) {
        error = error || (err instanceof Error ? err.message : 'Invalid exclude regex');
      }
    }

    const q = caseSensitive ? search.trim() : search.trim().toLowerCase();
    const exQ = caseSensitive ? excludeQuery.trim() : excludeQuery.trim().toLowerCase();
    const cutoffMs = getTimeRangeCutoffMs(timeRange);

    const list = snapshotLogs.filter((entry) => {
      if (logSource === 'servers' || logSource === 'all') {
        if (activeGroupServerIds && !activeGroupServerIds.has(entry.serverId)) return false;
        if (serverFilter !== 'all' && entry.serverId !== serverFilter) return false;
      }
      if (!enabledLevels[entry.level]) return false;
      if (bookmarkedOnly && !savedBookmarks[getBookmarkKey(entry)]) return false;

      if (cutoffMs !== null) {
        const entryMs = new Date(entry.timestamp).getTime();
        if (Number.isFinite(entryMs) && entryMs < cutoffMs) return false;
      }

      const cleanMsg = stripAnsi(entry.message);
      if (httpFilter === '2xx' && !/\b2\d\d\b/.test(cleanMsg)) return false;
      if (httpFilter === '4xx' && !/\b4\d\d\b/.test(cleanMsg)) return false;
      if (httpFilter === '5xx' && !/\b5\d\d\b/.test(cleanMsg)) return false;

      if (exQ) {
        if (excludeRe) {
          if (excludeRe.test(cleanMsg) || excludeRe.test(entry.serverName)) return false;
        } else {
          const hayMsg = caseSensitive ? cleanMsg : cleanMsg.toLowerCase();
          const haySrv = caseSensitive ? entry.serverName : entry.serverName.toLowerCase();
          if (hayMsg.includes(exQ) || haySrv.includes(exQ)) return false;
        }
      }

      if (!q) return true;
      if (includeRe) return includeRe.test(cleanMsg) || includeRe.test(entry.serverName);
      const hayMsg = caseSensitive ? cleanMsg : cleanMsg.toLowerCase();
      const haySrv = caseSensitive ? entry.serverName : entry.serverName.toLowerCase();
      return hayMsg.includes(q) || haySrv.includes(q);
    });

    return { filtered: list, regexError: error };
  }, [
    activeGroupServerIds,
    bookmarkedOnly,
    caseSensitive,
    enabledLevels,
    excludeQuery,
    httpFilter,
    logSource,
    regexMode,
    savedBookmarks,
    search,
    serverFilter,
    snapshotLogs,
    timeRange,
  ]);

  const hasActiveFilters =
    groupFilter !== 'all' ||
    serverFilter !== 'all' ||
    httpFilter !== 'all' ||
    timeRange !== 'all' ||
    Boolean(search.trim()) ||
    Boolean(excludeQuery.trim()) ||
    caseSensitive ||
    regexMode ||
    bookmarkedOnly ||
    !LEVELS.every((l) => enabledLevels[l]);

  const resetFilters = () => {
    setGroupFilter('all');
    setServerFilter('all');
    setHttpFilter('all');
    setTimeRange('all');
    setEnabledLevels({ INFO: true, WARN: true, ERROR: true, DEBUG: true });
    setSearch('');
    setExcludeQuery('');
    setCaseSensitive(false);
    setRegexMode(false);
    setBookmarkedOnly(false);
  };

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
      containerRef.current.scrollTo({ top: containerRef.current.scrollHeight, behavior: 'auto' });
      setIsAtBottom(true);
    }
  }, [autoScroll, filtered.length, paused, lineWrap]);

  const totalHeight = filtered.length * ROW_HEIGHT;
  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - 6);
  const visibleCount = Math.ceil(viewportHeight / ROW_HEIGHT) + 14;
  const visibleRows = lineWrap
    ? filtered.slice(-600)
    : filtered.slice(startIndex, startIndex + visibleCount);

  const toggleBookmark = (entry: LogEntry) => {
    const key = getBookmarkKey(entry);
    setSavedBookmarks((prev) => {
      const next = { ...prev };
      if (next[key]) {
        delete next[key];
      } else {
        next[key] = {
          key,
          timestamp: entry.timestamp,
          serverName: entry.serverName,
          runtime: entry.runtime,
          level: entry.level,
          message: stripAnsi(entry.message),
        };
      }
      return next;
    });
  };

  const jumpToLatest = () => {
    if (!containerRef.current) return;
    containerRef.current.scrollTo({ top: containerRef.current.scrollHeight, behavior: 'smooth' });
    setIsAtBottom(true);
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
      const targetServerId =
        logSource === 'ollama'
          ? 'external-ollama'
          : logSource === 'llama-cpp'
          ? 'external-llama-cpp'
          : serverFilter;
      const [statusRes, analysisRes] = await Promise.all([
        api.getOllamaStatus(),
        api.analyzeLogsWithAi({
          serverId: targetServerId,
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
    const isBookmarked = Boolean(savedBookmarks[getBookmarkKey(entry)]);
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
          onClick={() => toggleBookmark(entry)}
          aria-label={isBookmarked ? `Remove bookmark on line ${entry.seq}` : `Bookmark line ${entry.seq}`}
          className={`apple-btn apple-btn-ghost shrink-0 p-1 rounded-md cursor-pointer ${
            isBookmarked ? 'text-amber-600 dark:text-amber-400' : 'text-muted/50 hover:text-secondary'
          }`}
        >
          <Bookmark className={`w-3.5 h-3.5 ${isBookmarked ? 'fill-current' : ''}`} />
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
              {renderHighlightedText(seg.text, search, regexMode, caseSensitive)}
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
            Real-time streams from managed servers, local Ollama, and llama.cpp with ANSI colors and AI crash diagnostics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="apple-segment-group" role="tablist" aria-label="Log source">
            {(
              [
                ['all', 'All'],
                ['servers', 'Servers'],
                ['ollama', 'Ollama'],
                ['llama-cpp', 'llama.cpp'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={logSource === id}
                data-active={logSource === id}
                onClick={() => {
                  setLogSource(id);
                  if (id === 'ollama' || id === 'llama-cpp') {
                    setGroupFilter('all');
                    setServerFilter('all');
                  }
                }}
                className={`apple-segment-item px-2.5 py-1 text-[12px] font-medium cursor-pointer inline-flex items-center gap-1.5 ${
                  logSource === id ? 'text-primary' : 'text-secondary hover:text-primary'
                }`}
              >
                {id === 'ollama' && (
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      localAiData?.sources.ollama.reachable ? 'bg-success' : 'bg-muted/50'
                    }`}
                  />
                )}
                {id === 'llama-cpp' && (
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      localAiData?.sources.llamaCpp.reachable ? 'bg-success' : 'bg-muted/50'
                    }`}
                  />
                )}
                <span>{label}</span>
              </button>
            ))}
          </div>
          {logSource !== 'servers' && (
            <Button
              size="sm"
              variant="outline"
              loading={localAiLoading}
              icon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={() => void fetchLocalAiLogs(logSource, false)}
            >
              Refresh
            </Button>
          )}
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
            disabled={logSource === 'ollama' || logSource === 'llama-cpp'}
            title={
              logSource === 'ollama' || logSource === 'llama-cpp'
                ? 'External OS log files are read-only'
                : 'Clear managed server logs'
            }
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
      <div className="space-y-2 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {groups.length > 0 && (logSource === 'all' || logSource === 'servers') && (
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

            {(logSource === 'all' || logSource === 'servers') && (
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
            )}

            <Select
              ariaLabel="Filter by time range"
              value={timeRange}
              onChange={(v) => setTimeRange(v as TimeRangeMode)}
              className="w-28"
              options={[
                { value: 'all', label: 'All Time' },
                { value: '5m', label: 'Last 5m' },
                { value: '15m', label: 'Last 15m' },
                { value: '1h', label: 'Last 1h' },
                { value: '24h', label: 'Last 24h' },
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
              placeholder={regexMode ? 'Include regex...' : 'Search logs...'}
              mono
              className="w-48"
            />
            <SearchField
              value={excludeQuery}
              onChange={setExcludeQuery}
              placeholder={regexMode ? 'Exclude regex...' : 'Exclude...'}
              mono
              className="w-40"
            />
            <Button
              size="sm"
              variant={caseSensitive ? 'primary' : 'outline'}
              onClick={() => setCaseSensitive((c) => !c)}
              title="Case-sensitive match"
              aria-label="Toggle case-sensitive search"
              icon={<CaseSensitive className="w-3.5 h-3.5" />}
            >
              Aa
            </Button>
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
              title="Show bookmarked log lines only (saved across restarts)"
              icon={<Bookmark className="w-3.5 h-3.5" />}
            >
              {bookmarkCount > 0 ? `Saved (${bookmarkCount})` : 'Saved'}
            </Button>
            {bookmarkCount > 0 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setBookmarksDialogOpen(true)}
                title="View all persistently saved bookmarks"
              >
                Manage
              </Button>
            )}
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

        {/* Quick Preset Chips */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-muted mr-1">Presets:</span>
            <button
              type="button"
              onClick={() => {
                setEnabledLevels({ INFO: false, WARN: true, ERROR: true, DEBUG: false });
                setRegexMode(false);
                setSearch('');
              }}
              className="apple-btn apple-btn-outline px-2 py-0.5 rounded-md text-warning cursor-pointer"
            >
              Errors + Warns
            </button>
            <button
              type="button"
              onClick={() => {
                setEnabledLevels({ INFO: true, WARN: true, ERROR: true, DEBUG: true });
                setRegexMode(true);
                setSearch('out of memory|cuda error|oom|kv cache full|failed to allocate|low vram');
              }}
              className="apple-btn apple-btn-outline px-2 py-0.5 rounded-md text-error cursor-pointer"
            >
              OOM / CUDA
            </button>
            <button
              type="button"
              onClick={() => {
                setEnabledLevels({ INFO: true, WARN: true, ERROR: true, DEBUG: true });
                setHttpFilter('5xx');
                setRegexMode(false);
              }}
              className="apple-btn apple-btn-outline px-2 py-0.5 rounded-md text-secondary cursor-pointer"
            >
              HTTP 5xx
            </button>
            <button
              type="button"
              onClick={() => {
                setEnabledLevels({ INFO: true, WARN: true, ERROR: true, DEBUG: true });
                setHttpFilter('4xx');
                setRegexMode(false);
              }}
              className="apple-btn apple-btn-outline px-2 py-0.5 rounded-md text-secondary cursor-pointer"
            >
              HTTP 4xx
            </button>
          </div>

          {hasActiveFilters && (
            <Button
              size="xs"
              variant="ghost"
              icon={<RotateCcw className="w-3 h-3" />}
              onClick={resetFilters}
            >
              Reset Filters
            </Button>
          )}
        </div>
      </div>

      {regexError && (
        <div className="text-[12px] text-error font-mono shrink-0">Regex error: {regexError}</div>
      )}

      {localAiError && logSource !== 'servers' && (
        <div className="text-[12px] text-error font-mono shrink-0">
          Local AI log read error: {localAiError}
        </div>
      )}

      {(logSource === 'ollama' || logSource === 'llama-cpp') &&
        (() => {
          const status: LocalAiLogSourceStatus | undefined =
            logSource === 'ollama'
              ? localAiData?.sources.ollama
              : localAiData?.sources.llamaCpp;
          if (!status) return null;
          return (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-elevated/45 px-3.5 py-2 text-[12px] shrink-0">
              <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                <span className="inline-flex items-center gap-1.5 font-medium text-primary">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      status.reachable ? 'bg-success' : 'bg-muted/60'
                    }`}
                  />
                  {status.label} {status.reachable ? 'Online' : 'Offline'}
                </span>
                <span className="text-muted font-mono truncate">{status.endpoint}</span>
                {status.models.length > 0 && (
                  <span className="text-accent font-mono">
                    {status.models.length} model{status.models.length === 1 ? '' : 's'}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 min-w-0 font-mono text-secondary truncate">
                <span className="truncate selectable-text">
                  {status.logPath ? `Source: ${status.logPath}` : 'Source: none found'}
                </span>
                <span className="text-muted">({status.lineCount} lines)</span>
              </div>
            </div>
          );
        })()}

      {/* Virtualized / Wrapped Log Canvas */}
      {filtered.length === 0 ? (
        (() => {
          const aiStatus =
            logSource === 'ollama'
              ? localAiData?.sources.ollama
              : logSource === 'llama-cpp'
              ? localAiData?.sources.llamaCpp
              : undefined;
          const title =
            logSource === 'ollama'
              ? 'No Ollama logs found'
              : logSource === 'llama-cpp'
              ? 'No llama.cpp logs found'
              : 'No log entries to display';
          const description = aiStatus
            ? `${aiStatus.note || 'No readable log lines are available yet.'}${
                aiStatus.checkedPaths.length > 0
                  ? ` Checked: ${aiStatus.checkedPaths.slice(0, 3).join(', ')}.`
                  : ''
              }`
            : servers.length === 0
            ? 'Configure and start a server to capture live stdout and stderr streams here.'
            : 'No logs match the active server, group, severity, or search filters.';
          return (
            <EmptyState
              icon={<ScrollText className="w-5 h-5" />}
              title={title}
              description={description}
            />
          );
        })()
      ) : (
        <div className="relative flex-1 min-h-0 rounded-xl glass-card flex flex-col overflow-hidden">
          <div
            ref={containerRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              setScrollTop(el.scrollTop);
              const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
              setIsAtBottom(atBottom);
            }}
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

          {!isAtBottom && (
            <button
              type="button"
              onClick={jumpToLatest}
              className="apple-btn apple-btn-primary absolute right-4 bottom-12 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-medium shadow-lg cursor-pointer"
            >
              <ArrowDown className="w-3.5 h-3.5" />
              Jump to latest
            </button>
          )}

          <div className="flex items-center justify-between px-4 py-2 border-t border-border-subtle bg-elevated/40 text-[12px] text-secondary shrink-0">
            <div className="flex items-center gap-3 font-mono tabular-nums">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    paused
                      ? 'bg-warning'
                      : logSource !== 'servers' && sseConnected
                      ? 'bg-success'
                      : 'bg-accent'
                  }`}
                />
                {paused
                  ? 'Paused'
                  : logSource !== 'servers' && sseConnected
                  ? 'Live SSE'
                  : 'Streaming'}
              </span>
              <span>-</span>
              <span>{filtered.length} lines</span>
              {bookmarkCount > 0 && (
                <>
                  <span>-</span>
                  <span>{bookmarkCount} saved</span>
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

      {/* Persistent Bookmarks Manager Dialog */}
      <Dialog
        open={bookmarksDialogOpen}
        onClose={() => setBookmarksDialogOpen(false)}
        title="Saved Log Bookmarks"
        description="Persisted locally across page switches and app restarts."
        maxWidth="max-w-2xl"
        footer={
          <>
            <Button
              variant="danger"
              disabled={bookmarkCount === 0}
              onClick={() => {
                setSavedBookmarks({});
                setBookmarkedOnly(false);
                pushToast('info', 'Cleared all saved log bookmarks');
              }}
            >
              Clear All
            </Button>
            <Button variant="primary" onClick={() => setBookmarksDialogOpen(false)}>
              Close
            </Button>
          </>
        }
      >
        {savedBookmarkList.length === 0 ? (
          <div className="text-[13px] text-muted py-6 text-center">
            No bookmarks saved yet. Click the bookmark icon on any log line to keep it here.
          </div>
        ) : (
          <div className="space-y-2 max-h-[55vh] overflow-y-auto">
            {savedBookmarkList.map((bm) => (
              <div
                key={bm.key}
                className="rounded-lg border border-border-subtle bg-elevated/35 p-3 flex items-start justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="font-mono text-secondary tabular-nums">
                      {formatTimestamp(bm.timestamp, settings.logs.timestampFormat)}
                    </span>
                    <span className="font-medium text-primary">{bm.serverName}</span>
                    <span className="font-mono text-accent">{bm.level}</span>
                  </div>
                  <div className="font-mono text-[12px] text-primary break-all selectable-text">
                    {bm.message}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setSavedBookmarks((prev) => {
                      const next = { ...prev };
                      delete next[bm.key];
                      return next;
                    })
                  }
                  aria-label="Remove saved bookmark"
                  className="apple-btn apple-btn-ghost p-1 rounded text-muted hover:text-error shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </Dialog>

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
