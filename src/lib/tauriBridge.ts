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

let lastAppliedNativeGlass: boolean | null = null;

export async function syncNativeLiquidGlass({
  enabled,
}: {
  enabled: boolean;
  theme?: 'true-black' | 'dark' | 'light';
}): Promise<boolean> {
  if (typeof document === 'undefined') return false;

  if (!isTauriRuntime()) {
    lastAppliedNativeGlass = null;
    document.documentElement.removeAttribute('data-native-glass');
    return false;
  }

  if (lastAppliedNativeGlass === enabled) {
    return enabled;
  }

  const started = performance.now();
  try {
    const supported = await isGlassSupported();
    if (!supported) {
      lastAppliedNativeGlass = false;
      document.documentElement.removeAttribute('data-native-glass');
      return false;
    }

    if (!enabled) {
      await setLiquidGlassEffect({ enabled: false });
      lastAppliedNativeGlass = false;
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
      variant: GlassMaterialVariant.Clear,
    });
    lastAppliedNativeGlass = true;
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
    lastAppliedNativeGlass = null;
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
