import { useMemo, useState } from 'react';
import { AlertTriangle, Bell, Check, CheckCheck, Info, Trash2, XCircle } from 'lucide-react';
import { formatTimestamp } from '../lib/format';
import { useServerHub } from '../context/ServerHubContext';
import { Button, EmptyState, FilterBar, Tabs } from '../components/ui/Primitives';

export function AlertsPage() {
  const { alerts, settings, ackAlert, ackAllAlerts, clearAlerts } = useServerHub();
  const [filter, setFilter] = useState<'all' | 'unacked' | 'critical' | 'warning'>('all');

  const filtered = useMemo(() => {
    return alerts.filter((a) => {
      if (filter === 'unacked') return !a.acknowledged;
      if (filter === 'critical') return a.severity === 'critical';
      if (filter === 'warning') return a.severity === 'warning';
      return true;
    });
  }, [alerts, filter]);

  const unackedCount = alerts.filter((a) => !a.acknowledged).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="page-title">Alerts</h1>
          <p className="text-[14px] text-secondary mt-1">
            Process crash alerts, host resource threshold warnings, and acknowledgement history.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            icon={<CheckCheck className="w-3.5 h-3.5" />}
            disabled={unackedCount === 0}
            onClick={ackAllAlerts}
          >
            Acknowledge All
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={<Trash2 className="w-3.5 h-3.5" />}
            disabled={alerts.length === 0}
            onClick={clearAlerts}
          >
            Clear History
          </Button>
        </div>
      </div>

      <FilterBar>
        <Tabs
          variant="segmented"
          activeId={filter}
          onChange={(id) => setFilter(id as typeof filter)}
          tabs={[
            { id: 'all', label: 'All', count: alerts.length },
            { id: 'unacked', label: 'Unacknowledged', count: unackedCount },
            { id: 'critical', label: 'Critical', count: alerts.filter((a) => a.severity === 'critical').length },
            { id: 'warning', label: 'Warnings', count: alerts.filter((a) => a.severity === 'warning').length },
          ]}
        />
      </FilterBar>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Bell className="w-5 h-5" />}
          title="No alerts recorded"
          description="Alerts appear here when a managed server crashes unexpectedly or host CPU/memory utilization exceeds your configured thresholds."
        />
      ) : (
        <div className="rounded-xl border border-border-subtle bg-surface divide-y divide-border-subtle overflow-hidden">
          {filtered.map((a) => {
            const Icon =
              a.severity === 'critical'
                ? XCircle
                : a.severity === 'warning'
                ? AlertTriangle
                : Info;
            const iconColor =
              a.severity === 'critical'
                ? 'text-error'
                : a.severity === 'warning'
                ? 'text-warning'
                : 'text-accent';

            return (
              <div
                key={a.id}
                className={`px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                  a.acknowledged ? 'opacity-65' : 'bg-elevated/25'
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${iconColor}`} />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[14px] font-medium text-primary">{a.title}</span>
                      <span className="text-[12px] text-muted">· {a.source}</span>
                      <span className="text-[11px] font-mono tabular-nums text-muted">
                        {formatTimestamp(a.createdAt, settings.logs.timestampFormat)}
                      </span>
                    </div>
                    <p className="text-[13px] text-secondary mt-0.5">{a.message}</p>
                  </div>
                </div>

                <div className="shrink-0">
                  {a.acknowledged ? (
                    <span className="text-[12px] text-muted font-medium">Acknowledged</span>
                  ) : (
                    <Button
                      size="xs"
                      variant="outline"
                      icon={<Check className="w-3.5 h-3.5" />}
                      onClick={() => ackAlert(a.id)}
                    >
                      Acknowledge
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
