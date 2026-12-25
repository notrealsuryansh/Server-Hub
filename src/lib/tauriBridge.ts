import { GlassMaterialVariant, isGlassSupported, setLiquidGlassEffect } from 'tauri-plugin-liquid-glass-api';
import { apiUrl } from './apiBase';

export interface TauriRuntimeInfo {
  runtime: 'tauri-v2' | 'web-express';
  isTauri: boolean;
  os: string;
  arch: string;
  appVersion: string;
  windowLabel: string;
  ipcAvailable: boolean;
  nativeGlassSupported: boolean;
  lastCheckedAt: string;
}

export interface BridgeDiagnosticEntry {
  id: string;
  timestamp: string;
  command: string;
  transport: 'tauri-ipc' | 'web-fallback';
  ok: boolean;
  latencyMs: number;
  detail: string;
}

interface TauriInternals {
  invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

interface GlobalWithTauri {
  __TAURI_INTERNALS__?: TauriInternals;
  __TAURI__?: {
    core?: {
      invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
    };
  };
}

const diagnosticLog: BridgeDiagnosticEntry[] = [];
let preferNativeBridge = true;

export function setPreferNativeTauriBridge(enabled: boolean) {
  preferNativeBridge = enabled;
}

export function getPreferNativeTauriBridge(): boolean {
  return preferNativeBridge;
}

function recordDiagnostic(entry: Omit<BridgeDiagnosticEntry, 'id' | 'timestamp'>) {
  diagnosticLog.unshift({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    ...entry,
  });
  if (diagnosticLog.length > 40) {
    diagnosticLog.length = 40;
  }
}

export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const g = window as unknown as GlobalWithTauri;
  return Boolean(g.__TAURI_INTERNALS__?.invoke || g.__TAURI__?.core?.invoke);
}

export async function invokeTauriCommand<T = unknown>(
  command: string,
  args: Record<string, unknown> = {},
  fallback?: () => Promise<T> | T
): Promise<{ ok: boolean; transport: 'tauri-ipc' | 'web-fallback'; data?: T; error?: string; latencyMs: number }> {
  const started = performance.now();
  const g = typeof window !== 'undefined' ? (window as unknown as GlobalWithTauri) : undefined;
  const invoker = preferNativeBridge ? g?.__TAURI_INTERNALS__?.invoke || g?.__TAURI__?.core?.invoke : undefined;

  if (invoker) {
    try {
      const data = await invoker<T>(command, args);
      const latencyMs = Math.round(performance.now() - started);
      recordDiagnostic({
        command,
        transport: 'tauri-ipc',
        ok: true,
        latencyMs,
        detail: 'Executed via native Tauri v2 IPC',
      });
      return { ok: true, transport: 'tauri-ipc', data, latencyMs };
    } catch (err) {
      const latencyMs = Math.round(performance.now() - started);
      const msg = err instanceof Error ? err.message : 'Tauri IPC error';
      recordDiagnostic({
        command,
        transport: 'tauri-ipc',
        ok: false,
        latencyMs,
        detail: msg,
      });
      return { ok: false, transport: 'tauri-ipc', error: msg, latencyMs };
    }
  }

  try {
    const data = fallback ? await fallback() : undefined;
    const latencyMs = Math.round(performance.now() - started);
    recordDiagnostic({
      command,
      transport: 'web-fallback',
      ok: true,
      latencyMs,
      detail: 'Executed via Browser / Express bridge',
    });
    return { ok: true, transport: 'web-fallback', data, latencyMs };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - started);
    const msg = err instanceof Error ? err.message : 'Fallback execution failed';
    recordDiagnostic({
      command,
      transport: 'web-fallback',
      ok: false,
      latencyMs,
      detail: msg,
    });
    return { ok: false, transport: 'web-fallback', error: msg, latencyMs };
  }
}

export async function getDesktopBridgeInfo(): Promise<TauriRuntimeInfo> {
  if (isTauriRuntime()) {
    const res = await invokeTauriCommand<{
      runtime: 'tauri-v2';
      os: string;
      arch: string;
      app_version: string;
      window_label: string;
      native_glass_supported?: boolean;
    }>('get_tauri_runtime_info');

    if (res.ok && res.data) {
      return {
        runtime: 'tauri-v2',
        isTauri: true,
        os: res.data.os,
        arch: res.data.arch,
        appVersion: res.data.app_version,
        windowLabel: res.data.window_label,
        ipcAvailable: true,
        nativeGlassSupported: Boolean(res.data.native_glass_supported),
        lastCheckedAt: new Date().toISOString(),
      };
    }
  }

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const os = ua.includes('Mac')
    ? 'macos'
    : ua.includes('Win')
    ? 'windows'
    : ua.includes('Linux')
    ? 'linux'
    : 'browser';

  return {
    runtime: 'web-express',
    isTauri: false,
    os,
    arch: typeof navigator !== 'undefined' ? navigator.platform || 'web' : 'web',
    appVersion: __APP_VERSION__,
    windowLabel: 'browser-tab',
    ipcAvailable: false,
    nativeGlassSupported: false,
    lastCheckedAt: new Date().toISOString(),
  };
}

export async function pingDesktopBridge(): Promise<{
  ok: boolean;
  transport: 'tauri-ipc' | 'web-fallback';
  latencyMs: number;
  detail: string;
}> {
  const res = await invokeTauriCommand<Record<string, unknown>>(
    'ping_native_bridge',
    {},
    async () => {
      const r = await fetch(apiUrl('/api/metrics'));
      if (!r.ok) throw new Error(`Express bridge responded ${r.status}`);
      return { ok: true, bridge: 'express-sse' };
    }
  );
  return {
    ok: res.ok,
    transport: res.transport,
    latencyMs: res.latencyMs,
    detail: res.ok
      ? res.transport === 'tauri-ipc'
        ? 'Native Rust Tauri v2 IPC responded cleanly'
        : 'Web Express + SSE bridge responded cleanly'
      : res.error || 'Bridge ping failed',
  };
}

export async function nativeWindowMinimize(onWebFallback: () => void) {
  await invokeTauriCommand('window_minimize', {}, () => {
    onWebFallback();
  });
}

export async function nativeWindowToggleMaximize(onWebFallback: () => void) {
  await invokeTauriCommand('window_toggle_maximize', {}, () => {
    onWebFallback();
  });
}

export async function nativeWindowToggleFullscreen(onWebFallback: () => void) {
  await invokeTauriCommand('window_toggle_fullscreen', {}, () => {
    onWebFallback();
  });
}

export async function nativeWindowCloseOrHide(hideToTray: boolean, onWebFallback: () => void) {
  await invokeTauriCommand(
    'window_close_or_hide',
    { hideToTray },
    () => {
      onWebFallback();
    }
  );
}

export async function nativeShowMainWindow() {
  if (!isTauriRuntime()) return;
  await invokeTauriCommand('show_main_window');
}

let lastAppliedNativeGlassKey: string | null = null;

export async function syncNativeLiquidGlass({
  enabled,
  theme = 'true-black',
}: {
  enabled: boolean;
  theme?: 'true-black' | 'dark' | 'light';
}): Promise<boolean> {
  if (typeof document === 'undefined') return false;

  if (!isTauriRuntime()) {
    lastAppliedNativeGlassKey = null;
    document.documentElement.removeAttribute('data-native-glass');
    return false;
  }

  const nextKey = `${enabled}:${theme}`;
  if (lastAppliedNativeGlassKey === nextKey) {
    return enabled;
  }

  const started = performance.now();
  try {
    const supported = await isGlassSupported();
    if (!supported) {
      lastAppliedNativeGlassKey = `false:${theme}`;
      document.documentElement.removeAttribute('data-native-glass');
      return false;
    }

    if (!enabled) {
      await setLiquidGlassEffect({ enabled: false });
      lastAppliedNativeGlassKey = nextKey;
      document.documentElement.removeAttribute('data-native-glass');
      recordDiagnostic({
        command: 'plugin:liquid-glass|set_liquid_glass_effect',
        transport: 'tauri-ipc',
        ok: true,
        latencyMs: Math.round(performance.now() - started),
        detail: 'Disabled native NSGlassEffectView layer',
      });
      return false;
    }

    await setLiquidGlassEffect({
      enabled: true,
      cornerRadius: 24,
      variant: theme === 'light' ? GlassMaterialVariant.Regular : GlassMaterialVariant.Clear,
    });
    lastAppliedNativeGlassKey = nextKey;
    document.documentElement.setAttribute('data-native-glass', 'true');
    recordDiagnostic({
      command: 'plugin:liquid-glass|set_liquid_glass_effect',
      transport: 'tauri-ipc',
      ok: true,
      latencyMs: Math.round(performance.now() - started),
      detail: 'Applied clear untinted NSGlassEffectView',
    });
    return true;
  } catch (err) {
    lastAppliedNativeGlassKey = null;
    document.documentElement.removeAttribute('data-native-glass');
    recordDiagnostic({
      command: 'plugin:liquid-glass|set_liquid_glass_effect',
      transport: 'tauri-ipc',
      ok: false,
      latencyMs: Math.round(performance.now() - started),
      detail: err instanceof Error ? err.message : 'Liquid glass plugin error',
    });
    return false;
  }
}

export function getBridgeDiagnostics(): BridgeDiagnosticEntry[] {
  return [...diagnosticLog];
}

export const GITHUB_REPO_SLUG = 'notrealsuryansh/Server-Hub';
export const GITHUB_RELEASES_URL = `https://github.com/${GITHUB_REPO_SLUG}/releases/latest`;
export const GITHUB_LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPO_SLUG}/releases/latest`;

export interface AppUpdateStatus {
  mode: 'tauri-signed' | 'github-release';
  status: 'up-to-date' | 'available' | 'no-releases' | 'error';
  currentVersion: string;
  latestVersion: string | null;
  notes: string;
  publishedAt: string | null;
  releaseUrl: string;
  canInstallInApp: boolean;
  error?: string;
  checkedAt: string;
}

export interface AppUpdateProgress {
  phase: 'downloading' | 'installing' | 'relaunching';
  downloaded: number;
  total: number | null;
  percent: number | null;
}

type NativeUpdateHandle = {
  currentVersion: string;
  version: string;
  date?: string;
  body?: string;
  downloadAndInstall: (
    onEvent?: (event: { event: 'Started' | 'Progress' | 'Finished'; data?: { contentLength?: number; chunkLength?: number } }) => void
  ) => Promise<void>;
  close: () => Promise<void>;
};

let pendingNativeUpdate: NativeUpdateHandle | null = null;

function stripVersionPrefix(raw: string): string {
  return raw.trim().replace(/^v/i, '');
}

function parseSemverParts(raw: string): { core: number[]; pre: string[] } {
  const clean = stripVersionPrefix(raw).split('+')[0];
  const [corePart, prePart] = clean.split('-', 2);
  const core = corePart.split('.').map((n) => {
    const parsed = Number.parseInt(n, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  });
  while (core.length < 3) core.push(0);
  const pre = prePart ? prePart.split('.').filter(Boolean) : [];
  return { core, pre };
}

function compareSemver(a: string, b: string): number {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  const maxCore = Math.max(pa.core.length, pb.core.length);
  for (let i = 0; i < maxCore; i += 1) {
    const diff = (pa.core[i] ?? 0) - (pb.core[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  if (pa.pre.length === 0 && pb.pre.length === 0) return 0;
  if (pa.pre.length === 0) return 1;
  if (pb.pre.length === 0) return -1;
  const maxPre = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < maxPre; i += 1) {
    const ai = pa.pre[i];
    const bi = pb.pre[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    const aNum = /^\d+$/.test(ai);
    const bNum = /^\d+$/.test(bi);
    if (aNum && bNum) {
      const diff = Number(ai) - Number(bi);
      if (diff !== 0) return diff > 0 ? 1 : -1;
    } else if (aNum !== bNum) {
      return aNum ? -1 : 1;
    } else if (ai !== bi) {
      return ai > bi ? 1 : -1;
    }
  }
  return 0;
}

function safeGithubUrl(candidate: unknown): string {
  if (typeof candidate === 'string' && candidate.startsWith('https://github.com/')) {
    return candidate;
  }
  return GITHUB_RELEASES_URL;
}

async function clearPendingNativeUpdate() {
  if (!pendingNativeUpdate) return;
  const prev = pendingNativeUpdate;
  pendingNativeUpdate = null;
  try {
    await prev.close();
  } catch {
    // Ignore already-closed update resource.
  }
}

export async function isAppUpdaterConfigured(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  const res = await invokeTauriCommand<boolean>('is_updater_configured', {}, () => false);
  return Boolean(res.ok && res.data);
}

export async function checkForAppUpdate(): Promise<AppUpdateStatus> {
  const checkedAt = new Date().toISOString();
  const currentVersion = stripVersionPrefix(__APP_VERSION__) || '0.0.0';

  if (isTauriRuntime()) {
    const configured = await isAppUpdaterConfigured();
    if (configured) {
      try {
        const { check } = await import('@tauri-apps/plugin-updater');
        await clearPendingNativeUpdate();
        const update = await check({ timeout: 15000 });
        if (update) {
          pendingNativeUpdate = update as NativeUpdateHandle;
          return {
            mode: 'tauri-signed',
            status: 'available',
            currentVersion: stripVersionPrefix(update.currentVersion) || currentVersion,
            latestVersion: stripVersionPrefix(update.version),
            notes: update.body || '',
            publishedAt: update.date || null,
            releaseUrl: GITHUB_RELEASES_URL,
            canInstallInApp: true,
            checkedAt,
          };
        }
        return {
          mode: 'tauri-signed',
          status: 'up-to-date',
          currentVersion,
          latestVersion: currentVersion,
          notes: '',
          publishedAt: null,
          releaseUrl: GITHUB_RELEASES_URL,
          canInstallInApp: true,
          checkedAt,
        };
      } catch (err) {
        return {
          mode: 'tauri-signed',
          status: 'error',
          currentVersion,
          latestVersion: null,
          notes: '',
          publishedAt: null,
          releaseUrl: GITHUB_RELEASES_URL,
          canInstallInApp: false,
          error: err instanceof Error ? err.message : 'Unable to check signed updater feed',
          checkedAt,
        };
      }
    }
  }

  try {
    const res = await fetch(GITHUB_LATEST_RELEASE_API, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (res.status === 404) {
      return {
        mode: 'github-release',
        status: 'no-releases',
        currentVersion,
        latestVersion: null,
        notes: '',
        publishedAt: null,
        releaseUrl: GITHUB_RELEASES_URL,
        canInstallInApp: false,
        checkedAt,
      };
    }
    if (!res.ok) {
      throw new Error(`GitHub Releases responded with HTTP ${res.status}`);
    }
    const release = (await res.json()) as {
      tag_name?: string;
      body?: string;
      published_at?: string;
      html_url?: string;
    };
    const latestVersion = release.tag_name ? stripVersionPrefix(release.tag_name) : null;
    if (!latestVersion) {
      return {
        mode: 'github-release',
        status: 'no-releases',
        currentVersion,
        latestVersion: null,
        notes: '',
        publishedAt: null,
        releaseUrl: GITHUB_RELEASES_URL,
        canInstallInApp: false,
        checkedAt,
      };
    }
    const hasUpdate = compareSemver(latestVersion, currentVersion) > 0;
    return {
      mode: 'github-release',
      status: hasUpdate ? 'available' : 'up-to-date',
      currentVersion,
      latestVersion,
      notes: typeof release.body === 'string' ? release.body : '',
      publishedAt: typeof release.published_at === 'string' ? release.published_at : null,
      releaseUrl: safeGithubUrl(release.html_url),
      canInstallInApp: false,
      checkedAt,
    };
  } catch (err) {
    return {
      mode: 'github-release',
      status: 'error',
      currentVersion,
      latestVersion: null,
      notes: '',
      publishedAt: null,
      releaseUrl: GITHUB_RELEASES_URL,
      canInstallInApp: false,
      error: err instanceof Error ? err.message : 'Network error checking GitHub Releases',
      checkedAt,
    };
  }
}

export async function openServerHubHome(): Promise<{ ok: boolean; path?: string; error?: string }> {
  if (!isTauriRuntime()) {
    return { ok: false, error: 'Available in desktop app only' };
  }
  const res = await invokeTauriCommand<string>('open_serverhub_home');
  return res.ok ? { ok: true, path: res.data } : { ok: false, error: res.error };
}

export async function openServerHubUpdatesDir(): Promise<{ ok: boolean; path?: string; error?: string }> {
  if (!isTauriRuntime()) {
    return { ok: false, error: 'Available in desktop app only' };
  }
  const res = await invokeTauriCommand<string>('open_updates_folder');
  if (res.ok) return { ok: true, path: res.data };
  return openServerHubHome();
}

export async function launchDownloadedInstaller(filePath: string): Promise<{ ok: boolean; error?: string }> {
  if (!isTauriRuntime()) {
    return { ok: false, error: 'Run the downloaded installer from ~/.serverhub/updates/ in your file manager.' };
  }
  const res = await invokeTauriCommand<void>('launch_downloaded_installer', { path: filePath });
  return res.ok ? { ok: true } : { ok: false, error: res.error };
}

export async function installAppUpdate(
  onProgress?: (progress: AppUpdateProgress) => void,
  beforeInstall?: (targetVersion: string) => Promise<void>
): Promise<void> {
  if (!pendingNativeUpdate) {
    throw new Error('No verified desktop update is ready to install. Run Check for Updates first.');
  }
  const update = pendingNativeUpdate;
  if (beforeInstall) {
    await beforeInstall(stripVersionPrefix(update.version));
  }
  let downloaded = 0;
  let total: number | null = null;

  await update.downloadAndInstall((event) => {
    if (event.event === 'Started') {
      total = typeof event.data?.contentLength === 'number' ? event.data.contentLength : null;
      onProgress?.({ phase: 'downloading', downloaded: 0, total, percent: total ? 0 : null });
    } else if (event.event === 'Progress') {
      downloaded += event.data?.chunkLength ?? 0;
      const percent = total && total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : null;
      onProgress?.({ phase: 'downloading', downloaded, total, percent });
    } else if (event.event === 'Finished') {
      onProgress?.({ phase: 'installing', downloaded, total, percent: 100 });
    }
  });

  pendingNativeUpdate = null;
  onProgress?.({ phase: 'relaunching', downloaded, total, percent: 100 });

  const { relaunch } = await import('@tauri-apps/plugin-process');
  await relaunch();
}
