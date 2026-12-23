import { useEffect, useState } from 'react';
import { Activity, Cpu, HardDrive, MemoryStick, Network } from 'lucide-react';
import { api } from '../lib/api';
import { formatDuration, formatMb } from '../lib/format';
import { useServerHub, type MetricPoint } from '../context/ServerHubContext';
import { TelemetryChart } from '../components/charts/TelemetryChart';
import { ListRowsSkeleton, StatCardsSkeleton, Tabs } from '../components/ui/Primitives';
import { RuntimeIcon } from '../components/ui/RuntimeIcon';

const RANGE_MINUTES: Record<string, number> = {
  '5m': 5,
  '15m': 15,
  '1h': 60,
  '24h': 1440,
};

export function MetricsPage() {
  const { loading, metrics, metricsHistory, servers, settings } = useServerHub();
  const [range, setRange] = useState<'5m' | '15m' | '1h' | '24h'>('15m');
  const [rangePoints, setRangePoints] = useState<MetricPoint[]>(metricsHistory);
  const [loadingRange, setLoadingRange] = useState(false);

  useEffect(() => {
    let active = true;
    const mins = RANGE_MINUTES[range] || 15;
    setLoadingRange(true);
    api
      .getMetricsHistory(mins)
      .then((res) => {
        if (active) setRangePoints(res.points);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingRange(false);
      });
    return () => {
      active = false;
    };
  }, [range, metricsHistory.length]);

  const points = range === '5m' ? rangePoints.slice(-150) : rangePoints;
  const timestamps = points.map((p) => p.timestamp);
  const runningServers = servers.filter((s) => s.status === 'running');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="page-title">Metrics</h1>
          <p className="text-[14px] text-secondary mt-1">
            Real-time host CPU, memory, disk, network throughput, and active server resource usage.
          </p>
        </div>

        <Tabs
          variant="segmented"
          activeId={range}
          onChange={(id) => setRange(id as typeof range)}
          tabs={[
            { id: '5m', label: '5m' },
            { id: '15m', label: '15m' },
            { id: '1h', label: '1h' },
            { id: '24h', label: '24h' },
          ]}
        />
      </div>

      {/* Host Summary Cards */}
      {loading && !metrics ? (
        <StatCardsSkeleton count={4} columnsClassName="grid-cols-1 sm:grid-cols-2 lg:grid-cols-4" />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="rounded-xl border border-border-subtle bg-surface p-4">
            <div className="flex items-center justify-between text-[12px] text-secondary">
              <span>CPU Usage</span>
              <Cpu className="w-5 h-5 text-accent" />
            </div>
            <div className="text-[22px] font-semibold font-mono tabular-nums text-primary mt-1.5">
              {metrics ? `${metrics.cpuPercent.toFixed(1)}%` : '—'}
            </div>
            <div className="text-[12px] text-muted mt-1 font-mono tabular-nums">
              {metrics
                ? metrics.loadAvg
                  ? `Load avg: ${metrics.loadAvg.join(' / ')}`
                  : 'Load avg: not available on Windows'
                : '—'}
            </div>
          </div>

          <div className="rounded-xl border border-border-subtle bg-surface p-4">
            <div className="flex items-center justify-between text-[12px] text-secondary">
              <span>Memory</span>
              <MemoryStick className="w-5 h-5 text-sky-600 dark:text-sky-400" />
            </div>
            <div className="text-[22px] font-semibold font-mono tabular-nums text-primary mt-1.5">
              {metrics ? `${metrics.ramPercent.toFixed(1)}%` : '—'}
            </div>
            <div className="text-[12px] text-muted mt-1 font-mono tabular-nums">
              {metrics ? `${formatMb(metrics.ramUsedMb)} / ${formatMb(metrics.ramTotalMb)}` : '—'}
            </div>
          </div>

          <div className="rounded-xl border border-border-subtle bg-surface p-4">
            <div className="flex items-center justify-between text-[12px] text-secondary">
              <span>Network I/O</span>
              <Network className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div className="text-[22px] font-semibold font-mono tabular-nums text-primary mt-1.5">
              {metrics ? `${metrics.networkRxKbps.toFixed(1)} KB/s` : '—'}
            </div>
            <div className="text-[12px] text-muted mt-1 font-mono tabular-nums">
              {metrics ? `TX ${metrics.networkTxKbps.toFixed(1)} KB/s` : '—'}
            </div>
          </div>

          <div className="rounded-xl border border-border-subtle bg-surface p-4">
            <div className="flex items-center justify-between text-[12px] text-secondary">
              <span>Filesystem</span>
              <HardDrive className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            </div>
            <div className="text-[22px] font-semibold font-mono tabular-nums text-primary mt-1.5">
              {metrics ? `${metrics.diskPercent.toFixed(0)}%` : '—'}
            </div>
            <div className="text-[12px] text-muted mt-1 font-mono tabular-nums">
              {metrics ? `${metrics.diskUsedGb} GB / ${metrics.diskTotalGb} GB` : '—'}
            </div>
          </div>
        </div>
      )}

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <TelemetryChart
          title="CPU & Memory Utilization"
          subtitle={`Last ${range} (${points.length} samples)`}
          timestamps={timestamps}
          maxY={100}
          unit="%"
          loading={(loading || loadingRange) && points.length === 0}
          series={[
            {
              id: 'cpu',
              label: 'CPU %',
              color: settings.appearance.accentColor || '#FF2D55',
              values: points.map((p) => p.cpuPercent),
            },
            {
              id: 'ram',
              label: 'RAM %',
              color: '#38BDF8',
              values: points.map((p) => p.ramPercent),
            },
          ]}
        />

        <TelemetryChart
          title="Network Throughput"
          subtitle="Interface receive and transmit rate"
          timestamps={timestamps}
          unit=" KB/s"
          loading={(loading || loadingRange) && points.length === 0}
          series={[
            {
              id: 'rx',
              label: 'RX',
              color: '#22C55E',
              values: points.map((p) => p.networkRxKbps),
              unit: ' KB/s',
            },
            {
              id: 'tx',
              label: 'TX',
              color: '#F59E0B',
              values: points.map((p) => p.networkTxKbps),
              unit: ' KB/s',
            },
          ]}
        />
      </div>

      {/* Active Server Breakdown + Host Environment */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 rounded-xl border border-border-subtle bg-surface p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="section-title">Managed Server Footprint</h2>
            <span className="text-[12px] text-muted font-mono tabular-nums">
              {runningServers.length} active
            </span>
          </div>
          {loading && servers.length === 0 ? (
            <ListRowsSkeleton rows={3} />
          ) : runningServers.length === 0 ? (
            <div className="py-10 text-center text-[13px] text-muted">
              No managed servers are currently running. Start a configured server to compare per-service CPU and RAM usage.
            </div>
          ) : (
            <div className="space-y-3">
              {runningServers.map((s) => {
                const memPct = Math.min(100, (s.ramMb / Math.max(1, s.ramLimitMb)) * 100);
                return (
                  <div key={s.id} className="space-y-1.5">
                    <div className="flex items-center justify-between text-[13px]">
                      <div className="flex items-center gap-2">
                        <RuntimeIcon runtime={s.runtime} size="sm" />
                        <span className="font-medium text-primary">{s.name}</span>
                        <span className="font-mono text-[11px] text-muted">PID {s.pid}</span>
                      </div>
                      <span className="font-mono tabular-nums text-[12px] text-secondary">
                        CPU {s.cpuPercent.toFixed(1)}% · RAM {formatMb(s.ramMb)} / {formatMb(s.ramLimitMb)}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-elevated overflow-hidden">
                      <div
                        className="h-full w-full origin-left rounded-full bg-accent transition-transform duration-300"
                        style={{ transform: `scaleX(${memPct / 100})` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-border-subtle bg-surface p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-accent" />
            <h2 className="section-title">Host Runtime</h2>
          </div>
          {loading && !metrics ? (
            <ListRowsSkeleton rows={5} compact />
          ) : (
            <div className="divide-y divide-border-subtle text-[13px]">
              <div className="py-2 flex justify-between">
                <span className="text-secondary">Hostname</span>
                <span className="font-mono text-primary">{metrics?.hostname || '—'}</span>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-secondary">OS / Kernel</span>
                <span className="font-mono text-primary">
                  {metrics ? `${metrics.platform} ${metrics.osRelease}` : '—'}
                </span>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-secondary">Node.js</span>
                <span className="font-mono text-primary">{metrics?.nodeVersion || '—'}</span>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-secondary">Python</span>
                <span className="font-mono text-primary">{metrics?.pythonVersion || 'Not detected'}</span>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-secondary">Host Uptime</span>
                <span className="font-mono tabular-nums text-primary">
                  {metrics ? formatDuration(metrics.uptimeSeconds) : '—'}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
