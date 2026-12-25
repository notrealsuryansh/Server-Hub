import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { RemoteAgentSnapshot } from '../src/shared/types';

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  '169.254.170.2',
  'metadata.google.internal',
  'metadata.goog',
  'fd00:ec2::254',
]);

const MAX_AGENT_RESPONSE_BYTES = 1024 * 1024; // 1 MB cap

export function validateRemoteHost(host: string, port: number): { ok: boolean; error?: string } {
  const cleanHost = host.trim().toLowerCase();
  if (!cleanHost || cleanHost.length > 253 || /[\s/\\;|&$`]/.test(cleanHost)) {
    return { ok: false, error: 'Invalid hostname or IP address.' };
  }
  if (BLOCKED_METADATA_HOSTS.has(cleanHost) || cleanHost.startsWith('169.254.')) {
    return { ok: false, error: 'Blocked metadata or link-local address.' };
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: 'Port must be an integer between 1 and 65535.' };
  }
  return { ok: true };
}

export function validateAgentUrl(rawUrl: string): { ok: boolean; url?: URL; normalized?: string; error?: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { ok: false, error: 'Agent URL is required.' };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid agent URL (use http://host:9109 or https://host:9109).' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Agent URL must use http:// or https://.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Do not embed credentials inside the agent URL.' };
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const port = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80;
  const hostCheck = validateRemoteHost(host, port);
  if (!hostCheck.ok) return { ok: false, error: hostCheck.error };

  const normalized = `${parsed.protocol}//${parsed.host}`;
  return { ok: true, url: parsed, normalized };
}

async function readBoundedJson(res: Response): Promise<unknown> {
  const reader = res.body?.getReader();
  if (!reader) return res.json();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > MAX_AGENT_RESPONSE_BYTES) {
        reader.cancel().catch(() => {});
        throw new Error('Agent response exceeded 1 MB limit.');
      }
      chunks.push(value);
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(merged));
}

export async function probeRemoteTcp(
  host: string,
  port: number,
  timeoutMs = 3500
): Promise<{ status: 'online' | 'offline'; latencyMs: number | null; error?: string }> {
  const valid = validateRemoteHost(host, port);
  if (!valid.ok) {
    return { status: 'offline', latencyMs: null, error: valid.error };
  }

  const started = Date.now();
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: host.trim(), port });
    let settled = false;

    const finish = (status: 'online' | 'offline', error?: string) => {
      if (settled) return;
      settled = true;
      const latencyMs = status === 'online' ? Math.max(1, Date.now() - started) : null;
      socket.destroy();
      resolve({ status, latencyMs, error });
    };

    socket.setTimeout(timeoutMs);
    socket.on('connect', () => finish('online'));
    socket.on('timeout', () => finish('offline', 'Connection timed out'));
    socket.on('error', (err) => finish('offline', err.message));
  });
}

export async function fetchAgentHealth(
  agentUrl: string,
  timeoutMs = 4000
): Promise<{
  status: 'online' | 'offline';
  latencyMs: number | null;
  version?: string;
  runtime?: string;
  rssBytes?: number;
  os?: string;
  error?: string;
}> {
  const valid = validateAgentUrl(agentUrl);
  if (!valid.ok || !valid.normalized) {
    return { status: 'offline', latencyMs: null, error: valid.error || 'Invalid agent URL.' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  try {
    const res = await fetch(`${valid.normalized}/health`, {
      method: 'GET',
      redirect: 'error',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    const latencyMs = Math.max(1, Date.now() - started);
    if (!res.ok) {
      return { status: 'offline', latencyMs, error: `Agent returned HTTP ${res.status}` };
    }
    const data = (await readBoundedJson(res)) as {
      ok?: boolean;
      version?: string;
      os?: string;
      agent?: { version?: string; runtime?: string; rssBytes?: number };
    };
    return {
      status: 'online',
      latencyMs,
      version: data.agent?.version || data.version || '1.0.0',
      runtime: data.agent?.runtime || 'c-native',
      rssBytes: typeof data.agent?.rssBytes === 'number' ? data.agent.rssBytes : undefined,
      os: data.os,
    };
  } catch (err) {
    const message =
      err instanceof Error
        ? err.name === 'AbortError'
          ? 'Agent connection timed out'
          : err.message
        : 'Unable to reach agent';
    return { status: 'offline', latencyMs: null, error: message };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchAgentSnapshot(
  agentUrl: string,
  token: string,
  timeoutMs = 5000
): Promise<{ ok: boolean; snapshot?: RemoteAgentSnapshot; latencyMs: number | null; error?: string; statusCode?: number }> {
  const valid = validateAgentUrl(agentUrl);
  if (!valid.ok || !valid.normalized) {
    return { ok: false, latencyMs: null, error: valid.error || 'Invalid agent URL.', statusCode: 400 };
  }
  if (!token || !token.trim()) {
    return { ok: false, latencyMs: null, error: 'Agent token is missing for this remote server.', statusCode: 401 };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  try {
    const res = await fetch(`${valid.normalized}/v1/snapshot`, {
      method: 'GET',
      redirect: 'error',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token.trim()}`,
      },
    });
    const latencyMs = Math.max(1, Date.now() - started);
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        latencyMs,
        statusCode: res.status,
        error: 'Agent rejected the Bearer token. Verify the token matches the server.',
      };
    }
    if (!res.ok) {
      return { ok: false, latencyMs, statusCode: res.status, error: `Agent returned HTTP ${res.status}` };
    }
    const snapshot = (await readBoundedJson(res)) as RemoteAgentSnapshot;
    if (!snapshot || typeof snapshot !== 'object' || !snapshot.memory || !snapshot.cpu) {
      return { ok: false, latencyMs, statusCode: 502, error: 'Unexpected response payload from agent.' };
    }
    return { ok: true, snapshot: { ...snapshot, latencyMs }, latencyMs };
  } catch (err) {
    const message =
      err instanceof Error
        ? err.name === 'AbortError'
          ? 'Agent snapshot timed out'
          : err.message
        : 'Unable to reach agent';
    return { ok: false, latencyMs: null, statusCode: 502, error: message };
  } finally {
    clearTimeout(timer);
  }
}

const SAFE_SSH_HOST_RE = /^[a-zA-Z0-9._:\-[\]]+$/;
const SAFE_SSH_USER_RE = /^[a-zA-Z0-9._\-]+$/;
const SAFE_SSH_KEY_RE = /^[a-zA-Z0-9._\-/\\~]+$/;

export function validateSshParams(params: {
  host: string;
  port: number;
  username: string;
  keyPath?: string;
}): { ok: true; host: string; port: number; username: string; keyPath: string } | { ok: false; error: string } {
  const host = String(params.host || '').trim();
  const username = String(params.username || '').trim();
  const keyPath = String(params.keyPath || '').trim();
  const port = Number(params.port);

  const hostCheck = validateRemoteHost(host, port);
  if (!hostCheck.ok) return { ok: false, error: hostCheck.error || 'Invalid host or port.' };
  if (!SAFE_SSH_HOST_RE.test(host) || host.startsWith('-')) {
    return { ok: false, error: 'Hostname contains invalid characters.' };
  }
  if (!username || !SAFE_SSH_USER_RE.test(username) || username.startsWith('-')) {
    return { ok: false, error: 'Invalid SSH username.' };
  }
  if (keyPath && (!SAFE_SSH_KEY_RE.test(keyPath) || keyPath.startsWith('-'))) {
    return { ok: false, error: 'Identity key path contains invalid characters.' };
  }
  return { ok: true, host, port, username, keyPath };
}

export function resolveSafeKeyPath(rawKeyPath: string): {
  status: 'found' | 'missing' | 'not-provided' | 'blocked';
  resolvedPath?: string;
} {
  const trimmed = rawKeyPath.trim();
  if (!trimmed) return { status: 'not-provided' };

  const homeDir = path.resolve(os.homedir());
  const expanded =
    trimmed === '~'
      ? homeDir
      : trimmed.startsWith('~/') || trimmed.startsWith('~\\')
        ? path.join(homeDir, trimmed.slice(2))
        : trimmed;
  const resolved = path.resolve(expanded);

  // Confine key path checks strictly inside user's home directory
  if (!resolved.startsWith(homeDir + path.sep)) {
    return { status: 'blocked' };
  }
  try {
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) return { status: 'missing' };
    return { status: 'found', resolvedPath: resolved };
  } catch {
    return { status: 'missing' };
  }
}

export async function probeSshBanner(
  host: string,
  port: number,
  timeoutMs = 3500
): Promise<{ reachable: boolean; latencyMs: number | null; banner?: string; error?: string }> {
  const started = Date.now();
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: host.trim(), port });
    let settled = false;
    let banner = '';

    const finish = (reachable: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      const latencyMs = reachable ? Math.max(1, Date.now() - started) : null;
      socket.destroy();
      const cleanBanner = banner
        .replace(/[^\x20-\x7E]/g, '')
        .trim()
        .slice(0, 120);
      resolve({ reachable, latencyMs, banner: cleanBanner || undefined, error });
    };

    socket.setTimeout(timeoutMs);
    socket.on('connect', () => {
      const waitTimer = setTimeout(() => finish(true), 600);
      socket.once('data', (chunk) => {
        clearTimeout(waitTimer);
        banner = chunk.toString('utf8', 0, Math.min(chunk.length, 160)).split(/\r?\n/)[0] || '';
        finish(true);
      });
    });
    socket.on('timeout', () => finish(false, 'Connection timed out'));
    socket.on('error', (err) => finish(false, err.message));
  });
}

function runBatchSshAuthCheck(params: {
  host: string;
  port: number;
  username: string;
  resolvedKeyPath?: string;
  timeoutMs: number;
}): Promise<{ available: boolean; authenticated: boolean; message: string }> {
  const args = [
    '-o',
    'BatchMode=yes',
    '-o',
    'StrictHostKeyChecking=accept-new',
    '-o',
    `ConnectTimeout=${Math.max(2, Math.min(8, Math.ceil(params.timeoutMs / 1000)))}`,
    '-o',
    'NumberOfPasswordPrompts=0',
    '-p',
    String(params.port),
  ];
  if (params.resolvedKeyPath) {
    args.push('-i', params.resolvedKeyPath);
  }
  args.push(`${params.username}@${params.host}`, 'exit');

  return new Promise((resolve) => {
    let stderr = '';
    let settled = false;
    let child: ReturnType<typeof spawn>;

    const done = (result: { available: boolean; authenticated: boolean; message: string }) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    try {
      child = spawn('ssh', args, { shell: false, stdio: ['ignore', 'ignore', 'pipe'] });
    } catch {
      done({ available: false, authenticated: false, message: 'SSH client binary not available on host.' });
      return;
    }

    const killTimer = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      done({ available: true, authenticated: false, message: 'SSH authentication check timed out.' });
    }, Math.max(4000, params.timeoutMs + 1500));

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 1024) {
        stderr += chunk.toString('utf8');
      }
    });

    child.on('error', (err: NodeJS.ErrnoException) => {
      clearTimeout(killTimer);
      if (err.code === 'ENOENT') {
        done({ available: false, authenticated: false, message: 'OpenSSH client is not installed on this host.' });
      } else {
        done({ available: false, authenticated: false, message: err.message });
      }
    });

    child.on('close', (code) => {
      clearTimeout(killTimer);
      if (code === 0) {
        done({ available: true, authenticated: true, message: 'SSH credentials verified (non-interactive auth succeeded).' });
        return;
      }
      const cleanErr = stderr
        .replace(/[^\x20-\x7E\n]/g, '')
        .trim()
        .split(/\r?\n/)
        .slice(-2)
        .join(' ')
        .slice(0, 220);
      done({
        available: true,
        authenticated: false,
        message: cleanErr || `SSH authentication rejected (exit code ${code ?? 'unknown'}).`,
      });
    });
  });
}

export async function verifySshCredentials(params: {
  host: string;
  port: number;
  username: string;
  keyPath?: string;
  timeoutMs?: number;
}): Promise<{
  ok: boolean;
  reachable: boolean;
  authenticated: boolean;
  authMethod: 'key' | 'agent' | 'tcp-only';
  latencyMs: number | null;
  keyStatus: 'found' | 'missing' | 'not-provided' | 'blocked';
  banner?: string;
  error?: string;
}> {
  const timeoutMs = params.timeoutMs ?? 4000;
  const validated = validateSshParams(params);
  if (!validated.ok) {
    return {
      ok: false,
      reachable: false,
      authenticated: false,
      authMethod: 'tcp-only',
      latencyMs: null,
      keyStatus: 'not-provided',
      error: validated.error,
    };
  }

  const keyInfo = resolveSafeKeyPath(validated.keyPath);
  const bannerProbe = await probeSshBanner(validated.host, validated.port, timeoutMs);
  if (!bannerProbe.reachable) {
    return {
      ok: false,
      reachable: false,
      authenticated: false,
      authMethod: keyInfo.status === 'found' ? 'key' : 'tcp-only',
      latencyMs: null,
      keyStatus: keyInfo.status,
      error: bannerProbe.error || 'Host is unreachable on the specified SSH port.',
    };
  }

  const authMethod: 'key' | 'agent' | 'tcp-only' =
    keyInfo.status === 'found' ? 'key' : validated.keyPath ? 'tcp-only' : 'agent';

  if (keyInfo.status === 'blocked') {
    return {
      ok: false,
      reachable: true,
      authenticated: false,
      authMethod: 'tcp-only',
      latencyMs: bannerProbe.latencyMs,
      keyStatus: 'blocked',
      banner: bannerProbe.banner,
      error: 'Identity key path must be located inside your home directory.',
    };
  }

  const authCheck = await runBatchSshAuthCheck({
    host: validated.host,
    port: validated.port,
    username: validated.username,
    resolvedKeyPath: keyInfo.resolvedPath,
    timeoutMs,
  });

  if (!authCheck.available) {
    return {
      ok: true,
      reachable: true,
      authenticated: false,
      authMethod: 'tcp-only',
      latencyMs: bannerProbe.latencyMs,
      keyStatus: keyInfo.status,
      banner: bannerProbe.banner,
      error: `${authCheck.message} Port is reachable.`,
    };
  }

  return {
    ok: authCheck.authenticated,
    reachable: true,
    authenticated: authCheck.authenticated,
    authMethod,
    latencyMs: bannerProbe.latencyMs,
    keyStatus: keyInfo.status,
    banner: bannerProbe.banner,
    error: authCheck.authenticated ? undefined : authCheck.message,
  };
}
