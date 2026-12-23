import { useCallback, useEffect, useMemo, useState } from 'react';
import { Cpu, GitFork, RefreshCw, ShieldAlert, Skull } from 'lucide-react';
import type { AiProcessTelemetryResponse, ProcessInfo } from '../shared/types';
import { api } from '../lib/api';
import { formatMb } from '../lib/format';
import { AiTelemetryPanel } from '../components/processes/AiTelemetryPanel';
import { DataTable, type Column } from '../components/ui/DataTable';
import { Dialog } from '../components/ui/DialogAndMenu';
import { Button, FilterBar, SearchField, Switch } from '../components/ui/Primitives';
import { useToast } from '../components/ui/Toast';
import { useServerHub } from '../context/ServerHubContext';

export function ProcessesPage() {
  const { pushToast } = useToast();
  const { navigateToLogs } = useServerHub();
  const [processes, setProcesses] = useState<ProcessInfo[]>([]);
  const [aiTelemetry, setAiTelemetry] = useState<AiProcessTelemetryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [hierarchyMode, setHierarchyMode] = useState(false);
  const [onlyManaged, setOnlyManaged] = useState(false);
  const [onlyLocalAi, setOnlyLocalAi] = useState(false);
  const [aiRuntimeFilter, setAiRuntimeFilter] = useState<'all' | 'ollama' | 'llama-cpp'>('all');
  const [unloadingOllamaModel, setUnloadingOllamaModel] = useState<string | null>(null);
  const [unloadingAllOllama, setUnloadingAllOllama] = useState(false);
  const [confirmKill, setConfirmKill] = useState<ProcessInfo | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.listProcesses();
      setProcesses(res.processes);
      if (res.aiTelemetry) setAiTelemetry(res.aiTelemetry);
    } catch (err) {
      pushToast('error', 'Failed to list OS processes', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 4000);
    return () => clearInterval(timer);
  }, [load]);

  const depthMap = useMemo(() => {
    const pidSet = new Set(processes.map((p) => p.pid));
    const ppidMap = new Map(processes.map((p) => [p.pid, p.ppid]));
    const depths = new Map<number, number>();

    for (const p of processes) {
      let depth = 0;
      let curr = p.ppid;
      const seen = new Set<number>([p.pid]);
      while (pidSet.has(curr) && !seen.has(curr) && depth < 6) {
        seen.add(curr);
        depth += 1;
        curr = ppidMap.get(curr) || 0;
      }
      depths.set(p.pid, depth);
    }
    return depths;
  }, [processes]);

  const localAiCount = useMemo(
    () => processes.filter((p) => p.aiRuntime === 'ollama' || p.aiRuntime === 'llama-cpp').length,
    [processes]
  );

  const isQuickAiFiltered = onlyLocalAi || aiRuntimeFilter !== 'all';

  const handleToggleQuickAiFilter = () => {
    if (isQuickAiFiltered) {
      setOnlyLocalAi(false);
      setAiRuntimeFilter('all');
    } else {
      setOnlyLocalAi(true);
      setAiRuntimeFilter('all');
      setOnlyManaged(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = processes.filter((p) => {
      if (onlyManaged && !p.managedServerId) return false;
      if (aiRuntimeFilter !== 'all' && p.aiRuntime !== aiRuntimeFilter) return false;
      if (onlyLocalAi && !p.aiRuntime) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.command.toLowerCase().includes(q) ||
        String(p.pid).includes(q) ||
        p.user.toLowerCase().includes(q)
      );
    });
    if (hierarchyMode) {
      list = [...list].sort((a, b) => a.ppid - b.ppid || a.pid - b.pid);
    }
    return list;
  }, [aiRuntimeFilter, hierarchyMode, onlyLocalAi, onlyManaged, processes, search]);

  const handleKill = async (proc: ProcessInfo, signal: 'SIGTERM' | 'SIGKILL') => {
    try {
      await api.killProcess(proc.pid, signal);
      pushToast('info', `Sent ${signal} to PID ${proc.pid}`, proc.name);
      setConfirmKill(null);
      setTimeout(load, 400);
    } catch (err) {
      pushToast('error', 'Termination blocked', err instanceof Error ? err.message : undefined);
    }
  };

  const handleUnloadOllamaModel = async (model: string) => {
    setUnloadingOllamaModel(model);
    try {
      const res = await api.unloadOllamaModel({ model });
      if (res.ok) {
        pushToast('success', `Unloaded ${model}`, 'Released Ollama model from memory / GPU VRAM.');
      } else {
        pushToast('error', `Failed to unload ${model}`, res.error || 'Ollama returned an error');
      }
      await load();
    } catch (err) {
      pushToast('error', `Failed to unload ${model}`, err instanceof Error ? err.message : undefined);
    } finally {
      setUnloadingOllamaModel(null);
    }
  };

  const handleUnloadAllOllama = async () => {
    setUnloadingAllOllama(true);
    try {
      const res = await api.unloadOllamaModel({ all: true });
      if (res.ok) {
        pushToast(
          'success',
          res.unloaded.length > 0
            ? `Unloaded ${res.unloaded.length} Ollama model${res.unloaded.length === 1 ? '' : 's'}`
            : 'No Ollama models were loaded',
          res.unloaded.length > 0 ? res.unloaded.join(', ') : undefined
        );
      } else {
        pushToast(
          'warning',
          `Unloaded ${res.unloaded.length}, ${res.failed.length} failed`,
          res.failed[0]?.error || res.error
        );
      }
      await load();
    } catch (err) {
      pushToast('error', 'Failed to unload Ollama models', err instanceof Error ? err.message : undefined);
    } finally {
      setUnloadingAllOllama(false);
    }
  };

  const columns: Column<ProcessInfo>[] = [
    {
      key: 'pid',
      header: 'PID',
      sortable: true,
      sortValue: (p) => p.pid,
      render: (p) => <span className="font-mono tabular-nums text-secondary">{p.pid}</span>,
    },
    {
      key: 'name',
      header: 'Process',
      sortable: true,
      sortValue: (p) => p.name,
      render: (p) => {
        const depth = hierarchyMode ? depthMap.get(p.pid) || 0 : 0;
        return (
          <div className="flex items-center gap-2 min-w-0" style={{ paddingLeft: depth * 14 }}>
            {hierarchyMode && depth > 0 && (
              <span className="text-muted font-mono text-[11px]">└─</span>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-medium text-primary truncate">{p.name}</span>
                {p.aiRuntime === 'ollama' && (
                  <span className="text-[11px] font-medium text-teal-700 dark:text-teal-300">Ollama</span>
                )}
                {p.aiRuntime === 'llama-cpp' && (
                  <span className="text-[11px] font-medium text-violet-700 dark:text-violet-300">llama.cpp</span>
                )}
                {p.managedServerId && (
                  <span className="text-[11px] text-accent font-medium">Managed</span>
                )}
                {p.isProtected && (
                  <span className="text-[11px] text-muted">Protected</span>
                )}
              </div>
              <div className="text-[11px] font-mono text-muted truncate max-w-[360px]">
                {p.command}
              </div>
            </div>
          </div>
        );
      },
    },
    {
      key: 'user',
      header: 'User',
      sortable: true,
      sortValue: (p) => p.user,
      render: (p) => <span className="font-mono text-[12px] text-secondary">{p.user}</span>,
    },
    {
      key: 'state',
      header: 'State',
      render: (p) => <span className="font-mono text-[12px] text-secondary">{p.state}</span>,
    },
    {
      key: 'cpu',
      header: 'CPU',
      align: 'right',
      sortable: true,
      sortValue: (p) => p.cpuPercent ?? -1,
      render: (p) => (
        <span className={`font-mono tabular-nums ${p.cpuPercent === null ? 'text-muted' : 'text-primary'}`}>
          {p.cpuPercent === null ? 'Unavailable' : `${p.cpuPercent.toFixed(1)}%`}
        </span>
      ),
    },
    {
      key: 'ram',
      header: 'RAM',
      align: 'right',
      sortable: true,
      sortValue: (p) => p.ramMb ?? -1,
      render: (p) => (
        <span className={`font-mono tabular-nums ${p.ramMb === null ? 'text-muted' : 'text-primary'}`}>
          {p.ramMb === null ? 'Unavailable' : formatMb(p.ramMb)}
        </span>
      ),
    },
    {
      key: 'vram',
      header: 'VRAM',
      align: 'right',
      sortable: true,
      sortValue: (p) => p.gpuVramMb ?? -1,
      render: (p) => (
        <span
          className={`font-mono tabular-nums ${
            p.gpuVramMb === null || p.gpuVramMb === undefined ? 'text-muted' : 'text-primary'
          }`}
        >
          {p.gpuVramMb === null || p.gpuVramMb === undefined ? '—' : formatMb(p.gpuVramMb)}
        </span>
      ),
    },
    {
      key: 'action',
      header: 'Action',
      align: 'right',
      render: (p) => (
        <Button
          size="xs"
          variant="ghost"
          disabled={p.isProtected}
          onClick={() => setConfirmKill(p)}
          title={p.isProtected ? 'Protected system process' : `Terminate PID ${p.pid}`}
        >
          <Skull className={`w-3.5 h-3.5 ${p.isProtected ? 'text-muted' : 'text-error'}`} />
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="page-title">Processes</h1>
          <p className="text-[14px] text-secondary mt-1">
            Live operating system process table ({processes.length} active) with hierarchy and safe termination.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={isQuickAiFiltered ? 'primary' : 'outline'}
            icon={<Cpu className="w-3.5 h-3.5" />}
            aria-pressed={isQuickAiFiltered}
            onClick={handleToggleQuickAiFilter}
            title="Show only Ollama and llama.cpp processes"
          >
            AI Runtimes Only ({localAiCount})
          </Button>
          <Button size="sm" variant="secondary" icon={<RefreshCw className="w-3.5 h-3.5" />} onClick={load}>
            Refresh
          </Button>
        </div>
      </div>

      <AiTelemetryPanel
        telemetry={aiTelemetry}
        runtimeFilter={aiRuntimeFilter}
        onSelectRuntimeFilter={(next) => {
          setAiRuntimeFilter(next);
          if (next !== 'all') setOnlyLocalAi(false);
        }}
        onOpenLogs={(preset) => navigateToLogs(preset)}
        unloadingOllamaModel={unloadingOllamaModel}
        unloadingAllOllama={unloadingAllOllama}
        onUnloadOllamaModel={(model) => void handleUnloadOllamaModel(model)}
        onUnloadAllOllama={() => void handleUnloadAllOllama()}
      />

      <FilterBar>
        <SearchField
          value={search}
          onChange={setSearch}
          placeholder="Search PID, name, command, or user..."
          className="w-full sm:w-96"
        />
        <div className="flex flex-wrap items-center gap-5">
          <label className="flex items-center gap-2 text-[13px] text-secondary cursor-pointer">
            <GitFork className="w-3.5 h-3.5" />
            <span>Hierarchy</span>
            <Switch checked={hierarchyMode} onChange={setHierarchyMode} ariaLabel="Process hierarchy" />
          </label>
          <label className="flex items-center gap-2 text-[13px] text-secondary cursor-pointer">
            <span>Managed Only</span>
            <Switch checked={onlyManaged} onChange={setOnlyManaged} ariaLabel="Only managed servers" />
          </label>
          <label className="flex items-center gap-2 text-[13px] text-secondary cursor-pointer">
            <span>Local AI Only</span>
            <Switch
              checked={onlyLocalAi}
              onChange={(checked) => {
                setOnlyLocalAi(checked);
                if (checked) setAiRuntimeFilter('all');
              }}
              ariaLabel="Only Ollama and llama.cpp processes"
            />
          </label>
        </div>
      </FilterBar>

      <DataTable
        data={filtered}
        columns={columns}
        rowKey={(p) => String(p.pid)}
        loading={loading}
      />

      <Dialog
        open={Boolean(confirmKill)}
        onClose={() => setConfirmKill(null)}
        title="Terminate Process"
        description={
          confirmKill
            ? `Send a termination signal to ${confirmKill.name} (PID ${confirmKill.pid}).`
            : undefined
        }
        footer={
          confirmKill && (
            <>
              <Button variant="ghost" onClick={() => setConfirmKill(null)}>
                Cancel
              </Button>
              <Button variant="secondary" onClick={() => handleKill(confirmKill, 'SIGTERM')}>
                Send SIGTERM
              </Button>
              <Button variant="danger" onClick={() => handleKill(confirmKill, 'SIGKILL')}>
                Force SIGKILL
              </Button>
            </>
          )
        }
      >
        {confirmKill && (
          <div className="rounded-lg border border-warning/30 bg-warning/10 p-3 flex items-start gap-2.5 text-[13px] text-primary">
            <ShieldAlert className="w-4 h-4 text-warning shrink-0 mt-0.5" />
            <div>
              <div>Command:</div>
              <code className="font-mono text-[12px] text-secondary break-all">{confirmKill.command}</code>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
