import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GitStatusResult, ManagedServer } from '../shared/types';
import { api } from '../lib/api';

const POLL_INTERVAL_MS = 10_000;

export function useServerGitStatuses(
  servers: ManagedServer[],
  enabled: boolean
): {
  statusByServerId: Record<string, GitStatusResult | null>;
  statusByCwd: Record<string, GitStatusResult | null>;
  loading: boolean;
  refresh: () => Promise<void>;
} {
  const [statusByCwd, setStatusByCwd] = useState<Record<string, GitStatusResult | null>>({});
  const [loading, setLoading] = useState(false);
  const inFlightRef = useRef(false);

  const uniqueCwds = useMemo(() => {
    const set = new Set<string>();
    for (const s of servers) {
      set.add((s.cwd || '.').trim() || '.');
    }
    return Array.from(set).sort();
  }, [servers]);

  const cwdsKey = uniqueCwds.join('\n');

  const fetchAll = useCallback(async () => {
    if (!enabled || uniqueCwds.length === 0 || inFlightRef.current) {
      if (!enabled) setStatusByCwd({});
      return;
    }
    inFlightRef.current = true;
    setLoading(true);
    try {
      const entries = await Promise.all(
        uniqueCwds.map(async (cwd) => {
          try {
            const res = await api.getGitStatus(cwd);
            return [cwd, res.available && res.status ? res.status : null] as const;
          } catch {
            return [cwd, null] as const;
          }
        })
      );
      const next: Record<string, GitStatusResult | null> = {};
      for (const [cwd, st] of entries) {
        next[cwd] = st;
      }
      setStatusByCwd(next);
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, cwdsKey]);

  useEffect(() => {
    if (!enabled || uniqueCwds.length === 0) {
      setStatusByCwd({});
      return;
    }
    void fetchAll();

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchAll();
      }
    }, POLL_INTERVAL_MS);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void fetchAll();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [enabled, fetchAll, uniqueCwds.length]);

  const statusByServerId = useMemo(() => {
    const map: Record<string, GitStatusResult | null> = {};
    for (const s of servers) {
      const key = (s.cwd || '.').trim() || '.';
      map[s.id] = statusByCwd[key] ?? null;
    }
    return map;
  }, [servers, statusByCwd]);

  return { statusByServerId, statusByCwd, loading, refresh: fetchAll };
}
