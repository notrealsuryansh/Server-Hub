import type { LogEntry } from '../src/shared/types';

function validateOllamaEndpoint(rawUrl: string): string {
  const parsed = new URL(rawUrl || 'http://127.0.0.1:11434');
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Ollama URL must use http or https protocol.');
  }
  if (parsed.hostname === '169.254.169.254' || parsed.hostname.startsWith('169.254.')) {
    throw new Error('Restricted metadata address is not allowed.');
  }
  return parsed.toString().replace(/\/+$/, '');
}

export interface OllamaStatus {
  reachable: boolean;
  url: string;
  models: string[];
  error?: string;
}

export async function checkOllamaStatus(rawUrl: string): Promise<OllamaStatus> {
  let baseUrl = 'http://127.0.0.1:11434';
  try {
    baseUrl = validateOllamaEndpoint(rawUrl);
  } catch (err) {
    return {
      reachable: false,
      url: rawUrl,
      models: [],
      error: err instanceof Error ? err.message : 'Invalid Ollama URL',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    const res = await fetch(`${baseUrl}/api/tags`, { signal: controller.signal });
    if (!res.ok) {
      return { reachable: false, url: baseUrl, models: [], error: `HTTP ${res.status}` };
    }
    const json = (await res.json()) as { models?: Array<{ name?: string }> };
    const models = Array.isArray(json.models)
      ? json.models.map((m) => String(m.name || '')).filter(Boolean)
      : [];
    return { reachable: true, url: baseUrl, models };
  } catch {
    return {
      reachable: false,
      url: baseUrl,
      models: [],
      error: `Ollama daemon not responding at ${baseUrl}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export interface OllamaUnloadResult {
  ok: boolean;
  url: string;
  unloaded: string[];
  failed: Array<{ model: string; error: string }>;
  error?: string;
}

export async function unloadOllamaModels(input: {
  ollamaUrl: string;
  model?: string;
  all?: boolean;
}): Promise<OllamaUnloadResult> {
  let baseUrl = 'http://127.0.0.1:11434';
  try {
    baseUrl = validateOllamaEndpoint(input.ollamaUrl);
  } catch (err) {
    return {
      ok: false,
      url: input.ollamaUrl,
      unloaded: [],
      failed: [],
      error: err instanceof Error ? err.message : 'Invalid Ollama URL',
    };
  }

  let targets: string[] = [];
  if (input.all) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    try {
      const res = await fetch(`${baseUrl}/api/ps`, { signal: controller.signal });
      if (!res.ok) {
        return {
          ok: false,
          url: baseUrl,
          unloaded: [],
          failed: [],
          error: `Ollama /api/ps returned HTTP ${res.status}`,
        };
      }
      const json = (await res.json()) as { models?: Array<{ name?: string; model?: string }> };
      targets = Array.isArray(json.models)
        ? json.models.map((m) => String(m.name || m.model || '').trim()).filter(Boolean)
        : [];
    } catch {
      return {
        ok: false,
        url: baseUrl,
        unloaded: [],
        failed: [],
        error: `Ollama daemon not responding at ${baseUrl}`,
      };
    } finally {
      clearTimeout(timer);
    }

    if (targets.length === 0) {
      return { ok: true, url: baseUrl, unloaded: [], failed: [] };
    }
  } else {
    const trimmed = String(input.model || '').trim();
    if (!trimmed || trimmed.length > 180) {
      return {
        ok: false,
        url: baseUrl,
        unloaded: [],
        failed: [],
        error: 'A valid model name is required.',
      };
    }
    targets = [trimmed];
  }

  const unloaded: string[] = [];
  const failed: Array<{ model: string; error: string }> = [];

  for (const model of targets) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(`${baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          keep_alive: 0,
          stream: false,
        }),
      });
      if (!res.ok) {
        failed.push({ model, error: `HTTP ${res.status}` });
      } else {
        unloaded.push(model);
      }
    } catch (err) {
      failed.push({
        model,
        error: err instanceof Error ? err.message : 'Request failed',
      });
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    ok: failed.length === 0,
    url: baseUrl,
    unloaded,
    failed,
    error: failed.length > 0 ? failed[0].error : undefined,
  };
}

export function buildDeterministicLogDiagnostics(logs: LogEntry[]) {
  const errors = logs.filter((l) => l.level === 'ERROR');
  const warnings = logs.filter((l) => l.level === 'WARN');
  const byServer = new Map<string, { errors: number; warnings: number; lastError?: string }>();

  for (const entry of logs) {
    const cur = byServer.get(entry.serverName) || { errors: 0, warnings: 0 };
    if (entry.level === 'ERROR') {
      cur.errors += 1;
      cur.lastError = entry.message;
    } else if (entry.level === 'WARN') {
      cur.warnings += 1;
    }
    byServer.set(entry.serverName, cur);
  }

  const hints: string[] = [];
  const joined = errors.map((e) => e.message).join('\n');
  if (/EADDRINUSE|address already in use/i.test(joined)) {
    hints.push('Port conflict detected (EADDRINUSE). Inspect Ports view or reassign one server port.');
  }
  if (/ECONNREFUSED/i.test(joined)) {
    hints.push('Connection refused (ECONNREFUSED). Verify dependent database/cache services started before the consumer.');
  }
  if (/ENOENT|command not found|not found/i.test(joined)) {
    hints.push('Missing binary or file path (ENOENT). Verify runtime installation and working directory.');
  }
  if (/OutOfMemory|heap out of memory|ENOMEM/i.test(joined)) {
    hints.push('Memory pressure detected. Increase server RAM limit or reduce worker concurrency.');
  }

  return {
    totalAnalyzed: logs.length,
    errorCount: errors.length,
    warningCount: warnings.length,
    affectedServers: Array.from(byServer.entries())
      .filter(([, stats]) => stats.errors > 0 || stats.warnings > 0)
      .map(([serverName, stats]) => ({ serverName, ...stats })),
    hints,
  };
}

export async function analyzeLogsWithOllama(input: {
  ollamaUrl: string;
  model: string;
  mode: 'errors' | 'stacktrace' | 'summary';
  logs: LogEntry[];
}) {
  const deterministic = buildDeterministicLogDiagnostics(input.logs);
  const status = await checkOllamaStatus(input.ollamaUrl);

  if (!status.reachable) {
    return {
      source: 'deterministic' as const,
      ollamaReachable: false,
      ollamaError: status.error,
      modelUsed: null,
      deterministic,
      analysis: null,
    };
  }

  const selectedModel =
    input.model && status.models.includes(input.model)
      ? input.model
      : status.models[0] || input.model || 'llama3.2';

  const excerpt = input.logs
    .slice(-80)
    .map((l) => `[${l.timestamp}] [${l.serverName}] [${l.level}] ${l.message}`)
    .join('\n');

  const instruction =
    input.mode === 'stacktrace'
      ? 'Analyze the stack traces and failures below. Identify root cause, exact failing module/port/runtime, and concrete fixes.'
      : input.mode === 'summary'
      ? 'Summarize recent server operational health, key warnings, errors, and stability trends concisely.'
      : 'Explain the errors in these server logs and list prioritized troubleshooting steps.';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(`${status.url}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: selectedModel,
        prompt: `${instruction}\n\nLogs:\n${excerpt}`,
        stream: false,
      }),
    });
    if (!res.ok) {
      return {
        source: 'deterministic' as const,
        ollamaReachable: true,
        ollamaError: `Ollama returned HTTP ${res.status}`,
        modelUsed: selectedModel,
        deterministic,
        analysis: null,
      };
    }
    const json = (await res.json()) as { response?: string };
    return {
      source: 'ollama' as const,
      ollamaReachable: true,
      modelUsed: selectedModel,
      deterministic,
      analysis: json.response || '',
    };
  } catch (err) {
    return {
      source: 'deterministic' as const,
      ollamaReachable: false,
      ollamaError: err instanceof Error ? err.message : 'Ollama request timed out',
      modelUsed: selectedModel,
      deterministic,
      analysis: null,
    };
  } finally {
    clearTimeout(timer);
  }
}
