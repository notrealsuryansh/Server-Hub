import React, { useMemo, useState } from 'react';
import { GitBranch, Layers, Play, Plus, RotateCw, Square, Trash2, Upload } from 'lucide-react';
import { formatMb } from '../lib/format';
import { useServerHub } from '../context/ServerHubContext';
import { Dialog } from '../components/ui/DialogAndMenu';
import { Button, Checkbox, EmptyState, Input, Select, StatusIndicator } from '../components/ui/Primitives';
import { RuntimeIcon } from '../components/ui/RuntimeIcon';
import { useToast } from '../components/ui/Toast';

export function GroupsPage() {
  const {
    groups,
    servers,
    saveGroup,
    deleteGroup,
    groupAction,
    startServer,
    stopServer,
    setAddServerModalOpen,
    setImportConfigModalOpen,
  } = useServerHub();
  const { pushToast } = useToast();

  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [rootPath, setRootPath] = useState('.');
  const [pickedServerIds, setPickedServerIds] = useState<string[]>([]);

  const activeGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) || groups[0] || null,
    [groups, selectedGroupId]
  );

  const memberServers = useMemo(() => {
    if (!activeGroup) return [];
    return servers.filter(
      (s) => s.groupId === activeGroup.id || activeGroup.serverIds.includes(s.id)
    );
  }, [activeGroup, servers]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await saveGroup({
      name: name.trim(),
      description: description.trim(),
      rootPath: rootPath.trim() || '.',
      serverIds: pickedServerIds,
      dependencies: pickedServerIds.map((id, idx) => ({
        serverId: id,
        dependsOn: idx > 0 ? [pickedServerIds[idx - 1]] : [],
      })),
    });
    pushToast('success', 'Project group created', name.trim());
    setName('');
    setDescription('');
    setPickedServerIds([]);
    setCreateOpen(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="page-title">Groups</h1>
          <p className="text-[14px] text-secondary mt-1">
            Organize related services into project stacks with dependency order and bulk controls.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" icon={<Upload className="w-4 h-4" />} onClick={() => setImportConfigModalOpen(true)}>
            Import Stack
          </Button>
          <Button variant="primary" icon={<Plus className="w-4 h-4" />} onClick={() => setCreateOpen(true)}>
            Create Group
          </Button>
        </div>
      </div>

      {groups.length === 0 ? (
        <EmptyState
          icon={<Layers className="w-5 h-5" />}
          title="No project groups yet"
          description="Group multiple servers (such as API, frontend client, worker, and database) to start, stop, and inspect them together."
          primaryAction={
            <Button variant="primary" icon={<Plus className="w-4 h-4" />} onClick={() => setCreateOpen(true)}>
              Create Group
            </Button>
          }
          secondaryAction={
            servers.length === 0 ? (
              <Button variant="outline" onClick={() => setAddServerModalOpen(true)}>
                Add First Server
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Group List */}
          <div className="lg:col-span-5 space-y-3">
            {groups.map((g) => {
              const gServers = servers.filter((s) => s.groupId === g.id || g.serverIds.includes(s.id));
              const running = gServers.filter((s) => s.status === 'running').length;
              const cpu = gServers.reduce((acc, s) => acc + (s.status === 'running' ? s.cpuPercent : 0), 0);
              const ram = gServers.reduce((acc, s) => acc + (s.status === 'running' ? s.ramMb : 0), 0);
              const selected = activeGroup?.id === g.id;

              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setSelectedGroupId(g.id)}
                  className={`w-full text-left rounded-xl border p-4 bg-surface transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2 ${
                    selected ? 'border-accent' : 'border-border-subtle hover:border-border-strong'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[15px] font-semibold text-primary truncate">{g.name}</div>
                      <div className="text-[12px] text-secondary mt-0.5 truncate">
                        {g.description || g.rootPath}
                      </div>
                    </div>
                    <StatusIndicator
                      status={running > 0 ? 'running' : 'stopped'}
                      label={running > 0 ? `${running}/${gServers.length} running` : 'Stopped'}
                    />
                  </div>
                  <div className="mt-4 pt-3 border-t border-border-subtle flex items-center justify-between text-[12px] font-mono tabular-nums text-secondary">
                    <span>{gServers.length} services</span>
                    <span>CPU {cpu.toFixed(1)}% · RAM {formatMb(ram)}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Group Detail */}
          {activeGroup && (
            <div className="lg:col-span-7 rounded-xl border border-border-subtle bg-surface p-5 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-[18px] font-semibold text-primary">{activeGroup.name}</h2>
                  <p className="text-[13px] text-secondary mt-0.5">
                    {activeGroup.description || 'Project stack group'}
                  </p>
                  <div className="text-[12px] font-mono text-muted mt-1">{activeGroup.rootPath}</div>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => deleteGroup(activeGroup.id)}
                  icon={<Trash2 className="w-3.5 h-3.5 text-error" />}
                >
                  Delete
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Play className="w-3.5 h-3.5" />}
                  disabled={memberServers.length === 0}
                  onClick={() => groupAction(activeGroup.id, 'start')}
                >
                  Start All
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Square className="w-3.5 h-3.5" />}
                  disabled={memberServers.length === 0}
                  onClick={() => groupAction(activeGroup.id, 'stop')}
                >
                  Stop All
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  icon={<RotateCw className="w-3.5 h-3.5" />}
                  disabled={memberServers.length === 0}
                  onClick={() => groupAction(activeGroup.id, 'restart')}
                >
                  Restart All
                </Button>
              </div>

              {/* Member Services & Dependencies */}
              <div className="space-y-2.5">
                <div className="flex items-center gap-2 text-[13px] font-medium text-secondary">
                  <GitBranch className="w-4 h-4" />
                  <span>Services & Startup Sequence ({memberServers.length})</span>
                </div>

                {memberServers.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-border-subtle p-6 text-center text-[13px] text-muted">
                    No servers are assigned to this group yet. Edit a server to assign it here.
                  </div>
                ) : (
                  <div className="rounded-lg border border-border-subtle divide-y divide-border-subtle">
                    {memberServers.map((s, idx) => {
                      const depEntry = activeGroup.dependencies.find((d) => d.serverId === s.id);
                      const currentDep = depEntry?.dependsOn?.[0] || '';
                      const otherMembers = memberServers.filter((m) => m.id !== s.id);
                      return (
                        <div key={s.id} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="text-[11px] font-mono text-muted w-5">0{idx + 1}</span>
                            <RuntimeIcon runtime={s.runtime} size="sm" />
                            <div className="min-w-0">
                              <div className="text-[13px] font-medium text-primary truncate">{s.name}</div>
                              <div className="text-[11px] font-mono text-muted truncate">
                                {s.port ? `Port ${s.port} / ` : ''}
                                {s.command}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-2.5 shrink-0">
                            {otherMembers.length > 0 && (
                              <Select
                                ariaLabel={`Dependency for ${s.name}`}
                                value={currentDep}
                                onChange={async (depId) => {
                                  const nextDeps = activeGroup.dependencies.filter((d) => d.serverId !== s.id);
                                  if (depId) {
                                    nextDeps.push({ serverId: s.id, dependsOn: [depId] });
                                  }
                                  await saveGroup({ ...activeGroup, dependencies: nextDeps });
                                  pushToast('info', 'Dependency order updated');
                                }}
                                options={[
                                  { value: '', label: 'Starts independently' },
                                  ...otherMembers.map((m) => ({
                                    value: m.id,
                                    label: `After ${m.name}`,
                                  })),
                                ]}
                                className="w-40"
                              />
                            )}
                            <StatusIndicator status={s.status} />
                            {s.status === 'running' ? (
                              <Button size="xs" variant="ghost" onClick={() => stopServer(s.id)} aria-label={`Stop ${s.name}`}>
                                <Square className="w-3.5 h-3.5 text-error" />
                              </Button>
                            ) : (
                              <Button size="xs" variant="ghost" onClick={() => startServer(s.id)} aria-label={`Start ${s.name}`}>
                                <Play className="w-3.5 h-3.5 text-success" />
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Project Group"
        description="Group servers into a cohesive stack for bulk lifecycle control."
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={handleCreate} disabled={!name.trim()}>
              Create Group
            </Button>
          </>
        }
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <Input
            label="Group Name"
            placeholder="e.g. Core Stack"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <Input
            label="Description"
            placeholder="API, frontend, and background workers"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <Input
            label="Root Path"
            mono
            value={rootPath}
            onChange={(e) => setRootPath(e.target.value)}
          />

          {servers.length > 0 && (
            <div className="space-y-2">
              <div className="text-[13px] font-medium text-primary">Assign Configured Servers</div>
              <div className="rounded-lg border border-border-subtle p-2.5 max-h-40 overflow-y-auto space-y-2">
                {servers.map((s) => (
                  <Checkbox
                    key={s.id}
                    label={`${s.name} (${s.runtime})`}
                    checked={pickedServerIds.includes(s.id)}
                    onChange={(checked) =>
                      setPickedServerIds((prev) =>
                        checked ? [...prev, s.id] : prev.filter((id) => id !== s.id)
                      )
                    }
                  />
                ))}
              </div>
            </div>
          )}
        </form>
      </Dialog>
    </div>
  );
}
