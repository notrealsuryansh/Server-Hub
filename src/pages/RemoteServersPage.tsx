import React, { useMemo, useState } from 'react';
import { Globe, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { formatTimestamp } from '../lib/format';
import { useServerHub } from '../context/ServerHubContext';
import { Dialog } from '../components/ui/DialogAndMenu';
import { Button, EmptyState, Input, SearchField, StatusIndicator, Tabs } from '../components/ui/Primitives';
import { useToast } from '../components/ui/Toast';

export function RemoteServersPage() {
  const { remotes, settings, saveRemote, probeRemote, deleteRemote } = useServerHub();
  const { pushToast } = useToast();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'online' | 'offline'>('all');
  const [addOpen, setAddOpen] = useState(false);

  const [name, setName] = useState('');
  const [host, setHost] = useState('');
  const [port, setPort] = useState(String(settings.remoteAccess.defaultPort || 22));
  const [username, setUsername] = useState(settings.remoteAccess.defaultUser || 'ubuntu');
  const [keyPath, setKeyPath] = useState(settings.remoteAccess.defaultKeyPath || '~/.ssh/id_ed25519');
  const [osLabel, setOsLabel] = useState('Ubuntu 24.04 LTS');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return remotes.filter((r) => {
      if (filter !== 'all' && r.status !== filter) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.host.toLowerCase().includes(q) ||
        r.username.toLowerCase().includes(q)
      );
    });
  }, [filter, remotes, search]);

  const active = useMemo(
    () => filtered.find((r) => r.id === selectedId) || filtered[0] || null,
    [filtered, selectedId]
  );

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await saveRemote({
        name: name.trim(),
        host: host.trim(),
        port: Number(port) || 22,
        username: username.trim(),
        keyPath: keyPath.trim(),
        osLabel: osLabel.trim(),
        notes: notes.trim(),
      });
      pushToast('success', 'Remote server added', `${username}@${host}`);
      setAddOpen(false);
      setName('');
      setHost('');
      setNotes('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add remote server');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="page-title">Remote Servers</h1>
          <p className="text-[14px] text-secondary mt-1">
            Manage SSH host profiles, verify TCP reachability, and inspect connection latency.
          </p>
        </div>
        <Button variant="primary" icon={<Plus className="w-4 h-4" />} onClick={() => setAddOpen(true)}>
          Add Remote Server
        </Button>
      </div>

      {remotes.length === 0 ? (
        <EmptyState
          icon={<Globe className="w-5 h-5" />}
          title="No remote servers configured"
          description="Add SSH host profiles to track server endpoints, check live TCP port reachability, and organize your remote fleet."
          primaryAction={
            <Button variant="primary" icon={<Plus className="w-4 h-4" />} onClick={() => setAddOpen(true)}>
              Add Remote Server
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-5 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <SearchField
                value={search}
                onChange={setSearch}
                placeholder="Search remote hosts..."
                className="flex-1 min-w-[180px]"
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
            </div>

            <div className="space-y-2.5">
              {filtered.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedId(r.id)}
                  className={`w-full text-left rounded-xl border p-4 bg-surface cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2 ${
                    active?.id === r.id
                      ? 'border-accent'
                      : 'border-border-subtle hover:border-border-strong'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[14px] font-semibold text-primary truncate">{r.name}</div>
                      <div className="text-[12px] font-mono text-secondary truncate">
                        {r.username}@{r.host}:{r.port}
                      </div>
                    </div>
                    <StatusIndicator status={r.status} />
                  </div>
                  <div className="mt-3 pt-2.5 border-t border-border-subtle flex items-center justify-between text-[12px] text-muted">
                    <span>{r.osLabel}</span>
                    <span className="font-mono tabular-nums">
                      {r.latencyMs !== null ? `${r.latencyMs} ms` : '—'}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {active && (
            <div className="lg:col-span-7 rounded-xl border border-border-subtle bg-surface p-5 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2.5">
                    <h2 className="text-[18px] font-semibold text-primary">{active.name}</h2>
                    <StatusIndicator status={active.status} />
                  </div>
                  <div className="text-[13px] font-mono text-secondary mt-1">
                    ssh -i {active.keyPath} {active.username}@{active.host} -p {active.port}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<RefreshCw className="w-3.5 h-3.5" />}
                    onClick={() => probeRemote(active.id)}
                  >
                    Test Connection
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<Trash2 className="w-3.5 h-3.5 text-error" />}
                    onClick={() => deleteRemote(active.id)}
                  >
                    Remove
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-lg border border-border-subtle bg-elevated/40 p-3">
                  <div className="text-[12px] text-muted">TCP Latency</div>
                  <div className="text-[18px] font-semibold font-mono tabular-nums text-primary mt-1">
                    {active.latencyMs !== null ? `${active.latencyMs} ms` : '—'}
                  </div>
                </div>
                <div className="rounded-lg border border-border-subtle bg-elevated/40 p-3">
                  <div className="text-[12px] text-muted">Port & Auth</div>
                  <div className="text-[14px] font-mono text-primary mt-1 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-accent" />
                    SSH :{active.port}
                  </div>
                </div>
                <div className="rounded-lg border border-border-subtle bg-elevated/40 p-3">
                  <div className="text-[12px] text-muted">Last Checked</div>
                  <div className="text-[13px] font-mono tabular-nums text-primary mt-1">
                    {active.lastCheckedAt
                      ? formatTimestamp(active.lastCheckedAt, settings.logs.timestampFormat)
                      : 'Never'}
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-border-subtle divide-y divide-border-subtle text-[13px]">
                <div className="px-3.5 py-2.5 flex justify-between">
                  <span className="text-secondary">Host Address</span>
                  <span className="font-mono text-primary">{active.host}</span>
                </div>
                <div className="px-3.5 py-2.5 flex justify-between">
                  <span className="text-secondary">SSH User</span>
                  <span className="font-mono text-primary">{active.username}</span>
                </div>
                <div className="px-3.5 py-2.5 flex justify-between">
                  <span className="text-secondary">Identity Key</span>
                  <span className="font-mono text-primary">{active.keyPath}</span>
                </div>
                <div className="px-3.5 py-2.5 flex justify-between">
                  <span className="text-secondary">Operating System</span>
                  <span className="text-primary">{active.osLabel}</span>
                </div>
                {active.notes && (
                  <div className="px-3.5 py-2.5">
                    <div className="text-secondary mb-1">Notes</div>
                    <div className="text-primary text-[13px]">{active.notes}</div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <Dialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add Remote Server"
        description="Save an SSH endpoint and immediately verify TCP port reachability."
        footer={
          <>
            <Button variant="ghost" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={submitting} onClick={handleAdd}>
              Add & Probe Host
            </Button>
          </>
        }
      >
        <form onSubmit={handleAdd} className="space-y-3.5">
          {error && (
            <div className="rounded-lg border border-error/40 bg-error/10 px-3 py-2 text-[13px] text-error">
              {error}
            </div>
          )}
          <Input
            label="Display Name"
            placeholder="prod-api"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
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
