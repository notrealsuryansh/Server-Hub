import net from 'node:net';

const BLOCKED_METADATA_HOSTS = new Set(['169.254.169.254', 'metadata.google.internal']);

export function validateRemoteHost(host: string, port: number): { ok: boolean; error?: string } {
  const cleanHost = host.trim().toLowerCase();
  if (!cleanHost || cleanHost.length > 253 || /[\s/\\;|&$`]/.test(cleanHost)) {
    return { ok: false, error: 'Invalid hostname or IP address.' };
  }
  if (BLOCKED_METADATA_HOSTS.has(cleanHost)) {
    return { ok: false, error: 'Blocked metadata address.' };
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: 'Port must be an integer between 1 and 65535.' };
  }
  return { ok: true };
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
