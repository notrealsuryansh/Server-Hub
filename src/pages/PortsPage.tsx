import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Network, PowerOff, RefreshCw } from 'lucide-react';
import type { PortInfo } from '../shared/types';
import { api } from '../lib/api';
import { useServerHub } from '../context/ServerHubContext';
import { DataTable, type Column } from '../components/ui/DataTable';
import { Button, EmptyState, FilterBar, SearchField, Tabs } from '../components/ui/Primitives';
import { useToast } from '../components/ui/Toast';

export function PortsPage() {
  const { servers, stopServer } = useServerHub();
  const { pushToast } = useToast();
  const [ports, setPorts] = useState<PortInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [closingKey, setClosingKey] = useState<string | null>(null);
  const [protocol, setProtocol] = useState<'ALL' | 'TCP' | 'UDP'>('ALL');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.listPorts();
      setPorts(res.ports);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [load]);

  const handleClosePort = useCallback(
    async (p: PortInfo) => {
      const rowKey = `${p.protocol}-${p.address}-${p.port}`;
      if (p.port === 3000) {
        pushToast('info', 'Protected port', 'Port 3000 is used by ServerHub itself.');
        return;
      }
      const managedServer = servers.find(
        (s) => s.status === 'running' && ((p.pid && s.pid === p.pid) || s.port === p.port)
      );
      if (!managedServer && !p.pid) {
        pushToast('error', `Cannot close port ${p.port}`, 'No owning PID was reported for this socket.');
        return;
      }
      setClosingKey(rowKey);
      try {
        if (managedServer) {
          await stopServer(managedServer.id);
          pushToast('success', `Closed port ${p.port}`, `Stopped ${managedServer.name}`);
        } else if (p.pid) {
          await api.killProcess(p.pid, 'SIGTERM');
          pushToast('success', `Closed port ${p.port}`, `Terminated ${p.processName} (PID ${p.pid})`);
        }
        window.setTimeout(() => {
          void load();
        }, 400);
      } catch (err) {
        pushToast(
          'error',
          `Failed to close port ${p.port}`,
          err instanceof Error ? err.message : 'Process could not be terminated.'
        );
      } finally {
        setClosingKey(null);
      }
    },
    [load, pushToast, servers, stopServer]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ports.filter((p) => {
      if (protocol !== 'ALL' && p.protocol !== protocol) return false;
      if (!q) return true;
      return (
        String(p.port).includes(q) ||
        p.address.toLowerCase().includes(q) ||
        p.processName.toLowerCase().includes(q)
      );
    });
  }, [ports, protocol, search]);

  const conflictCount = ports.filter((p) => p.hasConflict).length;

  const columns: Column<PortInfo>[] = [
    {
      key: 'port',
      header: 'Port',
      sortable: true,
      sortValue: (p) => p.port,
      render: (p) => <span className="font-mono tabular-nums font-medium text-primary">{p.port}</span>,
    },
    {
      key: 'protocol',
      header: 'Protocol',
      sortable: true,
      sortValue: (p) => p.protocol,
      render: (p) => <span className="font-mono text-[12px] text-secondary">{p.protocol}</span>,
    },
    {
      key: 'address',
      header: 'Bind Address',
      render: (p) => <span className="font-mono text-[12px] text-secondary">{p.address}</span>,
    },
    {
      key: 'state',
      header: 'State',
      render: (p) => <span className="font-mono text-[12px] text-secondary">{p.state}</span>,
    },
    {
      key: 'process',
      header: 'Owning Process',
      sortable: true,
      sortValue: (p) => p.processName,
      render: (p) => (
        <div className="flex items-center gap-2">
          <span className="text-primary">{p.processName}</span>
          {p.pid && <span className="font-mono text-[11px] text-muted">PID {p.pid}</span>}
        </div>
      ),
    },
    {
      key: 'conflict',
      header: 'Status',
      render: (p) =>
        p.hasConflict ? (
          <span className="inline-flex items-center gap-1.5 text-[12px] text-warning font-medium">
            <AlertTriangle className="w-3.5 h-3.5" />
            Port Conflict
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-[12px] text-success font-medium">
            <CheckCircle2 className="w-3.5 h-3.5" />
            Bound
          </span>
        ),
    },
    {
      key: 'actions',
      header: 'Action',
      align: 'right',
      render: (p) => {
        const rowKey = `${p.protocol}-${p.address}-${p.port}`;
        const isProtectedPort = p.port === 3000;
        const canClose = !isProtectedPort && Boolean(p.pid);
        return (
          <Button
            size="xs"
            variant="danger"
            loading={closingKey === rowKey}
            disabled={!canClose}
            title={
              isProtectedPort
                ? 'ServerHub active port'
                : !p.pid
                ? 'No owning PID available'
                : `Close port ${p.port} (${p.processName})`
            }
            icon={<PowerOff className="w-3.5 h-3.5" />}
            onClick={(e) => {
              e.stopPropagation();
              void handleClosePort(p);
            }}
          >
            {isProtectedPort ? 'System' : 'Close Port'}
          </Button>
        );
      },
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="page-title">Ports</h1>
          <p className="text-[14px] text-secondary mt-1">
            Active listening sockets ({ports.length} detected{conflictCount > 0 ? `, ${conflictCount} conflicts` : ''}).
          </p>
        </div>
        <Button size="sm" variant="secondary" icon={<RefreshCw className="w-3.5 h-3.5" />} onClick={load}>
          Scan Ports
        </Button>
      </div>

      <FilterBar>
        <Tabs
          variant="segmented"
          activeId={protocol}
          onChange={(id) => setProtocol(id as typeof protocol)}
          tabs={[
            { id: 'ALL', label: 'All', count: ports.length },
            { id: 'TCP', label: 'TCP', count: ports.filter((p) => p.protocol === 'TCP').length },
            { id: 'UDP', label: 'UDP', count: ports.filter((p) => p.protocol === 'UDP').length },
          ]}
        />
        <SearchField
          value={search}
          onChange={setSearch}
          placeholder="Filter port, address, or process..."
          className="w-64"
        />
      </FilterBar>

      <DataTable
        data={filtered}
        columns={columns}
        rowKey={(p) => `${p.protocol}-${p.address}-${p.port}`}
        loading={loading}
        emptyState={
          <EmptyState
            icon={<Network className="w-5 h-5" />}
            title="No listening ports matched"
            description="No active TCP or UDP sockets match your current search or protocol filter."
          />
        }
      />
    </div>
  );
}
