import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  KeyRound,
  Server,
  ShieldCheck,
  Terminal,
  Trash2,
  Wifi,
  XCircle,
} from 'lucide-react';
import { api } from '../../lib/api';
import { formatTimestamp } from '../../lib/format';
import { useServerHub } from '../../context/ServerHubContext';
import type { RemoteServer, SshConnectionLog, SshVerifyResult } from '../../shared/types';
import { Dialog } from '../ui/DialogAndMenu';
import { Button, Input, StatusIndicator, Switch, Tabs } from '../ui/Primitives';
import { useToast } from '../ui/Toast';

const SAFE_HOST_RE = /^[a-zA-Z0-9._:\-[\]]+$/;
const SAFE_USER_RE = /^[a-zA-Z0-9._\-]+$/;
const SAFE_KEY_RE = /^[a-zA-Z0-9._\-/\\~]+$/;

function buildSafeSshCommand(params: {
  host: string;
  port: number;
  username: string;
  keyPath: string;
}): { ok: true; command: string } | { ok: false; error: string } {
  const host = params.host.trim();
  const username = params.username.trim();
  const keyPath = params.keyPath.trim();
  const port = params.port;

  if (!host) return { ok: false, error: 'Enter a hostname or IP address.' };
  if (!SAFE_HOST_RE.test(host) || host.startsWith('-')) {
    return { ok: false, error: 'Hostname contains invalid characters.' };
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: 'Port must be an integer between 1 and 65535.' };
  }
  if (!username) return { ok: false, error: 'Enter an SSH username.' };
  if (!SAFE_USER_RE.test(username) || username.startsWith('-')) {
    return { ok: false, error: 'Username contains invalid characters.' };
  }
  if (keyPath && (!SAFE_KEY_RE.test(keyPath) || keyPath.startsWith('-'))) {
    return { ok: false, error: 'Identity key path contains invalid characters.' };
  }

  const parts = ['ssh'];
  if (keyPath) parts.push('-i', keyPath);
  if (port !== 22) parts.push('-p', String(port));
  parts.push(`${username}@${host}`);
  return { ok: true, command: parts.join(' ') };
}

export function QuickSshModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { remotes, settings, saveRemote, openTerminalSession } = useServerHub();
  const { pushToast } = useToast();

  const sshRemotes = useMemo(
    () => remotes.filter((r) => r.mode !== 'agent' && r.host),
    [remotes]
  );

  const [tab, setTab] = useState<'connect' | 'logs'>('connect');
  const [host, setHost] = useState('');
  const [port, setPort] = useState(String(settings.remoteAccess.defaultPort || 22));
  const [username, setUsername] = useState(settings.remoteAccess.defaultUser || 'ubuntu');
  const [keyPath, setKeyPath] = useState(settings.remoteAccess.defaultKeyPath || '~/.ssh/id_ed25519');
  const [saveProfile, setSaveProfile] = useState(false);
  const [verifyBeforeConnect, setVerifyBeforeConnect] = useState(true);
  const [profileName, setProfileName] = useState('');

  const [copied, setCopied] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [verifyResult, setVerifyResult] = useState<SshVerifyResult | null>(null);
  const [error, setError] = useState('');

  const [logs, setLogs] = useState<SshConnectionLog[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);

  const loadLogs = useCallback(async () => {
    setLogsLoading(true);
    try {
      const res = await api.listSshLogs(50);
      setLogs(res.logs);
    } catch {
      // ignore transient load failure
    } finally {
      setLogsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setError('');
    setCopied(false);
    setVerifyResult(null);
    setPort((prev) => prev || String(settings.remoteAccess.defaultPort || 22));
    setUsername((prev) => prev || settings.remoteAccess.defaultUser || 'ubuntu');
    setKeyPath((prev) => (prev === '' ? '' : prev || settings.remoteAccess.defaultKeyPath || '~/.ssh/id_ed25519'));
    void loadLogs();
  }, [open, loadLogs, settings.remoteAccess.defaultKeyPath, settings.remoteAccess.defaultPort, settings.remoteAccess.defaultUser]);

  // Clear stale verification result when target credentials change
  useEffect(() => {
    setVerifyResult(null);
  }, [host, port, username, keyPath]);

  const parsedPort = Number(port) || 22;
  const commandResult = useMemo(
    () => buildSafeSshCommand({ host, port: parsedPort, username, keyPath }),
    [host, keyPath, parsedPort, username]
  );

  const applySavedRemote = (remote: RemoteServer) => {
    setHost(remote.host);
    setPort(String(remote.port || 22));
    setUsername(remote.username || 'ubuntu');
    setKeyPath(remote.keyPath || '');
    setProfileName(remote.name);
    setSaveProfile(false);
    setError('');
    setTab('connect');
  };

  const applyLogEntry = (entry: SshConnectionLog) => {
    setHost(entry.host);
    setPort(String(entry.port));
    setUsername(entry.username);
    setKeyPath(entry.keyPath || '');
    setError('');
    setTab('connect');
  };

  const handleCopy = async () => {
    if (!commandResult.ok) {
      setError(commandResult.error);
      return;
    }
    try {
      await navigator.clipboard.writeText(commandResult.command);
      setCopied(true);
      pushToast('success', 'SSH command copied', commandResult.command);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      pushToast('warning', 'Copy failed', 'Select and copy the command manually.');
    }
  };

  const runVerify = useCallback(async (): Promise<SshVerifyResult | null> => {
    if (!commandResult.ok) {
      setError(commandResult.error);
      return null;
    }
    setError('');
    setVerifying(true);
    try {
      const res = await api.verifySshConnection({
        host: host.trim(),
        port: parsedPort,
        username: username.trim(),
        keyPath: keyPath.trim(),
      });
      setVerifyResult(res);
      setLogs((prev) => [res.log, ...prev.filter((l) => l.id !== res.log.id)].slice(0, 50));
      if (res.authenticated) {
        pushToast('success', 'SSH credentials verified', `${username.trim()}@${host.trim()} (${res.latencyMs ?? '—'} ms)`);
      } else if (res.reachable) {
        pushToast('warning', 'Host reachable — auth check failed', res.error || 'Interactive login may be required.');
      } else {
        pushToast('error', 'SSH host unreachable', res.error || 'Connection failed.');
      }
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to verify SSH connection.';
      setError(msg);
      return null;
    } finally {
      setVerifying(false);
    }
  }, [commandResult, host, keyPath, parsedPort, pushToast, username]);

  const launchTerminalSession = async (skipVerify = false) => {
    setError('');
    if (!commandResult.ok) {
      setError(commandResult.error);
      return;
    }
    setConnecting(true);
    try {
      let latestLatency: number | null = verifyResult?.latencyMs ?? null;
      let latestAuthMethod: 'key' | 'agent' | 'tcp-only' =
        verifyResult?.authMethod || (keyPath.trim() ? 'key' : 'agent');

      if (verifyBeforeConnect && !skipVerify) {
        const check = verifyResult || (await runVerify());
        if (!check) {
          setConnecting(false);
          return;
        }
        latestLatency = check.latencyMs;
        latestAuthMethod = check.authMethod;
        if (!check.reachable) {
          setError(check.error || 'Host is unreachable. Fix connection details or choose Connect Anyway.');
          setConnecting(false);
          return;
        }
        if (!check.authenticated && check.keyStatus === 'blocked') {
          setError(check.error || 'Blocked identity key path.');
          setConnecting(false);
          return;
        }
      }

      if (saveProfile) {
        await saveRemote({
          name: profileName.trim() || `${username.trim()}@${host.trim()}`,
          mode: 'ssh',
          host: host.trim(),
          port: parsedPort,
          username: username.trim(),
          keyPath: keyPath.trim(),
          osLabel: 'Linux',
        });
      }

      const title = `SSH · ${username.trim()}@${host.trim()}`;
      const res = await api.createTerminalSession(title);
      const sessionId = res.session.id;
      await api.execTerminalCommand(sessionId, commandResult.command);

      // Persist connection event in SQLite
      const logRes = await api
        .logSshConnection({
          host: host.trim(),
          port: parsedPort,
          username: username.trim(),
          keyPath: keyPath.trim(),
          status: 'connected',
          authMethod: latestAuthMethod,
          latencyMs: latestLatency,
          message: skipVerify
            ? 'Launched SSH terminal (verification skipped)'
            : verifyResult?.authenticated
              ? 'Launched verified SSH terminal session'
              : 'Launched SSH terminal session (interactive auth)',
        })
        .catch(() => null);
      if (logRes?.logs) setLogs(logRes.logs);

      pushToast('success', 'Opening SSH terminal', `${username.trim()}@${host.trim()}:${parsedPort}`);
      onClose();
      openTerminalSession(sessionId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to start SSH terminal session.';
      setError(msg);
      await api
        .logSshConnection({
          host: host.trim(),
          port: parsedPort,
          username: username.trim(),
          keyPath: keyPath.trim(),
          status: 'failed',
          latencyMs: null,
          message: msg,
        })
        .then((r) => setLogs(r.logs))
        .catch(() => {});
    } finally {
      setConnecting(false);
    }
  };

  const handleClearLogs = async () => {
    try {
      await api.clearSshLogs();
      setLogs([]);
      pushToast('success', 'Connection logs cleared');
    } catch (err) {
      pushToast('error', 'Failed to clear logs', err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Quick Connect SSH"
      description="Verify SSH credentials, log connections persistently, and open an instant remote terminal."
      maxWidth="max-w-2xl"
      footer={
        tab === 'connect' ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="secondary"
              icon={<ShieldCheck className="w-4 h-4" />}
              loading={verifying}
              onClick={() => void runVerify()}
              disabled={!commandResult.ok || connecting}
            >
              Verify Credentials
            </Button>
            <Button
              variant="secondary"
              icon={copied ? <Check className="w-4 h-4 text-success" /> : <Copy className="w-4 h-4" />}
              onClick={handleCopy}
              disabled={!commandResult.ok}
            >
              Copy
            </Button>
            <Button
              variant="primary"
              icon={<Terminal className="w-4 h-4" />}
              loading={connecting}
              onClick={() => void launchTerminalSession(false)}
            >
              Connect Terminal
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="ghost"
              icon={<Trash2 className="w-4 h-4 text-error" />}
              onClick={handleClearLogs}
              disabled={logs.length === 0}
            >
              Clear Logs
            </Button>
            <Button variant="primary" onClick={() => setTab('connect')}>
              Back to Connect
            </Button>
          </>
        )
      }
    >
      <div className="space-y-3.5">
        <Tabs
          variant="segmented"
          activeId={tab}
          onChange={(id) => setTab(id as 'connect' | 'logs')}
          tabs={[
            { id: 'connect', label: 'Quick Connect', icon: <Terminal className="w-3.5 h-3.5" /> },
            { id: 'logs', label: 'Connection Log', icon: <Clock className="w-3.5 h-3.5" />, count: logs.length },
          ]}
        />

        {tab === 'connect' ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void launchTerminalSession(false);
            }}
            className="space-y-3.5"
          >
            {sshRemotes.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-secondary flex items-center gap-1.5">
                  <Server className="w-3.5 h-3.5" />
                  Saved SSH Hosts
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[120px] overflow-y-auto sidebar-flat-scroll pr-0.5">
                  {sshRemotes.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => applySavedRemote(r)}
                      className={`server-card-spring text-left rounded-xl px-3 py-2 border cursor-pointer transition-colors ${
                        host === r.host && Number(port) === r.port && username === r.username
                          ? 'border-accent bg-accent/12'
                          : 'border-border-subtle bg-elevated/40 hover:border-border-strong'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12.5px] font-semibold text-primary truncate">{r.name}</span>
                        <StatusIndicator status={r.status} />
                      </div>
                      <div className="mt-0.5 flex items-center justify-between text-[11px] font-mono text-secondary">
                        <span className="truncate">
                          {r.username}@{r.host}:{r.port}
                        </span>
                        <span className="shrink-0 ml-1 text-muted">
                          {r.latencyMs !== null ? `${r.latencyMs}ms` : ''}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-error/40 bg-error/10 px-3 py-2 text-[12.5px] text-error flex flex-wrap items-center justify-between gap-2">
                <span>{error}</span>
                {commandResult.ok && (
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() => void launchTerminalSession(true)}
                  >
                    Connect Anyway
                  </Button>
                )}
              </div>
            )}

            {verifyResult && (
              <div
                className={`rounded-xl border px-3.5 py-2.5 text-[12px] space-y-1 ${
                  verifyResult.authenticated
                    ? 'border-success/40 bg-success/10 text-success'
                    : verifyResult.reachable
                      ? 'border-warning/40 bg-warning/10 text-warning'
                      : 'border-error/40 bg-error/10 text-error'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                  <span className="flex items-center gap-1.5">
                    {verifyResult.authenticated ? (
                      <CheckCircle2 className="w-4 h-4" />
                    ) : verifyResult.reachable ? (
                      <AlertTriangle className="w-4 h-4" />
                    ) : (
                      <XCircle className="w-4 h-4" />
                    )}
                    {verifyResult.authenticated
                      ? 'Credentials Verified'
                      : verifyResult.reachable
                        ? 'Host Reachable (Interactive Auth Required)'
                        : 'Verification Failed'}
                  </span>
                  <span className="font-mono text-[11px] opacity-90">
                    {verifyResult.latencyMs !== null ? `${verifyResult.latencyMs} ms` : 'offline'} · key:{' '}
                    {verifyResult.keyStatus}
                  </span>
                </div>
                {verifyResult.banner && (
                  <div className="font-mono text-[11px] text-secondary truncate">Banner: {verifyResult.banner}</div>
                )}
                {verifyResult.error && (
                  <div className="text-[11.5px] opacity-90">{verifyResult.error}</div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="sm:col-span-3">
                <Input
                  label="Hostname or IP"
                  mono
                  placeholder="192.168.1.50 or vps.example.com"
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  autoFocus
                  required
                />
              </div>
              <Input
                label="Port"
                mono
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={(e) => setPort(e.target.value)}
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="Username"
                mono
                placeholder="ubuntu"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
              <Input
                label="Identity Key (Optional, inside ~)"
                mono
                placeholder="~/.ssh/id_ed25519"
                value={keyPath}
                onChange={(e) => setKeyPath(e.target.value)}
              />
            </div>

            <div className="rounded-xl border border-border-subtle bg-elevated/35 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="text-[12px] text-secondary flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-accent" />
                  Verify host & credentials before connecting
                </div>
                <Switch
                  checked={verifyBeforeConnect}
                  onChange={setVerifyBeforeConnect}
                  label="Verify before connecting"
                />
              </div>
              <div className="pt-2 border-t border-border-subtle flex items-center justify-between gap-3">
                <div className="text-[12px] text-secondary flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-accent" />
                  Save this host to Remote Servers
                </div>
                <Switch checked={saveProfile} onChange={setSaveProfile} label="Save SSH profile" />
              </div>
              {saveProfile && (
                <Input
                  placeholder="Display name (e.g. prod-api)"
                  aria-label="SSH profile display name"
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                />
              )}
            </div>

            <div className="space-y-1">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-secondary flex items-center gap-1.5">
                <Wifi className="w-3 h-3" />
                Command Preview
              </div>
              <pre className="rounded-xl border border-border-subtle bg-black/60 px-3 py-2 text-[12px] font-mono text-primary overflow-x-auto whitespace-pre-wrap break-all">
                {commandResult.ok ? commandResult.command : `ssh ${username || 'user'}@${host || '<host>'}`}
              </pre>
            </div>
          </form>
        ) : (
          <div className="space-y-2">
            {logsLoading ? (
              <div className="space-y-2">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-[58px] rounded-xl apple-skeleton" />
                ))}
              </div>
            ) : logs.length === 0 ? (
              <div className="rounded-xl border border-border-subtle bg-elevated/30 p-8 text-center space-y-1">
                <Clock className="w-5 h-5 text-muted mx-auto" />
                <div className="text-[13px] font-medium text-primary">No SSH connection logs yet</div>
                <div className="text-[12px] text-muted">
                  Verification checks and launched SSH sessions are saved automatically.
                </div>
              </div>
            ) : (
              <div className="space-y-2 max-h-[340px] overflow-y-auto sidebar-flat-scroll pr-0.5">
                {logs.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => applyLogEntry(entry)}
                    className="w-full text-left rounded-xl border border-border-subtle bg-elevated/35 hover:border-border-strong px-3.5 py-2.5 cursor-pointer transition-colors"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`inline-block w-2 h-2 rounded-full shrink-0 ${
                            entry.status === 'verified'
                              ? 'bg-success'
                              : entry.status === 'connected'
                                ? 'bg-accent'
                                : 'bg-error'
                          }`}
                        />
                        <span className="font-mono text-[12.5px] font-semibold text-primary truncate">
                          {entry.username}@{entry.host}:{entry.port}
                        </span>
                        <span className="text-[11px] font-mono uppercase px-1.5 py-0.5 rounded bg-elevated text-secondary">
                          {entry.status}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[11px] font-mono text-muted shrink-0">
                        {entry.latencyMs !== null && <span>{entry.latencyMs} ms</span>}
                        <span>{formatTimestamp(entry.createdAt, settings.logs.timestampFormat)}</span>
                      </div>
                    </div>
                    <div className="mt-1 text-[11.5px] text-secondary truncate">{entry.message}</div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}
