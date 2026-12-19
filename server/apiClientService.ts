import crypto from 'node:crypto';
import type express from 'express';
import type {
  ApiCollectionItem,
  ApiHistoryEntry,
  ApiKeyValueRow,
  ApiRequestDraft,
  ApiResponseData,
  HttpMethod,
  WebhookEvent,
} from '../src/shared/types';
import type { LocalStore } from './store';

const ALLOWED_METHODS = new Set<HttpMethod>(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);

function assertSafeOutboundUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid request URL: "${rawUrl}"`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are permitted.');
  }
  const host = parsed.hostname.toLowerCase();
  // Block cloud metadata endpoints and link-local addresses
  if (
    host === 'metadata.google.internal' ||
    host === 'metadata' ||
    host.startsWith('169.254.') ||
    host.startsWith('100.100.100.') ||
    host.startsWith('fe80:') ||
    host.includes('169.254.')
  ) {
    throw new Error(`Blocked restricted metadata/link-local host: ${host}`);
  }
  return parsed;
}

function buildEnvMap(store: LocalStore, scope: string): { map: Map<string, string>; secrets: string[] } {
  const map = new Map<string, string>();
  const secrets: string[] = [];
  const globals = store.listEnvVars('global');
  for (const ev of globals) {
    map.set(ev.key, ev.value);
    if (ev.isSecret && ev.value.length >= 3) secrets.push(ev.value);
  }
  if (scope && scope !== 'global') {
    const scoped = store.listEnvVars(scope);
    for (const ev of scoped) {
      map.set(ev.key, ev.value);
      if (ev.isSecret && ev.value.length >= 3) secrets.push(ev.value);
    }
  }
  return { map, secrets };
}

function interpolateString(input: string, envMap: Map<string, string>): string {
  return input.replace(/\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}/g, (match, key) => {
    return envMap.has(key) ? (envMap.get(key) ?? '') : match;
  });
}

function redactSecretsFromText(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.length >= 3) {
      out = out.split(s).join('••••••••');
    }
  }
  return out;
}

function redactDraftForHistory(draft: ApiRequestDraft, secrets: string[]): ApiRequestDraft {
  const redact = (v: string) => redactSecretsFromText(v, secrets);
  return {
    ...draft,
    url: redact(draft.url),
    params: draft.params.map((p) => ({ ...p, value: redact(p.value) })),
    headers: draft.headers.map((h) => ({ ...h, value: redact(h.value) })),
    bodyText: redact(draft.bodyText),
    auth: {
      ...draft.auth,
      bearerToken: draft.auth.bearerToken ? '••••••••' : undefined,
      basicPassword: draft.auth.basicPassword ? '••••••••' : undefined,
      apiKeyValue: draft.auth.apiKeyValue ? '••••••••' : undefined,
    },
  };
}

export async function executeApiRequest(
  draft: ApiRequestDraft,
  store: LocalStore
): Promise<{ response: ApiResponseData; historyEntry?: ApiHistoryEntry }> {
  const settings = store.getSettings().apiClient;
  const method: HttpMethod = ALLOWED_METHODS.has(draft.method) ? draft.method : 'GET';
  const { map: envMap, secrets } = buildEnvMap(store, draft.envScope || 'global');

  const rawUrl = interpolateString((draft.url || '').trim(), envMap);
  if (!rawUrl) throw new Error('Request URL is required.');
  const normalizedUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : `http://${rawUrl}`;
  let urlObj: URL;
  try {
    urlObj = assertSafeOutboundUrl(normalizedUrl);
  } catch (err) {
    throw new Error(err instanceof Error ? err.message : `Invalid URL: ${rawUrl}`);
  }
  if (!urlObj.hostname || (!urlObj.hostname.includes('.') && urlObj.hostname !== 'localhost' && !/^\d{1,3}(\.\d{1,3}){3}$/.test(urlObj.hostname) && !urlObj.hostname.startsWith('['))) {
    throw new Error(`Invalid host in URL: ${rawUrl}`);
  }

  for (const row of draft.params || []) {
    if (!row.enabled || !row.key.trim()) continue;
    urlObj.searchParams.append(
      interpolateString(row.key.trim(), envMap),
      interpolateString(row.value || '', envMap)
    );
  }

  const headers = new Headers();
  for (const row of draft.headers || []) {
    if (!row.enabled || !row.key.trim()) continue;
    headers.set(
      interpolateString(row.key.trim(), envMap),
      interpolateString(row.value || '', envMap)
    );
  }

  const auth = draft.auth || { type: 'none' };
  if (auth.type === 'bearer' && auth.bearerToken) {
    headers.set('Authorization', `Bearer ${interpolateString(auth.bearerToken, envMap)}`);
  } else if (auth.type === 'basic') {
    const user = interpolateString(auth.basicUsername || '', envMap);
    const pass = interpolateString(auth.basicPassword || '', envMap);
    const encoded = Buffer.from(`${user}:${pass}`).toString('base64');
    headers.set('Authorization', `Basic ${encoded}`);
  } else if (auth.type === 'apikey' && auth.apiKeyName && auth.apiKeyValue) {
    const keyName = interpolateString(auth.apiKeyName, envMap);
    const keyVal = interpolateString(auth.apiKeyValue, envMap);
    if (auth.apiKeyIn === 'query') {
      urlObj.searchParams.set(keyName, keyVal);
    } else {
      headers.set(keyName, keyVal);
    }
  }

  let bodyPayload: string | undefined;
  if (method !== 'GET' && method !== 'HEAD' && draft.bodyMode !== 'none') {
    bodyPayload = interpolateString(draft.bodyText || '', envMap);
    if (draft.bodyMode === 'json' && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    } else if (draft.bodyMode === 'form' && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/x-www-form-urlencoded');
    }
  }

  const timeoutMs = Math.min(60000, Math.max(1000, settings.timeoutMs || 12000));
  const maxBytes = Math.min(8 * 1024 * 1024, Math.max(16384, settings.maxResponseBytes || 2097152));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();

  try {
    const res = await fetch(urlObj.toString(), {
      method,
      headers,
      body: bodyPayload,
      redirect: settings.followRedirects ? 'follow' : 'manual',
      signal: controller.signal,
    });
    const latencyMs = Date.now() - started;

    const arrayBuf = await res.arrayBuffer();
    const rawBuf = Buffer.from(arrayBuf);
    const sizeBytes = rawBuf.byteLength;
    const truncatedBuf = rawBuf.subarray(0, maxBytes);
    let bodyText = truncatedBuf.toString('utf8');
    if (sizeBytes > maxBytes) {
      bodyText += `\n\n[Truncated at ${maxBytes} bytes of ${sizeBytes} total bytes]`;
    }

    const resHeaders: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      resHeaders[k] = v;
    });

    let isJson = false;
    try {
      const parsed = JSON.parse(bodyText);
      bodyText = JSON.stringify(parsed, null, 2);
      isJson = true;
    } catch {
      isJson = false;
    }

    const response: ApiResponseData = {
      ok: res.ok,
      status: res.status,
      statusText: res.statusText || (res.ok ? 'OK' : 'Error'),
      latencyMs,
      sizeBytes,
      headers: resHeaders,
      body: bodyText,
      isJson,
      resolvedUrl: urlObj.toString(),
    };

    let historyEntry: ApiHistoryEntry | undefined;
    if (settings.saveHistory) {
      const snapshot = settings.redactSecretsInHistory ? redactDraftForHistory(draft, secrets) : draft;
      historyEntry = {
        id: crypto.randomUUID(),
        method,
        url: settings.redactSecretsInHistory ? redactSecretsFromText(urlObj.toString(), secrets) : urlObj.toString(),
        status: res.status,
        latencyMs,
        sizeBytes,
        requestSnapshot: snapshot,
        createdAt: new Date().toISOString(),
      };
      store.addApiHistory(historyEntry);
    }

    return { response, historyEntry };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Outbound HTTP request failed';
    throw new Error(msg.includes('aborted') ? `Request timed out after ${timeoutMs} ms` : msg);
  } finally {
    clearTimeout(timer);
  }
}

function tokenizeCurl(input: string): string[] {
  const cleaned = input.replace(/\\\r?\n/g, ' ').trim();
  const tokens: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  let escape = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (escape) {
      cur += ch;
      escape = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escape = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur);
        cur = '';
      }
      continue;
    }
    cur += ch;
  }
  if (cur) tokens.push(cur);
  return tokens;
}

export function parseCurlCommand(rawCurl: string): ApiRequestDraft {
  const tokens = tokenizeCurl(rawCurl);
  if (tokens.length === 0) throw new Error('cURL command is empty.');

  let method: HttpMethod | null = null;
  let url = '';
  const headers: ApiKeyValueRow[] = [];
  let bodyParts: string[] = [];
  let auth: ApiRequestDraft['auth'] = { type: 'none' };

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (i === 0 && tok.toLowerCase() === 'curl') continue;

    if ((tok === '-X' || tok === '--request') && tokens[i + 1]) {
      const m = tokens[++i].toUpperCase() as HttpMethod;
      if (ALLOWED_METHODS.has(m)) method = m;
    } else if ((tok === '-H' || tok === '--header') && tokens[i + 1]) {
      const h = tokens[++i];
      const colon = h.indexOf(':');
      if (colon > 0) {
        const k = h.slice(0, colon).trim();
        const v = h.slice(colon + 1).trim();
        if (k.toLowerCase() === 'authorization' && v.toLowerCase().startsWith('bearer ')) {
          auth = { type: 'bearer', bearerToken: v.slice(7).trim() };
        } else {
          headers.push({ id: crypto.randomUUID(), key: k, value: v, enabled: true });
        }
      }
    } else if ((tok === '-d' || tok === '--data' || tok === '--data-raw' || tok === '--data-binary') && tokens[i + 1]) {
      bodyParts.push(tokens[++i]);
    } else if ((tok === '-u' || tok === '--user') && tokens[i + 1]) {
      const [u, p = ''] = tokens[++i].split(':');
      auth = { type: 'basic', basicUsername: u, basicPassword: p };
    } else if (!tok.startsWith('-') && /^https?:\/\//i.test(tok)) {
      url = tok;
    } else if (!tok.startsWith('-') && !url && (tok.includes('localhost') || tok.includes('.'))) {
      url = `http://${tok}`;
    }
  }

  if (!url) throw new Error('Could not find an HTTP/HTTPS URL in the cURL command.');

  const bodyText = bodyParts.join('&');
  const resolvedMethod: HttpMethod = method || (bodyText ? 'POST' : 'GET');
  let bodyMode: ApiRequestDraft['bodyMode'] = 'none';
  if (bodyText) {
    try {
      JSON.parse(bodyText);
      bodyMode = 'json';
    } catch {
      bodyMode = headers.some((h) => h.key.toLowerCase() === 'content-type' && h.value.includes('x-www-form-urlencoded'))
        ? 'form'
        : 'raw';
    }
  }

  let parsedName = 'Imported cURL';
  try {
    const u = new URL(url);
    parsedName = `${resolvedMethod} ${u.pathname || '/'}`;
  } catch {
    // keep default
  }

  return {
    name: parsedName,
    method: resolvedMethod,
    url,
    params: [],
    headers,
    bodyMode,
    bodyText,
    auth,
    envScope: 'global',
  };
}

export function parseOpenApiSpec(rawJson: string): ApiCollectionItem[] {
  let spec: Record<string, unknown>;
  try {
    spec = JSON.parse(rawJson) as Record<string, unknown>;
  } catch {
    throw new Error('OpenAPI specification must be valid JSON.');
  }

  const paths = spec.paths as Record<string, Record<string, Record<string, unknown>>> | undefined;
  if (!paths || typeof paths !== 'object') {
    throw new Error('OpenAPI JSON must include a "paths" object.');
  }

  const servers = Array.isArray(spec.servers) ? (spec.servers as Array<{ url?: string }>) : [];
  const baseUrl = (servers[0]?.url || 'http://127.0.0.1:3000').replace(/\/+$/, '');
  const infoTitle = ((spec.info as { title?: string } | undefined)?.title || 'OpenAPI').trim();
  const now = new Date().toISOString();
  const items: ApiCollectionItem[] = [];

  for (const [routePath, methodsObj] of Object.entries(paths)) {
    if (!methodsObj || typeof methodsObj !== 'object') continue;
    for (const [rawMethod, op] of Object.entries(methodsObj)) {
      const upper = rawMethod.toUpperCase() as HttpMethod;
      if (!ALLOWED_METHODS.has(upper)) continue;
      const opObj = (op || {}) as { summary?: string; operationId?: string; tags?: string[] };
      const name = (opObj.summary || opObj.operationId || `${upper} ${routePath}`).trim();
      const folder = opObj.tags?.[0] || infoTitle;
      const hasBody = upper === 'POST' || upper === 'PUT' || upper === 'PATCH';

      items.push({
        id: crypto.randomUUID(),
        folder,
        name,
        method: upper,
        url: `${baseUrl}${routePath.startsWith('/') ? routePath : `/${routePath}`}`,
        params: [],
        headers: [],
        bodyMode: hasBody ? 'json' : 'none',
        bodyText: hasBody ? '{\n  \n}' : '',
        auth: { type: 'none' },
        envScope: 'global',
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  if (items.length === 0) {
    throw new Error('No supported HTTP operations were found in OpenAPI paths.');
  }
  return items.slice(0, 60);
}

export function buildWebhookEvent(req: express.Request, channel: string, rawBody: string): WebhookEvent {
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers)) {
    headers[k] = Array.isArray(v) ? v.join(', ') : String(v ?? '');
  }
  const query: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.query)) {
    query[k] = Array.isArray(v) ? v.map(String).join(', ') : String(v ?? '');
  }

  let formattedBody = rawBody.slice(0, 256_000);
  try {
    if (formattedBody.trim()) {
      formattedBody = JSON.stringify(JSON.parse(formattedBody), null, 2);
    }
  } catch {
    // keep raw payload
  }

  return {
    id: crypto.randomUUID(),
    channel: channel || 'default',
    method: req.method,
    path: req.originalUrl || req.path,
    headers,
    query,
    body: formattedBody,
    contentType: String(req.headers['content-type'] || 'text/plain'),
    remoteIp: req.ip || req.socket.remoteAddress || '127.0.0.1',
    receivedAt: new Date().toISOString(),
  };
}
