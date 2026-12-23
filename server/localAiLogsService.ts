import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  LocalAiLogSourceStatus,
  LocalAiLogsProvider,
  LocalAiLogsResponse,
  LogEntry,
  LogLevel,
} from '../src/shared/types';
import { checkOllamaStatus } from './ollamaService';

const execFileAsync = promisify(execFile);

const MAX_TAIL_BYTES = 256 * 1024;
const ALLOWED_LOG_EXTS = new Set(['.log', '.txt', '.out', '.err']);
const LLAMA_SERVER_RE = /\b(llama-server|llama\.cpp|llama-cli|llama_cpp|gguf)\b/i;

function clampLimit(rawLimit?: number): number {
  const n = Number(rawLimit);
  if (!Number.isFinite(n) || n <= 0) return 300;
  return Math.min(Math.max(Math.round(n), 20), 1000);
}

function validateLocalHttpUrl(rawUrl: string, fallback: string): string {
  const parsed = new URL(rawUrl || fallback);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Endpoint URL must use http or https protocol.');
  }
  if (parsed.hostname === '169.254.169.254' || parsed.hostname.startsWith('169.254.')) {
    throw new Error('Restricted metadata address is not allowed.');
  }
  return parsed.toString().replace(/\/+$/, '');
}

function isReadableLogFile(filePath: string): boolean {
  try {
    const resolved = path.resolve(filePath);
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) return false;
    fs.accessSync(resolved, fs.constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

function isAllowedEnvLogFile(rawPath: string | undefined): string | null {
  if (!rawPath || !rawPath.trim()) return null;
  const resolved = path.resolve(rawPath.trim());
  const ext = path.extname(resolved).toLowerCase();
  const base = path.basename(resolved).toLowerCase();
  if (!ALLOWED_LOG_EXTS.has(ext) && !base.includes('ollama') && !base.includes('llama')) {
    return null;
  }
  try {
    const real = fs.realpathSync(resolved);
    const stat = fs.statSync(real);
    if (!stat.isFile()) return null;
    fs.accessSync(real, fs.constants.R_OK);
    return real;
  } catch {
    return null;
  }
}

interface TailReadResult {
  lines: string[];
  sizeBytes: number;
  mtime: string;
}

function readTailLines(filePath: string, maxLines: number): TailReadResult {
  const stat = fs.statSync(filePath);
  const sizeBytes = stat.size;
  if (sizeBytes === 0) {
    return { lines: [], sizeBytes: 0, mtime: stat.mtime.toISOString() };
  }

  const start = Math.max(0, sizeBytes - MAX_TAIL_BYTES);
  const length = sizeBytes - start;
  const buffer = Buffer.alloc(length);
  const fd = fs.openSync(filePath, 'r');
  try {
    fs.readSync(fd, buffer, 0, length, start);
  } finally {
    fs.closeSync(fd);
  }

  const raw = buffer.toString('utf8');
  let lines = raw.split(/\r?\n/);
  // Drop a potentially truncated leading line when reading mid-file
  if (start > 0 && lines.length > 1) {
    lines = lines.slice(1);
  }
  lines = lines.filter((line) => line.trim().length > 0);
  if (lines.length > maxLines) {
    lines = lines.slice(-maxLines);
  }
  return { lines, sizeBytes, mtime: stat.mtime.toISOString() };
}

function listMatchingFilesInDir(dirPath: string, pattern: RegExp): string[] {
  try {
    if (!fs.existsSync(dirPath)) return [];
    const stat = fs.statSync(dirPath);
    if (!stat.isDirectory()) return [];
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    const found: Array<{ path: string; mtimeMs: number }> = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!pattern.test(entry.name)) continue;
      const fullPath = path.join(dirPath, entry.name);
      try {
        const fstat = fs.statSync(fullPath);
        if (fstat.isFile()) {
          found.push({ path: fullPath, mtimeMs: fstat.mtimeMs });
        }
      } catch {
        // Ignore unreadable file
      }
    }
    found.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return found.map((f) => f.path);
  } catch {
    return [];
  }
}

function inferOllamaLevel(line: string): LogLevel {
  const levelMatch = line.match(/\blevel=([A-Z]+)\b/i);
  if (levelMatch) {
    const token = levelMatch[1].toUpperCase();
    if (token === 'ERROR' || token === 'ERR' || token === 'FATAL' || token === 'PANIC') return 'ERROR';
    if (token === 'WARN' || token === 'WARNING') return 'WARN';
    if (token === 'DEBUG' || token === 'TRACE') return 'DEBUG';
    return 'INFO';
  }
  if (/\[GIN\]/.test(line)) {
    const statusMatch = line.match(/\|\s*(\d{3})\s*\|/);
    if (statusMatch) {
      const code = Number(statusMatch[1]);
      if (code >= 500) return 'ERROR';
      if (code >= 400) return 'WARN';
    }
    return 'INFO';
  }
  if (/\b(error|exception|failed|fatal|panic|oom|out of memory)\b/i.test(line)) return 'ERROR';
  if (/\b(warn|warning|deprecated|timeout|retry)\b/i.test(line)) return 'WARN';
  if (/\b(debug|trace)\b/i.test(line)) return 'DEBUG';
  return 'INFO';
}

function inferLlamaCppLevel(line: string): LogLevel {
  if (/^\[?(E|ERR|ERROR)\]?[\s:/]/i.test(line)) return 'ERROR';
  if (/^\[?(W|WARN|WARNING)\]?[\s:/]/i.test(line)) return 'WARN';
  if (/^\[?(D|DBG|DEBUG)\]?[\s:/]/i.test(line)) return 'DEBUG';
  if (/\b(error|failed|fatal|cuda error|metal error|vulkan error|segfault|abort|out of memory|oom|cannot open|unable to load)\b/i.test(line)) {
    return 'ERROR';
  }
  if (/\b(warn|warning|deprecated|fallback|truncated|slot.*not found|kv cache full)\b/i.test(line)) {
    return 'WARN';
  }
  if (/\b(debug|trace)\b/i.test(line)) return 'DEBUG';
  return 'INFO';
}

function extractTimestamp(line: string, fallbackIso: string): string {
  // Ollama structured format: time=2026-12-22T01:02:03.456Z
  const kvMatch = line.match(/\btime=([0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?(?:Z|[+-][0-9]{2}:?[0-9]{2})?)/);
  if (kvMatch) {
    const parsed = new Date(kvMatch[1].replace(' ', 'T'));
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }

  // Leading ISO timestamp (journalctl short-iso, file loggers)
  const isoMatch = line.match(/^\[?([0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?(?:Z|[+-][0-9]{2}:?[0-9]{2})?)\]?/);
  if (isoMatch) {
    const parsed = new Date(isoMatch[1].replace(' ', 'T'));
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }

  // GIN format: [GIN] 2026/12/22 - 01:02:03
  const ginMatch = line.match(/\[GIN\]\s+(\d{4})\/(\d{2})\/(\d{2})\s*-\s*(\d{2}:\d{2}:\d{2})/);
  if (ginMatch) {
    const parsed = new Date(`${ginMatch[1]}-${ginMatch[2]}-${ginMatch[3]}T${ginMatch[4]}`);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }

  return fallbackIso;
}

function linesToEntries(
  lines: string[],
  opts: {
    serverId: string;
    serverName: string;
    runtime: 'ollama' | 'llama-cpp';
    fallbackIso: string;
    inferLevel: (line: string) => LogLevel;
  }
): LogEntry[] {
  const baseMs = new Date(opts.fallbackIso).getTime();
  return lines.map((rawLine, index) => {
    const fallback = new Date(baseMs - (lines.length - index) * 1).toISOString();
    return {
      id: `${opts.serverId}-${index}-${rawLine.length}`,
      seq: index + 1,
      timestamp: extractTimestamp(rawLine, fallback),
      serverId: opts.serverId,
      serverName: opts.serverName,
      runtime: opts.runtime,
      level: opts.inferLevel(rawLine),
      message: rawLine,
      source: 'system',
    };
  });
}

async function readJournaldUnit(unit: string, limit: number): Promise<string[] | null> {
  if (process.platform !== 'linux') return null;
  try {
    const { stdout } = await execFileAsync(
      'journalctl',
      ['-u', unit, '-n', String(limit), '--no-pager', '-o', 'short-iso'],
      { timeout: 2500, maxBuffer: 1024 * 1024 }
    );
    const lines = stdout
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter((l) => l.length > 0 && !l.startsWith('-- '));
    return lines.length > 0 ? lines.slice(-limit) : [];
  } catch {
    return null;
  }
}

export interface LlamaCppHealth {
  reachable: boolean;
  url: string;
  models: string[];
  error?: string;
}

export async function checkLlamaCppStatus(rawUrl: string): Promise<LlamaCppHealth> {
  let baseUrl = 'http://127.0.0.1:8080';
  try {
    baseUrl = validateLocalHttpUrl(rawUrl, baseUrl);
  } catch (err) {
    return {
      reachable: false,
      url: rawUrl,
      models: [],
      error: err instanceof Error ? err.message : 'Invalid llama.cpp URL',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetch(`${baseUrl}/health`, { signal: controller.signal });
    // llama-server returns 200 (ok) or 503 (loading model) with JSON status payload
    if (!res.ok && res.status !== 503) {
      return {
        reachable: false,
        url: baseUrl,
        models: [],
        error: `HTTP ${res.status}`,
      };
    }

    const contentType = res.headers.get('content-type') || '';
    const healthJson = contentType.includes('application/json')
      ? ((await res.json().catch(() => null)) as { status?: string; error?: { message?: string } } | null)
      : null;
    const statusText = typeof healthJson?.status === 'string' ? healthJson.status.toLowerCase() : '';
    const errText = typeof healthJson?.error?.message === 'string' ? healthJson.error.message.toLowerCase() : '';
    const looksLikeLlamaServer =
      statusText === 'ok' ||
      statusText === 'loading model' ||
      statusText === 'no slot available' ||
      errText.includes('loading model');

    if (!looksLikeLlamaServer) {
      return {
        reachable: false,
        url: baseUrl,
        models: [],
        error: `Service at ${baseUrl} did not report llama-server health JSON`,
      };
    }

    const models: string[] = [];
    try {
      const mController = new AbortController();
      const mTimer = setTimeout(() => mController.abort(), 1000);
      try {
        const mRes = await fetch(`${baseUrl}/v1/models`, { signal: mController.signal });
        if (mRes.ok) {
          const json = (await mRes.json()) as { data?: Array<{ id?: string }> };
          if (Array.isArray(json.data)) {
            for (const item of json.data) {
              if (item?.id) models.push(String(item.id));
            }
          }
        }
      } finally {
        clearTimeout(mTimer);
      }
    } catch {
      // Optional model listing
    }

    return {
      reachable: true,
      url: baseUrl,
      models,
      error: res.status === 503 || statusText === 'loading model' ? 'Loading model' : undefined,
    };
  } catch {
    return {
      reachable: false,
      url: baseUrl,
      models: [],
      error: `llama-server not responding at ${baseUrl}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function detectOomWarning(logs: LogEntry[]): string | null {
  const oomRe =
    /\b(out of memory|cuda error|cuda out of memory|metal error|vulkan error|oom|failed to allocate|kv cache full|not enough (?:gpu )?memory|low vram)\b/i;
  for (let i = logs.length - 1; i >= 0; i -= 1) {
    const entry = logs[i];
    if (oomRe.test(entry.message)) {
      return entry.message.trim().slice(0, 180);
    }
  }
  return null;
}

function getOllamaCandidatePaths(customPath?: string): string[] {
  const home = os.homedir();
  const candidates: string[] = [];

  const configured = isAllowedEnvLogFile(customPath);
  if (configured) candidates.push(configured);
  const envPath = isAllowedEnvLogFile(process.env.OLLAMA_LOG_PATH);
  if (envPath) candidates.push(envPath);

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    candidates.push(
      path.join(localAppData, 'Ollama', 'server.log'),
      path.join(localAppData, 'Ollama', 'app.log'),
      path.join(home, 'AppData', 'Local', 'Ollama', 'server.log')
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      path.join(home, '.ollama', 'logs', 'server.log'),
      path.join(home, '.ollama', 'logs', 'app.log')
    );
  } else {
    candidates.push(
      path.join(home, '.ollama', 'logs', 'server.log'),
      path.join(home, '.ollama', 'logs', 'app.log'),
      '/var/log/ollama.log',
      '/var/log/ollama/server.log'
    );
  }

  return Array.from(new Set(candidates));
}

function getLlamaCppCandidatePaths(workspaceRoot: string, customPath?: string): string[] {
  const home = os.homedir();
  const candidates: string[] = [];

  const configured = isAllowedEnvLogFile(customPath);
  if (configured) candidates.push(configured);
  const envPath = isAllowedEnvLogFile(process.env.LLAMA_CPP_LOG_PATH);
  if (envPath) candidates.push(envPath);

  const searchDirs = [
    path.join(home, '.serverhub', 'logs'),
    path.join(home, '.cache', 'llama.cpp'),
    path.join(workspaceRoot, 'logs'),
  ];
  for (const dir of searchDirs) {
    candidates.push(...listMatchingFilesInDir(dir, /llama.*\.(log|txt|out|err)$/i));
  }

  if (process.platform === 'darwin') {
    candidates.push(
      path.join(home, 'Library', 'Logs', 'llama-server.log'),
      path.join(home, 'Library', 'Logs', 'llama.cpp.log')
    );
  } else if (process.platform === 'linux') {
    candidates.push('/var/log/llama-server.log', '/var/log/llama.cpp.log');
  } else if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    candidates.push(path.join(localAppData, 'llama.cpp', 'server.log'));
  }

  return Array.from(new Set(candidates));
}

export interface ManagedServerDescriptor {
  id: string;
  name: string;
  runtime: string;
  command: string;
}

export async function getLocalAiLogs(options: {
  provider?: LocalAiLogsProvider;
  limit?: number;
  ollamaUrl: string;
  llamaUrl?: string;
  ollamaLogPath?: string;
  llamaCppLogPath?: string;
  workspaceRoot: string;
  managedLogs: LogEntry[];
  managedServers: ManagedServerDescriptor[];
}): Promise<LocalAiLogsResponse> {
  const provider: LocalAiLogsProvider =
    options.provider === 'ollama' || options.provider === 'llama-cpp' ? options.provider : 'all';
  const limit = clampLimit(options.limit);
  const llamaUrl = options.llamaUrl || process.env.LLAMA_CPP_URL || 'http://127.0.0.1:8080';

  const ollamaServerIds = new Set(
    options.managedServers
      .filter((s) => s.runtime === 'ollama' || /\bollama\b/i.test(`${s.name} ${s.command}`))
      .map((s) => s.id)
  );
  const llamaServerIds = new Set(
    options.managedServers
      .filter((s) => s.runtime === 'llama-cpp' || LLAMA_SERVER_RE.test(`${s.name} ${s.command}`))
      .map((s) => s.id)
  );

  const [ollamaHealth, llamaHealth] = await Promise.all([
    checkOllamaStatus(options.ollamaUrl),
    checkLlamaCppStatus(llamaUrl),
  ]);

  // --- Ollama logs ---
  const ollamaCandidates = getOllamaCandidatePaths(options.ollamaLogPath);
  let ollamaEntries: LogEntry[] = [];
  let ollamaSourceType: LocalAiLogSourceStatus['logSourceType'] = 'none';
  let ollamaLogPath: string | null = null;
  let ollamaNote: string | null = null;

  const ollamaFileCandidates = ollamaCandidates.filter(isReadableLogFile);
  for (const filePath of ollamaFileCandidates) {
    try {
      const tail = readTailLines(filePath, limit);
      if (tail.lines.length > 0) {
        ollamaEntries = linesToEntries(tail.lines, {
          serverId: 'external-ollama',
          serverName: 'Ollama',
          runtime: 'ollama',
          fallbackIso: tail.mtime,
          inferLevel: inferOllamaLevel,
        });
        ollamaSourceType = 'file';
        ollamaLogPath = filePath;
        break;
      }
      if (!ollamaLogPath) {
        ollamaLogPath = filePath;
        ollamaSourceType = 'file';
      }
    } catch {
      // Try next file
    }
  }

  if (ollamaEntries.length === 0 && process.platform === 'linux') {
    const journalLines = await readJournaldUnit('ollama', limit);
    if (journalLines && journalLines.length > 0) {
      ollamaEntries = linesToEntries(journalLines, {
        serverId: 'external-ollama',
        serverName: 'Ollama',
        runtime: 'ollama',
        fallbackIso: new Date().toISOString(),
        inferLevel: inferOllamaLevel,
      });
      ollamaSourceType = 'journalctl';
      ollamaLogPath = 'journalctl -u ollama';
    }
  }

  const managedOllamaEntries = options.managedLogs
    .filter((entry) => ollamaServerIds.has(entry.serverId) || entry.runtime === 'ollama')
    .slice(-limit);
  if (managedOllamaEntries.length > 0) {
    ollamaEntries = [...ollamaEntries, ...managedOllamaEntries];
    if (ollamaSourceType === 'none') {
      ollamaSourceType = 'managed';
      ollamaLogPath = 'Managed ServerHub process';
    }
  }

  if (ollamaEntries.length === 0) {
    ollamaNote =
      ollamaHealth.reachable
        ? 'Ollama is reachable, but no readable server.log or systemd journal entries were found. Set OLLAMA_LOG_PATH if logs are stored elsewhere.'
        : 'No Ollama log file or journal entries found. Start Ollama or set OLLAMA_LOG_PATH to your server.log file.';
  } else if (ollamaSourceType === 'file' && ollamaLogPath && managedOllamaEntries.length > 0) {
    ollamaNote = `Reading ${ollamaLogPath} + managed ServerHub logs.`;
  }

  const ollamaStatus: LocalAiLogSourceStatus = {
    id: 'ollama',
    label: 'Ollama',
    reachable: ollamaHealth.reachable,
    endpoint: ollamaHealth.url,
    models: ollamaHealth.models,
    error: ollamaHealth.error || null,
    logSourceType: ollamaSourceType,
    logPath: ollamaLogPath,
    checkedPaths: ollamaCandidates,
    lineCount: ollamaEntries.length,
    note: ollamaNote,
  };

  // --- llama.cpp logs ---
  const llamaCandidates = getLlamaCppCandidatePaths(options.workspaceRoot, options.llamaCppLogPath);
  let llamaEntries: LogEntry[] = [];
  let llamaSourceType: LocalAiLogSourceStatus['logSourceType'] = 'none';
  let llamaLogPath: string | null = null;
  let llamaNote: string | null = null;

  const llamaFileCandidates = llamaCandidates.filter(isReadableLogFile);
  for (const filePath of llamaFileCandidates) {
    try {
      const tail = readTailLines(filePath, limit);
      if (tail.lines.length > 0) {
        llamaEntries = linesToEntries(tail.lines, {
          serverId: 'external-llama-cpp',
          serverName: 'llama.cpp',
          runtime: 'llama-cpp',
          fallbackIso: tail.mtime,
          inferLevel: inferLlamaCppLevel,
        });
        llamaSourceType = 'file';
        llamaLogPath = filePath;
        break;
      }
      if (!llamaLogPath) {
        llamaLogPath = filePath;
        llamaSourceType = 'file';
      }
    } catch {
      // Try next file
    }
  }

  const managedLlamaEntries = options.managedLogs
    .filter((entry) => llamaServerIds.has(entry.serverId) || entry.runtime === 'llama-cpp')
    .slice(-limit);
  if (managedLlamaEntries.length > 0) {
    llamaEntries = [...llamaEntries, ...managedLlamaEntries];
    if (llamaSourceType === 'none') {
      llamaSourceType = 'managed';
      llamaLogPath = 'Managed ServerHub process';
    }
  }

  if (llamaEntries.length === 0) {
    llamaNote = llamaHealth.reachable
      ? 'llama-server is reachable, but no log file was found. Redirect output to ~/.serverhub/logs/llama-server.log or set LLAMA_CPP_LOG_PATH.'
      : 'No llama.cpp log file or managed llama-server process found. Save logs to ~/.serverhub/logs/llama-server.log or set LLAMA_CPP_LOG_PATH.';
  } else if (llamaSourceType === 'file' && llamaLogPath && managedLlamaEntries.length > 0) {
    llamaNote = `Reading ${llamaLogPath} + managed ServerHub logs.`;
  }

  const llamaStatus: LocalAiLogSourceStatus = {
    id: 'llama-cpp',
    label: 'llama.cpp',
    reachable: llamaHealth.reachable,
    endpoint: llamaHealth.url,
    models: llamaHealth.models,
    error: llamaHealth.error || null,
    logSourceType: llamaSourceType,
    logPath: llamaLogPath,
    checkedPaths:
      llamaCandidates.length > 0
        ? llamaCandidates
        : [
            path.join(os.homedir(), '.serverhub', 'logs', 'llama-server.log'),
            path.join(options.workspaceRoot, 'logs', 'llama-server.log'),
          ],
    lineCount: llamaEntries.length,
    note: llamaNote,
  };

  let combined: LogEntry[];
  if (provider === 'ollama') {
    combined = ollamaEntries;
  } else if (provider === 'llama-cpp') {
    combined = llamaEntries;
  } else {
    combined = [...ollamaEntries, ...llamaEntries];
  }

  combined.sort((a, b) => {
    const ta = new Date(a.timestamp).getTime();
    const tb = new Date(b.timestamp).getTime();
    if (ta !== tb) return ta - tb;
    return a.seq - b.seq;
  });

  const normalized = combined.slice(-limit).map((entry, idx) => ({
    ...entry,
    seq: idx + 1,
  }));

  return {
    provider,
    sources: {
      ollama: ollamaStatus,
      llamaCpp: llamaStatus,
    },
    logs: normalized,
    fetchedAt: new Date().toISOString(),
  };
}
