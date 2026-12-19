import React, { useMemo, useState } from 'react';
import {
  Database,
  Edit3,
  GitBranch,
  Layers,
  Play,
  Plus,
  RotateCw,
  Sparkles,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ManagedServer, ServerGroup } from '../shared/types';
import { api } from '../lib/api';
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
    refreshAll,
    setAddServerModalOpen,
    setImportConfigModalOpen,
  } = useServerHub();
  const { pushToast } = useToast();

  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<ServerGroup | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [rootPath, setRootPath] = useState('.');
  const [pickedServerIds, setPickedServerIds] = useState<string[]>([]);
  const [chainSequential, setChainSequential] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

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

  const openCreateModal = () => {
    setEditingGroup(null);
    setName('');
    setDescription('');
    setRootPath('.');
    setPickedServerIds([]);
    setChainSequential(false);
    setFormOpen(true);
  };

  const openEditModal = (g: ServerGroup) => {
    setEditingGroup(g);
    setName(g.name);
    setDescription(g.description);
    setRootPath(g.rootPath || '.');
    const syncedIds = Array.from(
      new Set([
        ...g.serverIds,
        ...servers.filter((s) => s.groupId === g.id).map((s) => s.id),
      ])
    ).filter((id) => servers.some((s) => s.id === id));
    setPickedServerIds(syncedIds);
    setChainSequential(false);
    setFormOpen(true);
  };

  const handleSaveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const nextDeps = chainSequential
        ? pickedServerIds.map((id, idx) => ({
            serverId: id,
            dependsOn: idx > 0 ? [pickedServerIds[idx - 1]] : [],
          }))
        : editingGroup
          ? editingGroup.dependencies.filter(
              (d) => pickedServerIds.includes(d.serverId) && d.dependsOn.every((dep) => pickedServerIds.includes(dep))
            )
          : [];
      await saveGroup({
        id: editingGroup?.id,
        name: name.trim(),
        description: description.trim(),
        rootPath: rootPath.trim() || '.',
        serverIds: pickedServerIds,
        dependencies: nextDeps,
      });
      pushToast('success', editingGroup ? 'Project group updated' : 'Project group created', name.trim());
      setFormOpen(false);
    } catch (err) {
      pushToast('error', 'Failed to save group', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleGroupAction = async (groupId: string, action: 'start' | 'stop' | 'restart') => {
    setBusyAction(`${groupId}-${action}`);
    try {
      const res = await groupAction(groupId, action);
      const failed = (res.results || []).filter((r) => !r.ok);
      if (failed.length > 0) {
        pushToast(
          'warning',
          `Group ${action} completed with ${failed.length} error(s)`,
          failed.map((f) => `${f.name}: ${f.error || 'failed'}`).join(' · ')
        );
      } else {
        const count = res.results?.length ?? memberServers.length;
        pushToast('success', `Group ${action} succeeded`, `${count} service${count === 1 ? '' : 's'} updated.`);
      }
    } catch (err) {
      pushToast('error', `Group ${action} failed`, err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction(null);
    }
  };

  const handleAutoIsolateGroup = async (groupId: string) => {
    setBusyAction(`${groupId}-isolate`);
    try {
      const res = await api.autoIsolatePartitions({
        groupId,
        redis: true,
        database: true,
        qdrant: true,
      });
      await refreshAll();
      pushToast(
        'success',
        `Isolated ${res.updatedCount} service${res.updatedCount === 1 ? '' : 's'}`,
        res.collisions.length === 0 ? 'Each server has unique Redis / DB / Qdrant partitions.' : `${res.collisions.length} collision(s) remain.`
      );
    } catch (err) {
      pushToast('error', 'Partition isolation failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyAction(null);
    }
  };

  const renderPartitionSummary = (s: ManagedServer) => {
    const p = s.partitions;
    if (!p) return null;
    const tags: string[] = [];
    if (p.redis?.enabled) tags.push(`Redis db${p.redis.dbIndex}`);
    if (p.database?.enabled) tags.push(`${p.database.engine}:${p.database.databaseName}`);
    if (p.qdrant?.enabled) tags.push(`Qdrant ${p.qdrant.collectionPrefix}*`);
    if (tags.length === 0) return null;
    return (
      <div className="flex flex-wrap items-center gap-1.5 mt-1">
        {tags.map((t) => (
          <span
            key={t}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-border-subtle bg-elevated/60 font-mono text-[10px] text-secondary"
          >
            <Database className="w-2.5 h-2.5 text-accent" />
            {t}
          </span>
        ))}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="page-title">Groups</h1>
          <p className="text-[14px] text-secondary mt-1">
            Organize related services into project stacks with isolated partitions, dependency order, and bulk controls.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" icon={<Upload className="w-4 h-4" />} onClick={() => setImportConfigModalOpen(true)}>
            Import Stack
          </Button>
          <Button variant="primary" icon={<Plus className="w-4 h-4" />} onClick={openCreateModal}>
            Create Group
          </Button>
        </div>
      </div>

      {groups.length === 0 ? (
        <EmptyState
          icon={<Layers className="w-5 h-5" />}
          title="No project groups yet"
          description="Group multiple servers (such as API, frontend client, worker, Redis, and Qdrant) to start, stop, isolate partitions, and inspect them together."
          primaryAction={
            <Button variant="primary" icon={<Plus className="w-4 h-4" />} onClick={openCreateModal}>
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
              const isolatedCount = gServers.filter(
                (s) => s.partitions?.redis?.enabled || s.partitions?.database?.enabled || s.partitions?.qdrant?.enabled
              ).length;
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
                    <span>
                      {gServers.length} services{isolatedCount > 0 ? ` · ${isolatedCount} partitioned` : ''}
                    </span>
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
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => openEditModal(activeGroup)}
                    icon={<Edit3 className="w-3.5 h-3.5" />}
                  >
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      try {
                        await deleteGroup(activeGroup.id);
                        pushToast('info', `Deleted group "${activeGroup.name}"`);
                      } catch (err) {
                        pushToast('error', 'Failed to delete group', err instanceof Error ? err.message : undefined);
                      }
                    }}
                    icon={<Trash2 className="w-3.5 h-3.5 text-error" />}
                  >
                    Delete
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Play className="w-3.5 h-3.5" />}
                  disabled={memberServers.length === 0}
                  loading={busyAction === `${activeGroup.id}-start`}
                  onClick={() => void handleGroupAction(activeGroup.id, 'start')}
                >
                  Start All
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Square className="w-3.5 h-3.5" />}
                  disabled={memberServers.length === 0}
                  loading={busyAction === `${activeGroup.id}-stop`}
                  onClick={() => void handleGroupAction(activeGroup.id, 'stop')}
                >
                  Stop All
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  icon={<RotateCw className="w-3.5 h-3.5" />}
                  disabled={memberServers.length === 0}
                  loading={busyAction === `${activeGroup.id}-restart`}
                  onClick={() => void handleGroupAction(activeGroup.id, 'restart')}
                >
                  Restart All
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  icon={<Sparkles className="w-3.5 h-3.5 text-accent" />}
                  disabled={memberServers.length === 0}
                  loading={busyAction === `${activeGroup.id}-isolate`}
                  onClick={() => void handleAutoIsolateGroup(activeGroup.id)}
                >
                  Auto-Isolate Partitions
                </Button>
              </div>

              {/* Member Services & Dependencies */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-[13px] font-medium text-secondary">
                  <div className="flex items-center gap-2">
                    <GitBranch className="w-4 h-4" />
                    <span>Services & Startup Sequence ({memberServers.length})</span>
                  </div>
                </div>

                {memberServers.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-border-subtle p-6 text-center text-[13px] text-muted space-y-2">
                    <div>No servers are assigned to this group yet.</div>
                    <Button size="xs" variant="secondary" onClick={() => openEditModal(activeGroup)}>
                      Assign Servers
                    </Button>
                  </div>
                ) : (
                  <div className="rounded-lg border border-border-subtle divide-y divide-border-subtle">
                    {memberServers.map((s, idx) => {
                      const depEntry = activeGroup.dependencies.find((d) => d.serverId === s.id);
                      const currentDep = depEntry?.dependsOn?.[0] || '';
                      const otherMembers = memberServers.filter((m) => m.id !== s.id);
                      return (
                        <div key={s.id} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <span className="text-[11px] font-mono text-muted w-6 shrink-0">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <RuntimeIcon runtime={s.runtime} size="sm" />
                            <div className="min-w-0">
                              <div className="text-[13px] font-medium text-primary truncate">{s.name}</div>
                              <div className="text-[11px] font-mono text-muted truncate">
                                {s.port ? `Port ${s.port} / ` : ''}
                                {s.command}
                              </div>
                              {renderPartitionSummary(s)}
                            </div>
                          </div>
                          <div className="flex items-center gap-2.5 shrink-0">
                            {otherMembers.length > 0 && (
                              <Select
                                ariaLabel={`Dependency for ${s.name}`}
                                value={currentDep}
                                onChange={async (depId) => {
                                  try {
                                    const nextDeps = activeGroup.dependencies.filter((d) => d.serverId !== s.id);
                                    if (depId) {
                                      nextDeps.push({ serverId: s.id, dependsOn: [depId] });
                                    }
                                    await saveGroup({ ...activeGroup, dependencies: nextDeps });
                                    pushToast('info', 'Dependency order updated');
                                  } catch (err) {
                                    pushToast('error', 'Failed to update order', err instanceof Error ? err.message : undefined);
                                  }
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
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingGroup ? `Edit ${editingGroup.name}` : 'Create Project Group'}
        description="Group servers into a cohesive stack for bulk lifecycle control and isolated partitions."
        footer={
          <>
            <Button variant="ghost" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={saving} onClick={handleSaveGroup} disabled={!name.trim()}>
              {editingGroup ? 'Save Group' : 'Create Group'}
            </Button>
          </>
        }
      >
        <form onSubmit={handleSaveGroup} className="space-y-4">
          <Input
            label="Group Name"
            placeholder="e.g. Core Stack"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <Input
            label="Description"
            placeholder="API, frontend, Redis, DB, and Qdrant"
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
              <div className="rounded-lg border border-border-subtle p-2.5 max-h-44 overflow-y-auto space-y-2">
                {servers.map((s) => (
                  <Checkbox
                    key={s.id}
                    label={`${s.name} (${s.runtime}${s.port ? ` :${s.port}` : ''})`}
                    checked={pickedServerIds.includes(s.id)}
                    onChange={(checked) =>
                      setPickedServerIds((prev) =>
                        checked ? [...prev, s.id] : prev.filter((id) => id !== s.id)
                      )
                    }
                  />
                ))}
              </div>
              {pickedServerIds.length > 1 && (
                <Checkbox
                  label="Start selected services sequentially (in order listed)"
                  checked={chainSequential}
                  onChange={setChainSequential}
                />
              )}
            </div>
          )}
        </form>
      </Dialog>
    </div>
  );
}
