import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitCommitHorizontal,
  Info,
  RefreshCw,
  ShieldAlert,
  Stethoscope,
  Trash2,
  Wrench,
} from 'lucide-react';
import type { DoctorCheckItem, DoctorReport, IncidentEvent } from '../shared/types';
import { api } from '../lib/api';
import { useServerHub } from '../context/ServerHubContext';
import { Button, EmptyState, ListRowsSkeleton, Select, StatCardsSkeleton, Tabs } from '../components/ui/Primitives';
import { useToast } from '../components/ui/Toast';

export function DoctorPage() {
  const { incidents, refreshIncidents, refreshAll, setRoute } = useServerHub();
  const { pushToast } = useToast();

  const [activeTab, setActiveTab] = useState<'diagnostics' | 'timeline'>('diagnostics');
  const [report, setReport] = useState<DoctorReport | null>(null);
  const [scanning, setScanning] = useState(true);
  const [fixingId, setFixingId] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  const [expandedIncidentId, setExpandedIncidentId] = useState<string | null>(null);
  const [diagnosingId, setDiagnosingId] = useState<string | null>(null);
  const [diagnoses, setDiagnoses] = useState<Record<string, { source: string; text: string }>>({});

  const runScan = useCallback(async () => {
    setScanning(true);
    try {
      const res = await api.runDoctorScan();
      setReport(res.report);
    } catch (err) {
      pushToast('error', 'Doctor scan failed', err instanceof Error ? err.message : undefined);
    } finally {
      setScanning(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void runScan();
    void refreshIncidents();
  }, [refreshIncidents, runScan]);

  const filteredChecks = useMemo<DoctorCheckItem[]>(() => {
    if (!report) return [];
    if (categoryFilter === 'all') return report.checks;
    return report.checks.filter((c) => c.category === categoryFilter);
  }, [categoryFilter, report]);

  const handleApplyFix = async (item: DoctorCheckItem) => {
    if (!item.fixAction) return;
    if (item.fixAction.actionType === 'navigate' && item.fixAction.targetRoute) {
      setRoute(item.fixAction.targetRoute);
      return;
    }
    setFixingId(item.id);
    try {
      const res = await api.applyDoctorFix(item.fixAction);
      setReport(res.report);
      await refreshAll();
      pushToast(res.ok ? 'success' : 'warning', res.message);
    } catch (err) {
      pushToast('error', 'Fix failed', err instanceof Error ? err.message : undefined);
    } finally {
      setFixingId(null);
    }
  };

  const handleAiDiagnose = async (inc: IncidentEvent) => {
    setDiagnosingId(inc.id);
    try {
      const res = await api.diagnoseIncident(inc.id);
      setDiagnoses((prev) => ({
        ...prev,
        [inc.id]: { source: res.source, text: res.diagnosis },
      }));
      setExpandedIncidentId(inc.id);
    } catch (err) {
      pushToast('error', 'Diagnosis failed', err instanceof Error ? err.message : undefined);
    } finally {
      setDiagnosingId(null);
    }
  };

  const handleResolveIncident = async (id: string) => {
    await api.resolveIncident(id);
    await refreshIncidents();
    pushToast('success', 'Incident marked resolved');
  };

  const handleClearIncidents = async () => {
    await api.clearIncidents();
    await refreshIncidents();
    pushToast('info', 'Incident timeline cleared');
  };

  const unresolvedCount = useMemo(
    () => incidents.filter((i) => !i.resolved).length,
    [incidents]
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="page-title">Server Doctor</h1>
          <p className="text-[14px] text-secondary mt-1">
            Automated runtime diagnostics, one-click remediation, and chronological crash incident timeline.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {activeTab === 'timeline' && incidents.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              icon={<Trash2 className="w-3.5 h-3.5" />}
              onClick={handleClearIncidents}
            >
              Clear Timeline
            </Button>
          )}
          <Button
            size="sm"
            variant="primary"
            icon={<RefreshCw className="w-3.5 h-3.5" />}
            loading={scanning}
            onClick={runScan}
          >
            Run Doctor Scan
          </Button>
        </div>
      </div>

      {/* KPI Row */}
      {scanning && !report ? (
        <StatCardsSkeleton count={5} columnsClassName="grid-cols-1 min-[420px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-5" />
      ) : (
        <div className="grid grid-cols-1 min-[420px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <div className="rounded-xl border border-border-subtle bg-surface p-4">
            <div className="text-[12px] text-secondary">Health Score</div>
            <div className="text-[24px] font-semibold font-mono tabular-nums text-primary mt-1">
              {report ? `${report.score}%` : '—'}
            </div>
            <div className="text-[11px] text-muted mt-0.5">
              {report ? `Scanned ${new Date(report.scannedAt).toLocaleTimeString()}` : 'Scanning...'}
            </div>
          </div>
          <div className="rounded-xl border border-border-subtle bg-surface p-4">
            <div className="text-[12px] text-secondary">Critical Issues</div>
            <div className="text-[24px] font-semibold font-mono tabular-nums text-error mt-1">
              {report?.summary.critical ?? 0}
            </div>
            <div className="text-[11px] text-muted mt-0.5">Blocking failures</div>
          </div>
          <div className="rounded-xl border border-border-subtle bg-surface p-4">
            <div className="text-[12px] text-secondary">Warnings</div>
            <div className="text-[24px] font-semibold font-mono tabular-nums text-warning mt-1">
              {report?.summary.warning ?? 0}
            </div>
            <div className="text-[11px] text-muted mt-0.5">Deps, env, or ports</div>
          </div>
          <div className="rounded-xl border border-border-subtle bg-surface p-4">
            <div className="text-[12px] text-secondary">Healthy Checks</div>
            <div className="text-[24px] font-semibold font-mono tabular-nums text-success mt-1">
              {report?.summary.ok ?? 0}
            </div>
            <div className="text-[11px] text-muted mt-0.5">Verified ready</div>
          </div>
          <div className="rounded-xl border border-border-subtle bg-surface p-4 col-span-2 lg:col-span-1">
            <div className="text-[12px] text-secondary">Open Incidents</div>
            <div className="text-[24px] font-semibold font-mono tabular-nums text-primary mt-1">
              {unresolvedCount}
            </div>
            <div className="text-[11px] text-muted mt-0.5">{incidents.length} total recorded</div>
          </div>
        </div>
      )}

      <Tabs
        activeId={activeTab}
        onChange={(id) => setActiveTab(id as 'diagnostics' | 'timeline')}
        tabs={[
          { id: 'diagnostics', label: 'Diagnostics', count: report?.checks.length || 0 },
          { id: 'timeline', label: 'Incident Timeline', count: incidents.length },
        ]}
      />

      {activeTab === 'diagnostics' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-[13px] text-secondary">
              <Stethoscope className="w-4 h-4 text-accent" />
              <span>Filter checks by domain</span>
            </div>
            <Select
              ariaLabel="Filter diagnostics by category"
              className="w-48"
              value={categoryFilter}
              onChange={setCategoryFilter}
              options={[
                { value: 'all', label: 'All Categories' },
                { value: 'ports', label: 'Port Conflicts' },
                { value: 'runtime', label: 'Runtimes' },
                { value: 'dependencies', label: 'Dependencies & Paths' },
                { value: 'environment', label: 'Environment Keys' },
                { value: 'process', label: 'Process Health' },
                { value: 'git', label: 'Git State' },
              ]}
            />
          </div>

          {scanning && !report ? (
            <div className="rounded-xl border border-border-subtle bg-surface px-4 py-2">
              <ListRowsSkeleton rows={6} />
            </div>
          ) : filteredChecks.length === 0 ? (
            <EmptyState
              icon={<CheckCircle2 className="w-6 h-6" />}
              title="No matching diagnostic findings"
              description="Adjust the category filter or run a fresh Server Doctor scan."
            />
          ) : (
            <div className="space-y-2.5">
              {filteredChecks.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-border-subtle bg-surface px-4 py-3.5 flex flex-wrap items-start justify-between gap-4"
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <span className="mt-0.5 shrink-0">
                      {item.severity === 'critical' ? (
                        <ShieldAlert className="w-4 h-4 text-error" />
                      ) : item.severity === 'warning' ? (
                        <AlertTriangle className="w-4 h-4 text-warning" />
                      ) : item.severity === 'ok' ? (
                        <CheckCircle2 className="w-4 h-4 text-success" />
                      ) : (
                        <Info className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                      )}
                    </span>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[14px] font-medium text-primary">{item.title}</span>
                        <span className="px-2 py-0.5 rounded bg-elevated text-[10px] font-mono uppercase text-secondary">
                          {item.category}
                        </span>
                        {item.serverName && (
                          <span className="px-2 py-0.5 rounded bg-accent/12 text-accent text-[11px] font-mono">
                            {item.serverName}
                          </span>
                        )}
                      </div>
                      <p className="text-[13px] text-secondary">{item.detail}</p>
                      <p className="text-[12px] text-muted">{item.recommendation}</p>
                    </div>
                  </div>
                  {item.fixAction && (
                    <Button
                      size="sm"
                      variant={item.severity === 'critical' ? 'primary' : 'outline'}
                      icon={<Wrench className="w-3.5 h-3.5" />}
                      loading={fixingId === item.id}
                      onClick={() => handleApplyFix(item)}
                    >
                      {item.fixAction.label}
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'timeline' && (
        <div className="space-y-3">
          {incidents.length === 0 ? (
            <EmptyState
              icon={<Activity className="w-6 h-6" />}
              title="No recorded incidents"
              description="Unexpected server crashes, launch failures, and non-zero exits will appear chronologically here with Git commit correlation."
            />
          ) : (
            <div className="space-y-2.5">
              {incidents.map((inc) => {
                const expanded = expandedIncidentId === inc.id;
                const diagnosis = diagnoses[inc.id];
                return (
                  <div
                    key={inc.id}
                    className="rounded-xl border border-border-subtle bg-surface overflow-hidden"
                  >
                    <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => setExpandedIncidentId(expanded ? null : inc.id)}
                        className="flex items-start gap-3 text-left min-w-0 flex-1 cursor-pointer"
                      >
                        <span className="mt-0.5 text-muted shrink-0">
                          {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                        </span>
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] font-mono uppercase ${
                                inc.severity === 'critical'
                                  ? 'bg-error/15 text-error'
                                  : 'bg-warning/15 text-warning'
                              }`}
                            >
                              {inc.type}
                            </span>
                            <span className="text-[14px] font-medium text-primary">{inc.title}</span>
                            {inc.commitHash && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-elevated text-[11px] font-mono text-accent">
                                <GitCommitHorizontal className="w-3 h-3" />
                                {inc.commitHash}
                                {inc.branch ? ` (${inc.branch})` : ''}
                              </span>
                            )}
                            {inc.resolved && (
                              <span className="px-2 py-0.5 rounded bg-success/15 text-success text-[11px] font-mono">
                                Resolved
                              </span>
                            )}
                          </div>
                          <div className="text-[12px] text-secondary">
                            {inc.serverName} — {inc.summary}
                          </div>
                          <div className="text-[11px] font-mono text-muted">
                            {new Date(inc.createdAt).toLocaleString()}
                            {inc.exitCode !== null ? ` · Exit ${inc.exitCode}` : ''}
                            {inc.cpuPercent !== null ? ` · CPU ${inc.cpuPercent.toFixed(1)}%` : ''}
                            {inc.ramMb !== null ? ` · RAM ${inc.ramMb.toFixed(0)} MB` : ''}
                          </div>
                        </div>
                      </button>

                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          size="xs"
                          variant="outline"
                          icon={<Bot className="w-3.5 h-3.5 text-accent" />}
                          loading={diagnosingId === inc.id}
                          onClick={() => handleAiDiagnose(inc)}
                        >
                          AI Diagnose
                        </Button>
                        {!inc.resolved && (
                          <Button
                            size="xs"
                            variant="secondary"
                            onClick={() => handleResolveIncident(inc.id)}
                          >
                            Resolve
                          </Button>
                        )}
                      </div>
                    </div>

                    {expanded && (
                      <div className="px-4 pb-4 pt-2 border-t border-border-subtle space-y-3 bg-app/50">
                        {diagnosis && (
                          <div className="rounded-lg border border-accent/35 bg-accent/8 p-3 text-[12px] space-y-1">
                            <div className="font-medium text-accent">
                              Root Cause Analysis ({diagnosis.source === 'ollama' ? 'Local Ollama' : 'Offline Heuristic'})
                            </div>
                            <p className="text-primary whitespace-pre-wrap">{diagnosis.text}</p>
                          </div>
                        )}
                        <div>
                          <div className="text-[11px] font-medium text-secondary mb-1.5">
                            Pre-Incident Log Context
                          </div>
                          {inc.logExcerpt.length === 0 ? (
                            <div className="text-[12px] text-muted font-mono">No log lines captured prior to exit.</div>
                          ) : (
                            <div className="rounded-lg border border-border-subtle bg-app p-2.5 font-mono text-[11px] space-y-1 max-h-48 overflow-y-auto">
                              {inc.logExcerpt.map((line, i) => (
                                <div key={i} className="text-secondary break-all">
                                  {line}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
