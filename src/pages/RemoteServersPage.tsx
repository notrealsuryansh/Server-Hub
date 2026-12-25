import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  Cpu,
  Download,
  Globe,
  HardDrive,
  MemoryStick,
  Network,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Terminal,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatTimestamp } from '../lib/format';
import { useServerHub } from '../context/ServerHubContext';
import type { RemoteAgentMeta, RemoteAgentSnapshot, RemoteServerMode } from '../shared/types';
import { Dialog } from '../components/ui/DialogAndMenu';
import { Button, EmptyState, Input, SearchField, StatusIndicator, Tabs } from '../components/ui/Primitives';
import { useToast } from '../components/ui/Toast';

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

function formatUptime(sec: number): string {
  if (!sec || sec < 0) return '—';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function generateSecureToken(): string {
  const bytes = new Uint8Array(24);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function usageColor(pct: number): string {
  if (pct >= 85) return 'bg-error';
  if (pct >= 65) return 'bg-warning';
  return 'bg-accent';
}

export function RemoteServersPage() {
  const { remotes, settings, saveRemote, probeRemote, deleteRemote, refreshAll } = useServerHub();
  const { pushToast } = useToast();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'online' | 'offline'>('all');
  const [detailTab, setDetailTab] = useState<'overview' | 'processes' | 'ports'>('overview');
  const [procSearch, setProcSearch] = useState('');
  const [autoRefreshSec, setAutoRefreshSec] = useState<0 | 3 | 5>(5);

  const [agentMeta, setAgentMeta] = useState<RemoteAgentMeta | null>(null);
  const [snapshot, setSnapshot] = useState<RemoteAgentSnapshot | null>(null);
  const [snapLoading, setSnapLoading] = useState(false);
  const [snapError, setSnapError] = useState('');

  const [setupOpen, setSetupOpen] = useState(false);
  const [setupTarget, setSetupTarget] = useState<'linux-x64' | 'python' | 'c-source'>('linux-x64');
  const [setupRunMode, setSetupRunMode] = useState<'quick' | 'systemd' | 'tunnel'>('quick');
  const [setupToken, setSetupToken] = useState(() => generateSecureToken());
  const [setupPort, setSetupPort] = useState('9109');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [mode, setMode] = useState<RemoteServerMode>('agent');
  const [name, setName] = useState('');
  const [agentUrl, setAgentUrl] = useState('');
  const [agentToken, setAgentToken] = useState('');
  const [host, setHost] = useState('');
  const [port, setPort] = useState(String(settings.remoteAccess.defaultPort || 22));
  const [username, setUsername] = useState(settings.remoteAccess.defaultUser || 'ubuntu');
  const [keyPath, setKeyPath] = useState(settings.remoteAccess.defaultKeyPath || '~/.ssh/id_ed25519');
  const [osLabel, setOsLabel] = useState('Ubuntu 24.04 LTS');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let activeFlag = true;
    api
      .getRemoteAgentMeta()
      .then((meta) => {
        if (activeFlag) setAgentMeta(meta);
      })
      .catch(() => {});
    return () => {
      activeFlag = false;
    };
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return remotes.filter((r) => {
      if (filter !== 'all' && r.status !== filter) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.host.toLowerCase().includes(q) ||
        (r.agentUrl || '').toLowerCase().includes(q) ||
        r.username.toLowerCase().includes(q)
      );
    });
  }, [filter, remotes, search]);

  const active = useMemo(
    () => filtered.find((r) => r.id === selectedId) || filtered[0] || null,
    [filtered, selectedId]
  );

  const fetchSnapshot = useCallback(async (remoteId: string, silent = false) => {
    if (!silent) setSnapLoading(true);
    setSnapError('');
    try {
      const res = await api.getRemoteSnapshot(remoteId);
      setSnapshot(res.snapshot);
    } catch (err) {
      setSnapError(err instanceof Error ? err.message : 'Unable to fetch remote telemetry.');
      if (!silent) setSnapshot(null);
    } finally {
      if (!silent) setSnapLoading(false);
    }
  }, []);

  useEffect(() => {
    setSnapshot(null);
    setSnapError('');
    setDetailTab('overview');
    if (active && active.mode === 'agent') {
      void fetchSnapshot(active.id, false);
    }
  }, [active?.id, active?.mode, fetchSnapshot]);

  useEffect(() => {
    if (!active || active.mode !== 'agent' || autoRefreshSec === 0) return;
    const timer = window.setInterval(() => {
      void fetchSnapshot(active.id, true);
    }, autoRefreshSec * 1000);
    return () => window.clearInterval(timer);
  }, [active?.id, active?.mode, autoRefreshSec, fetchSnapshot]);

  const filteredProcesses = useMemo(() => {
    if (!snapshot) return [];
    const q = procSearch.trim().toLowerCase();
    if (!q) return snapshot.processes;
    return snapshot.processes.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.user.toLowerCase().includes(q) ||
        String(p.pid).includes(q)
    );
  }, [procSearch, snapshot]);

  const copyText = useCallback(
    async (key: string, value: string, label: string) => {
      try {
        await navigator.clipboard.writeText(value);
        setCopiedKey(key);
        pushToast('success', 'Copied', label);
        window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
      } catch {
        pushToast('warning', 'Copy failed', 'Select and copy the command manually.');
      }
    },
    [pushToast]
  );

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (mode === 'agent') {
        await saveRemote({
          name: name.trim(),
          mode: 'agent',
          agentUrl: agentUrl.trim(),
          agentToken: agentToken.trim(),
          notes: notes.trim(),
        });
        pushToast('success', 'Agent node connected', agentUrl.trim());
      } else {
        await saveRemote({
          name: name.trim(),
          mode: 'ssh',
          host: host.trim(),
          port: Number(port) || 22,
          username: username.trim(),
          keyPath: keyPath.trim(),
          osLabel: osLabel.trim(),
          notes: notes.trim(),
        });
        pushToast('success', 'SSH host added', `${username}@${host}`);
      }
      setAddOpen(false);
      setName('');
      setAgentUrl('');
      setAgentToken('');
      setHost('');
      setNotes('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save remote server');
    } finally {
      setSubmitting(false);
    }
  };

  const activeOrigin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:3000';
  const cleanSetupPort = Number(setupPort) > 0 && Number(setupPort) <= 65535 ? Number(setupPort) : 9109;
  const binaryTarget = agentMeta?.targets.find((t) => t.id === 'linux-x64');
  const pythonTarget = agentMeta?.targets.find((t) => t.id === 'python');
  const cTarget = agentMeta?.targets.find((t) => t.id === 'c-source');

  const safeSetupToken = setupToken.replace(/[^a-zA-Z0-9._-]/g, '') || 'change-me-token';

  const setupCommand = useMemo(() => {
    const dlBase = `${activeOrigin}/api/remotes/agent/download`;
    if (setupRunMode === 'tunnel') {
      if (setupTarget === 'python') {
        return `curl -fsSL ${dlBase}/python -o serverhub-agent.py && SERVERHUB_AGENT_TOKEN="${safeSetupToken}" python3 serverhub-agent.py --host 127.0.0.1 --port ${cleanSetupPort}`;
      }
      if (setupTarget === 'c-source') {
        return `curl -fsSL ${dlBase}/c-source -o serverhub-agent.c && gcc -O2 -s -o serverhub-agent serverhub-agent.c && SERVERHUB_AGENT_TOKEN="${safeSetupToken}" ./serverhub-agent --host 127.0.0.1 --port ${cleanSetupPort}`;
      }
      return `curl -fsSL ${dlBase}/linux-x64 -o serverhub-agent && chmod +x serverhub-agent && SERVERHUB_AGENT_TOKEN="${safeSetupToken}" ./serverhub-agent --host 127.0.0.1 --port ${cleanSetupPort}`;
    }

    if (setupRunMode === 'systemd') {
      const installStep =
        setupTarget === 'python'
          ? `curl -fsSL ${dlBase}/python -o /usr/local/bin/serverhub-agent.py`
          : setupTarget === 'c-source'
            ? `curl -fsSL ${dlBase}/c-source -o /tmp/serverhub-agent.c && gcc -O2 -s -o /usr/local/bin/serverhub-agent /tmp/serverhub-agent.c && rm -f /tmp/serverhub-agent.c`
            : `curl -fsSL ${dlBase}/linux-x64 -o /usr/local/bin/serverhub-agent && chmod +x /usr/local/bin/serverhub-agent`;
      const execCmd =
        setupTarget === 'python'
          ? `/usr/bin/python3 /usr/local/bin/serverhub-agent.py --port ${cleanSetupPort}`
          : `/usr/local/bin/serverhub-agent --port ${cleanSetupPort}`;
      return `sudo bash -c '${installStep} && cat > /etc/systemd/system/serverhub-agent.service <<EOF
[Unit]
Description=ServerHub Lightweight Telemetry Agent
After=network.target

[Service]
Environment="SERVERHUB_AGENT_TOKEN=${safeSetupToken}"
ExecStart=${execCmd}
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload && systemctl enable --now serverhub-agent && systemctl status serverhub-agent --no-pager'`;
    }

    if (setupTarget === 'linux-x64') {
      return `curl -fsSL ${dlBase}/linux-x64 -o serverhub-agent && chmod +x serverhub-agent && SERVERHUB_AGENT_TOKEN="${safeSetupToken}" ./serverhub-agent --port ${cleanSetupPort}`;
    }
    if (setupTarget === 'python') {
      return `curl -fsSL ${dlBase}/python -o serverhub-agent.py && SERVERHUB_AGENT_TOKEN="${safeSetupToken}" python3 serverhub-agent.py --port ${cleanSetupPort}`;
    }
    return `curl -fsSL ${dlBase}/c-source -o serverhub-agent.c && gcc -O2 -s -o serverhub-agent serverhub-agent.c && SERVERHUB_AGENT_TOKEN="${safeSetupToken}" ./serverhub-agent --port ${cleanSetupPort}`;
  }, [activeOrigin, cleanSetupPort, safeSetupToken, setupRunMode, setupTarget]);

  const tunnelForwardCommand = `ssh -N -L ${cleanSetupPort}:127.0.0.1:${cleanSetupPort} user@SERVER-IP`;
  const verifyCommand = `curl -s http://127.0.0.1:${cleanSetupPort}/health`;
  const activeTargetInfo = agentMeta?.targets.find((t) => t.id === setupTarget);

  return (
    <div className="space-y-4 w-full">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="page-title">Remote Servers</h1>
          <p className="text-[14px] text-secondary mt-1">
            Monitor remote Linux, macOS, or Windows servers live with a tiny{' '}
            <span className="font-mono text-primary">
              {binaryTarget?.sizeBytes ? formatBytes(binaryTarget.sizeBytes) : '~35 KB'}
            </span>{' '}
            agent (~2 MB RAM) or classic SSH profiles.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            icon={<Download className="w-4 h-4" />}
            onClick={() => setSetupOpen(true)}
          >
            Get Agent ({binaryTarget?.sizeBytes ? formatBytes(binaryTarget.sizeBytes) : '35 KB'})
          </Button>
          <Button
            variant="primary"
            icon={<Plus className="w-4 h-4" />}
            onClick={() => {
              setMode('agent');
              setError('');
              setAddOpen(true);
            }}
          >
            Add Remote Server
          </Button>
        </div>
      </div>

      {remotes.length === 0 ? (
        <EmptyState
          icon={<Globe className="w-5 h-5" />}
          title="No remote servers connected"
          description="Drop the ~35 KB ServerHub Agent (~2 MB RAM) on any server PC, copy one command, and paste its address + token here for live CPU, RAM, disk, process, and port telemetry."
          primaryAction={
            <Button
              variant="secondary"
              icon={<Download className="w-4 h-4" />}
              onClick={() => setSetupOpen(true)}
            >
              Get Lightweight Agent
            </Button>
          }
          secondaryAction={
            <Button
              variant="primary"
              icon={<Plus className="w-4 h-4" />}
              onClick={() => {
                setMode('agent');
                setAddOpen(true);
              }}
            >
              Add Server Address
            </Button>
          }
        />
      ) : (
        <div className="rounded-2xl glass-card flex flex-col lg:flex-row items-stretch overflow-hidden w-full">
          {/* Left node list */}
          <div className="w-full lg:w-[300px] xl:w-[320px] shrink-0 p-3 border-b lg:border-b-0 lg:border-r border-border-subtle bg-elevated/20 space-y-3">
            <SearchField
              value={search}
              onChange={setSearch}
              placeholder="Search remote hosts..."
              className="w-full"
            />
            <Tabs
              variant="segmented"
              activeId={filter}
              onChange={(id) => setFilter(id as typeof filter)}
              tabs={[
                { id: 'all', label: 'All', count: remotes.length },
                { id: 'online', label: 'Online', count: remotes.filter((r) => r.status === 'online').length },
                { id: 'offline', label: 'Offline', count: remotes.filter((r) => r.status === 'offline').length },
              ]}
            />

            <div className="space-y-2">
              {filtered.map((r) => {
                const isSelected = active?.id === r.id;
                const isAgent = r.mode === 'agent';
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedId(r.id)}
                    className={`server-card-spring w-full text-left rounded-xl p-3.5 cursor-pointer border transition-colors focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2 ${
                      isSelected
                        ? 'border-accent bg-accent/8'
                        : 'border-border-subtle bg-elevated/35 hover:border-border-strong'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[13.5px] font-semibold text-primary truncate">
                            {r.name}
                          </span>
                          <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-elevated text-muted">
                            {isAgent ? 'AGENT' : 'SSH'}
                          </span>
                        </div>
                        <div className="text-[12px] font-mono text-secondary truncate mt-0.5">
                          {isAgent ? r.agentUrl || `${r.host}:${r.port}` : `${r.username}@${r.host}:${r.port}`}
                        </div>
                      </div>
                      <StatusIndicator status={r.status} />
                    </div>
                    <div className="mt-2.5 pt-2 border-t border-border-subtle flex items-center justify-between text-[11.5px] text-muted">
                      <span className="truncate pr-2">
                        {isAgent && r.agentRssBytes
                          ? `Agent ${formatBytes(r.agentRssBytes)}`
                          : r.osLabel}
                      </span>
                      <span className="font-mono tabular-nums shrink-0">
                        {r.latencyMs !== null ? `${r.latencyMs} ms` : '—'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right detail workspace */}
          {active && (
            <div className="flex-1 min-w-0 p-4 sm:p-5 md:p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-[19px] font-semibold text-primary">{active.name}</h2>
                    <StatusIndicator status={active.status} />
                    {active.mode === 'agent' && (
                      <span className="text-[11px] font-mono px-2 py-0.5 rounded-md border border-border-subtle bg-elevated/50 text-secondary">
                        {active.agentRuntime === 'python3' ? 'Python Agent' : 'Native C Agent'}
                        {active.agentRssBytes ? ` · ${formatBytes(active.agentRssBytes)} RAM` : ''}
                      </span>
                    )}
                  </div>
                  <div className="text-[12.5px] font-mono text-secondary mt-1 break-all">
                    {active.mode === 'agent'
                      ? active.agentUrl
                      : `ssh -i ${active.keyPath} ${active.username}@${active.host} -p ${active.port}`}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {active.mode === 'agent' && (
                    <Tabs
                      variant="segmented"
                      activeId={String(autoRefreshSec)}
                      onChange={(id) => setAutoRefreshSec(Number(id) as 0 | 3 | 5)}
                      tabs={[
                        { id: '0', label: 'Manual' },
                        { id: '3', label: '3s' },
                        { id: '5', label: '5s' },
                      ]}
                    />
                  )}
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<RefreshCw className={`w-3.5 h-3.5 ${snapLoading ? 'animate-spin' : ''}`} />}
                    onClick={() => {
                      if (active.mode === 'agent') {
                        void fetchSnapshot(active.id, false);
                      } else {
                        void probeRemote(active.id);
                      }
                    }}
                  >
                    Refresh
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<Trash2 className="w-3.5 h-3.5 text-error" />}
                    onClick={() => {
                      void deleteRemote(active.id);
                      void refreshAll();
                    }}
                  >
                    Remove
                  </Button>
                </div>
              </div>

              {active.mode === 'agent' ? (
                <>
                  {snapError && (
                    <div className="rounded-xl border border-error/40 bg-error/10 px-4 py-3 text-[13px] text-error flex flex-wrap items-center justify-between gap-2">
                      <span>{snapError}</span>
                      <Button size="sm" variant="secondary" onClick={() => fetchSnapshot(active.id, false)}>
                        Retry
                      </Button>
                    </div>
                  )}

                  {snapshot ? (
                    <>
                      {/* 4 KPI cards */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                        <div className="rounded-xl border border-border-subtle bg-elevated/35 p-3.5 space-y-2">
                          <div className="flex items-center justify-between text-[12px] text-muted">
                            <span className="flex items-center gap-1.5">
                              <Cpu className="w-3.5 h-3.5 text-accent" />
                              CPU Usage
                            </span>
                            <span className="font-mono">{snapshot.cpu.cores} cores</span>
                          </div>
                          <div className="text-[22px] font-semibold font-mono tabular-nums text-primary">
                            {snapshot.cpu.usagePercent.toFixed(1)}%
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-border-subtle overflow-hidden">
                            <div
                              className={`h-full transition-all duration-500 ${usageColor(snapshot.cpu.usagePercent)}`}
                              style={{ width: `${Math.min(100, Math.max(2, snapshot.cpu.usagePercent))}%` }}
                            />
                          </div>
                        </div>

                        <div className="rounded-xl border border-border-subtle bg-elevated/35 p-3.5 space-y-2">
                          <div className="flex items-center justify-between text-[12px] text-muted">
                            <span className="flex items-center gap-1.5">
                              <MemoryStick className="w-3.5 h-3.5 text-accent" />
                              Memory (RAM)
                            </span>
                            <span className="font-mono tabular-nums">
                              {formatBytes(snapshot.memory.totalBytes)}
                            </span>
                          </div>
                          <div className="text-[22px] font-semibold font-mono tabular-nums text-primary">
                            {formatBytes(snapshot.memory.usedBytes)}
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-border-subtle overflow-hidden">
                            <div
                              className={`h-full transition-all duration-500 ${usageColor(snapshot.memory.usagePercent)}`}
                              style={{ width: `${Math.min(100, Math.max(2, snapshot.memory.usagePercent))}%` }}
                            />
                          </div>
                        </div>

                        <div className="rounded-xl border border-border-subtle bg-elevated/35 p-3.5 space-y-2">
                          <div className="flex items-center justify-between text-[12px] text-muted">
                            <span className="flex items-center gap-1.5">
                              <HardDrive className="w-3.5 h-3.5 text-accent" />
                              Disk ({snapshot.disk.path})
                            </span>
                            <span className="font-mono tabular-nums">
                              {snapshot.disk.usagePercent.toFixed(0)}%
                            </span>
                          </div>
                          <div className="text-[22px] font-semibold font-mono tabular-nums text-primary">
                            {formatBytes(snapshot.disk.usedBytes)}
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-border-subtle overflow-hidden">
                            <div
                              className={`h-full transition-all duration-500 ${usageColor(snapshot.disk.usagePercent)}`}
                              style={{ width: `${Math.min(100, Math.max(2, snapshot.disk.usagePercent))}%` }}
                            />
                          </div>
                        </div>

                        <div className="rounded-xl border border-border-subtle bg-elevated/35 p-3.5 space-y-2">
                          <div className="flex items-center justify-between text-[12px] text-muted">
                            <span className="flex items-center gap-1.5">
                              <Activity className="w-3.5 h-3.5 text-success" />
                              Agent Footprint
                            </span>
                            <span className="font-mono">v{snapshot.agent.version}</span>
                          </div>
                          <div className="text-[22px] font-semibold font-mono tabular-nums text-primary">
                            {formatBytes(snapshot.agent.rssBytes)}
                          </div>
                          <div className="text-[11.5px] text-muted font-mono">
                            PID {snapshot.agent.pid} · {snapshot.latencyMs ?? active.latencyMs ?? '—'} ms
                          </div>
                        </div>
                      </div>

                      <Tabs
                        variant="underline"
                        activeId={detailTab}
                        onChange={(id) => setDetailTab(id as typeof detailTab)}
                        tabs={[
                          { id: 'overview', label: 'Overview' },
                          { id: 'processes', label: 'Processes', count: snapshot.processes.length },
                          { id: 'ports', label: 'Listening Ports', count: snapshot.ports.length },
                        ]}
                      />

                      {detailTab === 'overview' && (
                        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                          <div className="rounded-xl border border-border-subtle divide-y divide-border-subtle text-[13px]">
                            <div className="px-4 py-2.5 flex justify-between gap-4">
                              <span className="text-secondary">Hostname</span>
                              <span className="font-mono text-primary truncate">{snapshot.hostname}</span>
                            </div>
                            <div className="px-4 py-2.5 flex justify-between gap-4">
                              <span className="text-secondary">Operating System</span>
                              <span className="text-primary text-right">{snapshot.os}</span>
                            </div>
                            <div className="px-4 py-2.5 flex justify-between gap-4">
                              <span className="text-secondary">Kernel / Arch</span>
                              <span className="font-mono text-primary">
                                {snapshot.kernel} ({snapshot.arch})
                              </span>
                            </div>
                            <div className="px-4 py-2.5 flex justify-between gap-4">
                              <span className="text-secondary">Uptime</span>
                              <span className="font-mono text-primary">{formatUptime(snapshot.uptimeSec)}</span>
                            </div>
                            <div className="px-4 py-2.5 flex justify-between gap-4">
                              <span className="text-secondary">Load Average</span>
                              <span className="font-mono tabular-nums text-primary">
                                {snapshot.loadAvg.map((v) => v.toFixed(2)).join('  /  ')}
                              </span>
                            </div>
                          </div>

                          <div className="rounded-xl border border-border-subtle divide-y divide-border-subtle text-[13px]">
                            <div className="px-4 py-2.5 flex justify-between gap-4">
                              <span className="text-secondary">Memory Available</span>
                              <span className="font-mono tabular-nums text-primary">
                                {formatBytes(snapshot.memory.availableBytes)}
                              </span>
                            </div>
                            <div className="px-4 py-2.5 flex justify-between gap-4">
                              <span className="text-secondary">Swap Used</span>
                              <span className="font-mono tabular-nums text-primary">
                                {formatBytes(snapshot.swap.usedBytes)} / {formatBytes(snapshot.swap.totalBytes)}
                              </span>
                            </div>
                            <div className="px-4 py-2.5 flex justify-between gap-4">
                              <span className="text-secondary">Disk Free</span>
                              <span className="font-mono tabular-nums text-primary">
                                {formatBytes(snapshot.disk.availableBytes)} / {formatBytes(snapshot.disk.totalBytes)}
                              </span>
                            </div>
                            <div className="px-4 py-2.5 flex justify-between gap-4">
                              <span className="text-secondary flex items-center gap-1.5">
                                <Network className="w-3.5 h-3.5" /> Network Totals
                              </span>
                              <span className="font-mono tabular-nums text-primary">
                                ↓ {formatBytes(snapshot.network.rxBytes)} · ↑ {formatBytes(snapshot.network.txBytes)}
                              </span>
                            </div>
                            <div className="px-4 py-2.5 flex justify-between gap-4">
                              <span className="text-secondary">Last Updated</span>
                              <span className="font-mono tabular-nums text-primary">
                                {formatTimestamp(snapshot.collectedAt, settings.logs.timestampFormat)}
                              </span>
                            </div>
                          </div>
                        </div>
                      )}

                      {detailTab === 'processes' && (
                        <div className="space-y-3">
                          <SearchField
                            value={procSearch}
                            onChange={setProcSearch}
                            placeholder="Filter processes by name, PID, or user..."
                            className="max-w-md"
                          />
                          <div className="rounded-xl border border-border-subtle overflow-x-auto">
                            <table className="w-full text-left text-[12.5px]">
                              <thead className="bg-elevated/50 text-muted border-b border-border-subtle">
                                <tr>
                                  <th className="px-3.5 py-2.5 font-medium">PID</th>
                                  <th className="px-3.5 py-2.5 font-medium">Process</th>
                                  <th className="px-3.5 py-2.5 font-medium">User</th>
                                  <th className="px-3.5 py-2.5 font-medium">State</th>
                                  <th className="px-3.5 py-2.5 font-medium text-right">CPU %</th>
                                  <th className="px-3.5 py-2.5 font-medium text-right">RAM (RSS)</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-border-subtle">
                                {filteredProcesses.map((p) => (
                                  <tr key={p.pid} className="glass-table-row">
                                    <td className="px-3.5 py-2 font-mono tabular-nums text-muted">{p.pid}</td>
                                    <td className="px-3.5 py-2 font-mono text-primary font-medium">{p.name}</td>
                                    <td className="px-3.5 py-2 text-secondary">{p.user}</td>
                                    <td className="px-3.5 py-2 font-mono text-muted">{p.state}</td>
                                    <td className="px-3.5 py-2 font-mono tabular-nums text-right text-secondary">
                                      {p.cpuPercent.toFixed(1)}%
                                    </td>
                                    <td className="px-3.5 py-2 font-mono tabular-nums text-right text-primary">
                                      {formatBytes(p.rssBytes)}
                                    </td>
                                  </tr>
                                ))}
                                {filteredProcesses.length === 0 && (
                                  <tr>
                                    <td colSpan={6} className="px-4 py-6 text-center text-muted">
                                      No matching processes found.
                                    </td>
                                  </tr>
                                )}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                      {detailTab === 'ports' && (
                        <div className="rounded-xl border border-border-subtle overflow-x-auto">
                          <table className="w-full text-left text-[12.5px]">
                            <thead className="bg-elevated/50 text-muted border-b border-border-subtle">
                              <tr>
                                <th className="px-3.5 py-2.5 font-medium">Port</th>
                                <th className="px-3.5 py-2.5 font-medium">Protocol</th>
                                <th className="px-3.5 py-2.5 font-medium">Bind Address</th>
                                <th className="px-3.5 py-2.5 font-medium">Process</th>
                                <th className="px-3.5 py-2.5 font-medium text-right">PID</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border-subtle">
                              {snapshot.ports.map((pt, idx) => (
                                <tr key={`${pt.protocol}-${pt.address}-${pt.port}-${idx}`} className="glass-table-row">
                                  <td className="px-3.5 py-2 font-mono tabular-nums font-semibold text-accent">
                                    :{pt.port}
                                  </td>
                                  <td className="px-3.5 py-2 font-mono text-secondary uppercase">{pt.protocol}</td>
                                  <td className="px-3.5 py-2 font-mono text-primary">{pt.address}</td>
                                  <td className="px-3.5 py-2 font-mono text-secondary">{pt.process || '—'}</td>
                                  <td className="px-3.5 py-2 font-mono tabular-nums text-right text-muted">
                                    {pt.pid > 0 ? pt.pid : '—'}
                                  </td>
                                </tr>
                              ))}
                              {snapshot.ports.length === 0 && (
                                <tr>
                                  <td colSpan={5} className="px-4 py-6 text-center text-muted">
                                    No listening TCP ports reported.
                                  </td>
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </>
                  ) : (
                    !snapError && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                        {[0, 1, 2, 3].map((i) => (
                          <div key={i} className="h-[104px] rounded-xl apple-skeleton" />
                        ))}
                      </div>
                    )
                  )}
                </>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="rounded-xl border border-border-subtle bg-elevated/35 p-3.5">
                      <div className="text-[12px] text-muted">TCP Latency</div>
                      <div className="text-[19px] font-semibold font-mono tabular-nums text-primary mt-1">
                        {active.latencyMs !== null ? `${active.latencyMs} ms` : '—'}
                      </div>
                    </div>
                    <div className="rounded-xl border border-border-subtle bg-elevated/35 p-3.5">
                      <div className="text-[12px] text-muted">Port & Auth</div>
                      <div className="text-[14px] font-mono text-primary mt-1 flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-accent" />
                        SSH :{active.port}
                      </div>
                    </div>
                    <div className="rounded-xl border border-border-subtle bg-elevated/35 p-3.5">
                      <div className="text-[12px] text-muted">Last Checked</div>
                      <div className="text-[13px] font-mono tabular-nums text-primary mt-1">
                        {active.lastCheckedAt
                          ? formatTimestamp(active.lastCheckedAt, settings.logs.timestampFormat)
                          : 'Never'}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl border border-border-subtle divide-y divide-border-subtle text-[13px]">
                    <div className="px-4 py-2.5 flex justify-between">
                      <span className="text-secondary">Host Address</span>
                      <span className="font-mono text-primary">{active.host}</span>
                    </div>
                    <div className="px-4 py-2.5 flex justify-between">
                      <span className="text-secondary">SSH User</span>
                      <span className="font-mono text-primary">{active.username}</span>
                    </div>
                    <div className="px-4 py-2.5 flex justify-between">
                      <span className="text-secondary">Identity Key</span>
                      <span className="font-mono text-primary">{active.keyPath}</span>
                    </div>
                    <div className="px-4 py-2.5 flex justify-between">
                      <span className="text-secondary">Operating System</span>
                      <span className="text-primary">{active.osLabel}</span>
                    </div>
                    {active.notes && (
                      <div className="px-4 py-2.5">
                        <div className="text-secondary mb-1">Notes</div>
                        <div className="text-primary text-[13px]">{active.notes}</div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Lightweight Agent Setup Dialog */}
      <Dialog
        open={setupOpen}
        onClose={() => setSetupOpen(false)}
        title="ServerHub Lightweight Agent"
        description="Single read-only binary (< 1 MB disk, ~3 MB RAM). Copy one command to connect live telemetry."
        maxWidth="max-w-3xl"
        footer={
          <>
            <Button variant="ghost" onClick={() => setSetupOpen(false)}>
              Close
            </Button>
            <Button
              variant="primary"
              icon={<Plus className="w-4 h-4" />}
              onClick={() => {
                setSetupOpen(false);
                setMode('agent');
                setAgentToken(safeSetupToken);
                setAgentUrl(
                  setupRunMode === 'tunnel'
                    ? `http://127.0.0.1:${cleanSetupPort}`
                    : `http://SERVER-IP:${cleanSetupPort}`
                );
                setAddOpen(true);
              }}
            >
              Use Token & Add Server
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {/* Step 1 + Step 2 compact layout */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
            <div className="md:col-span-12 space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-secondary">
                Step 1 · Choose Agent Build
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {[
                  { id: 'linux-x64' as const, title: 'Linux Binary', meta: binaryTarget },
                  { id: 'python' as const, title: 'Python 3 Script', meta: pythonTarget },
                  { id: 'c-source' as const, title: 'C Source', meta: cTarget },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSetupTarget(item.id)}
                    className={`text-left rounded-xl px-3 py-2.5 border cursor-pointer transition-colors ${
                      setupTarget === item.id
                        ? 'border-accent bg-accent/12'
                        : 'border-border-subtle bg-elevated/40 hover:border-border-strong'
                    }`}
                  >
                    <div className="text-[13px] font-semibold text-primary flex items-center gap-1.5">
                      <Server className="w-3.5 h-3.5 text-accent" />
                      {item.title}
                    </div>
                    <div className="text-[11.5px] font-mono text-secondary mt-0.5">
                      {item.meta?.sizeBytes ? formatBytes(item.meta.sizeBytes) : '—'} ·{' '}
                      {item.meta?.ramEstimate || '~2 MB RAM'}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="md:col-span-12 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-secondary">
                  Step 2 · Token & Port
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="secondary"
                    icon={<RefreshCw className="w-3 h-3" />}
                    onClick={() => setSetupToken(generateSecureToken())}
                  >
                    Regenerate
                  </Button>
                  <Button
                    size="xs"
                    variant="secondary"
                    icon={
                      copiedKey === 'token' ? (
                        <Check className="w-3 h-3 text-success" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )
                    }
                    onClick={() => copyText('token', safeSetupToken, 'Secret token copied')}
                  >
                    Copy Token
                  </Button>
                  {activeTargetInfo && (
                    <a
                      href={api.agentDownloadUrl(setupTarget)}
                      download={activeTargetInfo.filename}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[12px] font-medium border border-border-subtle bg-elevated/60 hover:border-border-strong text-primary transition-colors"
                    >
                      <Download className="w-3 h-3" />
                      Download ({formatBytes(activeTargetInfo.sizeBytes)})
                    </a>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                <div className="sm:col-span-3">
                  <Input
                    mono
                    aria-label="Agent Secret Token"
                    value={setupToken}
                    onChange={(e) => setSetupToken(e.target.value)}
                  />
                </div>
                <Input
                  mono
                  type="number"
                  aria-label="Agent Port"
                  value={setupPort}
                  onChange={(e) => setSetupPort(e.target.value)}
                />
              </div>
            </div>
          </div>

          {/* Step 3: Run command */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-secondary">
                Step 3 · Run on Your Server PC
              </div>
              <Tabs
                variant="segmented"
                activeId={setupRunMode}
                onChange={(id) => setSetupRunMode(id as typeof setupRunMode)}
                tabs={[
                  { id: 'quick', label: 'Quick Run' },
                  { id: 'systemd', label: 'Auto-Start (systemd)' },
                  { id: 'tunnel', label: 'SSH Tunnel' },
                ]}
              />
            </div>

            <div className="flex items-center justify-between text-[12px] text-secondary">
              <span className="flex items-center gap-1.5">
                <Terminal className="w-3.5 h-3.5" />
                {setupRunMode === 'systemd'
                  ? 'Background service (survives logout & reboot):'
                  : setupRunMode === 'tunnel'
                    ? '1) On server PC (localhost only):'
                    : 'Paste this one-line command on your server PC:'}
              </span>
              <Button
                size="xs"
                variant="ghost"
                icon={
                  copiedKey === 'cmd' ? (
                    <Check className="w-3 h-3 text-success" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )
                }
                onClick={() => copyText('cmd', setupCommand, 'Command copied')}
              >
                Copy
              </Button>
            </div>
            <pre
              className={`rounded-xl border border-border-subtle bg-black/65 p-2.5 text-[11.5px] font-mono text-primary overflow-x-auto whitespace-pre-wrap break-all ${
                setupRunMode === 'systemd' ? 'max-h-[135px] overflow-y-auto sidebar-flat-scroll' : ''
              }`}
            >
              {setupCommand}
            </pre>

            {setupRunMode === 'tunnel' && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[12px] text-secondary">
                  <span>2) On your own PC (keep open while viewing GUI):</span>
                  <Button
                    size="xs"
                    variant="ghost"
                    icon={
                      copiedKey === 'tunnel' ? (
                        <Check className="w-3 h-3 text-success" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )
                    }
                    onClick={() => copyText('tunnel', tunnelForwardCommand, 'SSH tunnel command copied')}
                  >
                    Copy
                  </Button>
                </div>
                <pre className="rounded-xl border border-border-subtle bg-black/65 p-2 text-[11.5px] font-mono text-primary overflow-x-auto whitespace-pre-wrap break-all">
                  {tunnelForwardCommand}
                </pre>
              </div>
            )}
          </div>

          {/* Step 4: Verify & Connect */}
          <div className="rounded-xl border border-border-subtle bg-elevated/35 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
            <div className="min-w-0 space-y-1 flex-1">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-secondary">
                Step 4 · Verify & Connect
              </div>
              <p className="text-[11.5px] text-muted">
                {setupRunMode === 'tunnel'
                  ? `Pre-fills http://127.0.0.1:${cleanSetupPort} automatically.`
                  : `Allow port ${cleanSetupPort} if needed (sudo ufw allow ${cleanSetupPort}/tcp), or use SSH Tunnel.`}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <code className="font-mono text-[11.5px] text-primary bg-black/50 px-2.5 py-1 rounded-lg border border-border-subtle">
                {verifyCommand}
              </code>
              <Button
                size="xs"
                variant="secondary"
                icon={
                  copiedKey === 'verify' ? (
                    <Check className="w-3 h-3 text-success" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )
                }
                onClick={() => copyText('verify', verifyCommand, 'Verify command copied')}
              >
                Copy
              </Button>
            </div>
          </div>
        </div>
      </Dialog>

      {/* Add Remote Server Dialog */}
      <Dialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add Remote Server"
        description={
          mode === 'agent'
            ? 'Connect your running ServerHub Agent URL and Bearer token for live telemetry.'
            : 'Save an SSH endpoint and immediately verify TCP port reachability.'
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={submitting} onClick={handleAdd}>
              {mode === 'agent' ? 'Connect Agent' : 'Add & Probe Host'}
            </Button>
          </>
        }
      >
        <form onSubmit={handleAdd} className="space-y-3.5">
          <Tabs
            variant="segmented"
            activeId={mode}
            onChange={(id) => {
              setMode(id as RemoteServerMode);
              setError('');
            }}
            tabs={[
              { id: 'agent', label: 'Lightweight Agent (Live Data)' },
              { id: 'ssh', label: 'SSH Profile (Ping Only)' },
            ]}
          />

          {error && (
            <div className="rounded-lg border border-error/40 bg-error/10 px-3 py-2 text-[13px] text-error">
              {error}
            </div>
          )}

          <Input
            label="Display Name"
            placeholder="prod-vps-1"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />

          {mode === 'agent' ? (
            <>
              <Input
                label="Agent Address (URL)"
                mono
                placeholder="http://192.168.1.50:9109"
                value={agentUrl}
                onChange={(e) => setAgentUrl(e.target.value)}
                required
              />
              <Input
                label="Agent Bearer Token"
                mono
                type="password"
                placeholder="Token used when starting serverhub-agent"
                value={agentToken}
                onChange={(e) => setAgentToken(e.target.value)}
                required
              />
              <div className="text-[11.5px] text-muted flex items-center justify-between gap-2">
                <span>Need the tiny binary?</span>
                <button
                  type="button"
                  className="text-accent hover:underline cursor-pointer"
                  onClick={() => {
                    setAddOpen(false);
                    setSetupOpen(true);
                  }}
                >
                  Open Agent Setup ({binaryTarget?.sizeBytes ? formatBytes(binaryTarget.sizeBytes) : '35 KB'})
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <Input
                    label="Hostname or IP"
                    mono
                    placeholder="192.168.1.50"
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    required
                  />
                </div>
                <Input
                  label="SSH Port"
                  mono
                  type="number"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="Username"
                  mono
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
                <Input
                  label="Key Path"
                  mono
                  value={keyPath}
                  onChange={(e) => setKeyPath(e.target.value)}
                />
              </div>
              <Input
                label="OS / Distribution"
                value={osLabel}
                onChange={(e) => setOsLabel(e.target.value)}
              />
            </>
          )}

          <Input
            label="Notes (Optional)"
            placeholder="Primary production API node"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </form>
      </Dialog>
    </div>
  );
}
