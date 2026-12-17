let cachedApiBaseUrl = '';
let initPromise: Promise<string> | null = null;

interface TauriInvokeGlobal {
  __TAURI_INTERNALS__?: {
    invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  };
  __TAURI__?: {
    core?: {
      invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
    };
  };
}

function isPackagedDesktopOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const proto = window.location.protocol;
  const host = window.location.hostname;
  return proto === 'tauri:' || host === 'tauri.localhost' || proto === 'file:';
}

export async function initApiBaseUrl(): Promise<string> {
  if (cachedApiBaseUrl) return cachedApiBaseUrl;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    if (typeof window === 'undefined') return '';
    if (!isPackagedDesktopOrigin()) {
      cachedApiBaseUrl = '';
      return '';
    }

    const g = window as unknown as TauriInvokeGlobal;
    const invoker = g.__TAURI_INTERNALS__?.invoke || g.__TAURI__?.core?.invoke;
    if (invoker) {
      try {
        const url = await invoker<string>('get_backend_url');
        if (typeof url === 'string' && /^https?:\/\//.test(url)) {
          cachedApiBaseUrl = url.replace(/\/+$/, '');
          return cachedApiBaseUrl;
        }
      } catch {
        // Fallback below if command unavailable
      }
    }

    cachedApiBaseUrl = 'http://127.0.0.1:3000';
    return cachedApiBaseUrl;
  })();

  return initPromise;
}

export function getApiBaseUrl(): string {
  if (cachedApiBaseUrl) return cachedApiBaseUrl;
  if (isPackagedDesktopOrigin()) return 'http://127.0.0.1:3000';
  return '';
}

export function getApiOrigin(): string {
  const base = getApiBaseUrl();
  if (base) return base;
  if (typeof window !== 'undefined') return window.location.origin;
  return 'http://127.0.0.1:3000';
}

export function apiUrl(path: string): string {
  if (/^https?:\/\//.test(path)) return path;
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${getApiBaseUrl()}${normalized}`;
}
