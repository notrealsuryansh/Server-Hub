import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Blocks,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Play,
  RefreshCw,
  Shield,
  Terminal as TerminalIcon,
  Trash2,
} from 'lucide-react';
import type { McpConfig, McpLogEntry, McpPermissions, McpToolSummary } from '../shared/types';
import { api } from '../lib/api';
import { apiUrl, getApiOrigin } from '../lib/apiBase';
import { formatTimestamp } from '../lib/format';
import { useServerHub } from '../context/ServerHubContext';
import { DataTable, type Column } from '../components/ui/DataTable';
import {
  Button,
  PanelSkeleton,
  SearchField,
  SettingsRow,
  StatCardsSkeleton,
  StatusIndicator,
  Switch,
  Tabs,
} from '../components/ui/Primitives';
import { useToast } from '../components/ui/Toast';

type ClientKind = 'cursor' | 'claude' | 'vscode' | 'curl';

const DEFAULT_ARGS_BY_TOOL: Record<string, string> = {
  get_host_metrics: '{}',
  get_metrics_history: '{\n  "minutes": 15\n}',
  list_processes: '{\n  "limit": 15\n}',
  list_ports: '{}',
  list_servers: '{}',
  list_groups: '{}',
  list_files: '{\n  "path": "."\n}',
  read_file: '{\n  "path": "package.json"\n}',
  run_shell_command: '{\n  "command": "node -v && pwd",\n  "cwd": "."\n}',
  query_logs: '{\n  "serverId": "all",\n  "level": "ALL",\n  "limit": 25\n}',
  list_alerts: '{}',
  list_remotes: '{}',
  list_env_vars: '{}',
  get_settings: '{}',
  run_server_doctor: '{}',
  list_incidents: '{\n  "limit": 20\n}',
  git_status: '{\n  "repoPath": "."\n}',
  discover_workspace_configs: '{\n  "path": "."\n}',
  batch_configure_servers: '{\n  "servers": [],\n  "autoAssignPorts": true,\n  "isolatePartitions": true\n}',
  list_webhooks: '{}',
  detect_runtimes: '{}',
  list_partitions: '{}',
  configure_server_partitions: '{\n  "serverId": "",\n  "redis": true,\n  "database": true,\n  "databaseEngine": "sqlite",\n  "qdrant": true\n}',
  diagnose_mcp: '{}',
};

export function McpPage() {
  const { settings, refreshAll } = useServerHub();
  const { pushToast } = useToast();

  const [config, setConfig] = useState<McpConfig | null>(null);
  const [tools, setTools] = useState<McpToolSummary[]>([]);
  const [resources, setResources] = useState<Array<{ uri: string; name: string; description: string }>>([]);
  const [prompts, setPrompts] = useState<Array<{ name: string; description: string }>>([]);
  const [logs, setLogs] = useState<McpLogEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const [tab, setTab] = useState<'setup' | 'playground' | 'permissions' | 'logs'>('setup');
  const [clientKind, setClientKind] = useState<ClientKind>('cursor');
  const [revealToken, setRevealToken] = useState(false);

  const [toolSearch, setToolSearch] = useState('');
  const [selectedToolName, setSelectedToolName] = useState('get_host_metrics');
  const [argsInput, setArgsInput] = useState('{}');
  const [runningTool, setRunningTool] = useState(false);
  const [toolOutput, setToolOutput] = useState<string>('');
  const [toolError, setToolError] = useState<string>('');
  const [diagnosing, setDiagnosing] = useState(false);
  const [diagResult, setDiagResult] = useState<{
    ok: boolean;
    durationMs: number;
    sseSessions: number;
    checks: Array<{ id: string; label: string; ok: boolean; detail: string }>;
  } | null>(null);

  const loadInfo = useCallback(async () => {
    try {
      const res = await api.getMcpInfo();
      setConfig(res.config);
      setTools(res.tools);
      setResources(res.resources);
      setPrompts(res.prompts);
      setLogs(res.logs);
    } catch (err) {
      pushToast('error', 'Failed to load MCP state', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    loadInfo();
  }, [loadInfo]);

  useEffect(() => {
    const es = new EventSource(apiUrl('/api/stream'));
    const onMcpLog = (ev: Event) => {
      try {
        const entry = JSON.parse((ev as MessageEvent).data) as McpLogEntry;
        setLogs((prev) => {
          if (prev.some((l) => l.id === entry.id)) return prev;
          return [entry, ...prev].slice(0, 100);
        });
      } catch {
        // ignore malformed SSE payload
      }
    };
    es.addEventListener('mcp_log', onMcpLog);
    return () => {
      es.removeEventListener('mcp_log', onMcpLog);
      es.close();
    };
  }, []);

  const origin = getApiOrigin();
  const httpEndpoint = `${origin}/api/mcp`;
  const sseEndpoint = `${origin}/api/mcp/sse`;

  const copyValue = (text: string, label: string) => {
    navigator.clipboard?.writeText(text);
    pushToast('info', `${label} copied`);
  };

  const patchConfig = async (patch: Partial<McpConfig>) => {
    try {
      const res = await api.saveMcpConfig(patch);
      setConfig(res.config);
      pushToast('success', 'MCP configuration updated');
    } catch (err) {
      pushToast('error', 'Failed to update MCP configuration', err instanceof Error ? err.message : undefined);
    }
  };

  const patchPermission = async (key: keyof McpPermissions, value: boolean) => {
    if (!config) return;
    await patchConfig({
      permissions: { ...config.permissions, [key]: value },
    });
  };

  const handleRotateToken = async () => {
    const res = await api.rotateMcpToken();
    setConfig(res.config);
    setRevealToken(true);
    pushToast('success', 'MCP Bearer token rotated');
  };

  const handleDiagnose = async () => {
    setDiagnosing(true);
    try {
      const res = await api.diagnoseMcp();
      setDiagResult({
        ok: res.ok,
        durationMs: res.durationMs,
        sseSessions: res.sseSessions,
        checks: res.checks,
      });
      setLogs(res.logs);
      const passed = res.checks.filter((c) => c.ok).length;
      pushToast(
        res.ok ? 'success' : 'warning',
        res.ok ? 'MCP diagnostics passed' : 'MCP diagnostics found issues',
        `${passed}/${res.checks.length} checks passed in ${res.durationMs} ms`
      );
    } catch (err) {
      pushToast('error', 'MCP diagnose failed', err instanceof Error ? err.message : undefined);
    } finally {
      setDiagnosing(false);
    }
  };

  const selectedTool = useMemo(
    () => tools.find((t) => t.name === selectedToolName) || tools[0] || null,
    [selectedToolName, tools]
  );

  const filteredTools = useMemo(() => {
    const q = toolSearch.trim().toLowerCase();
    if (!q) return tools;
    return tools.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q)
    );
  }, [toolSearch, tools]);

  const selectTool = (t: McpToolSummary) => {
    setSelectedToolName(t.name);
    setArgsInput(DEFAULT_ARGS_BY_TOOL[t.name] || '{}');
    setToolOutput('');
    setToolError('');
  };

  const handleRunTool = async () => {
    if (!selectedTool) return;
    setToolError('');
    setToolOutput('');
    let parsed: Record<string, unknown> = {};
    try {
      parsed = argsInput.trim() ? (JSON.parse(argsInput) as Record<string, unknown>) : {};
    } catch (err) {
      setToolError(`Invalid JSON arguments: ${err instanceof Error ? err.message : 'parse error'}`);
      return;
    }

    setRunningTool(true);
    try {
      const res = await api.testMcpTool(selectedTool.name, parsed);
      setLogs(res.logs);
      if (!res.ok) {
        setToolError(res.error || 'Tool call failed');
      } else {
        setToolOutput(JSON.stringify(res.output, null, 2));
        await refreshAll();
      }
    } catch (err) {
      setToolError(err instanceof Error ? err.message : 'Tool execution error');
    } finally {
      setRunningTool(false);
    }
  };

  const clientSnippet = useMemo(() => {
    const token = config?.token || 'sh_mcp_...';
    const authHeader = config?.requireAuth ? `Bearer ${token}` : undefined;

    if (clientKind === 'cursor') {
      return JSON.stringify(
        {
          mcpServers: {
            serverhub: {
              url: httpEndpoint,
              ...(authHeader ? { headers: { Authorization: authHeader } } : {}),
            },
          },
        },
        null,
        2
      );
    }

    if (clientKind === 'claude') {
      return JSON.stringify(
        {
          mcpServers: {
            serverhub: {
              command: 'npx',
              args: [
                '-y',
                'mcp-remote',
                httpEndpoint,
                ...(authHeader ? ['--header', `Authorization: ${authHeader}`] : []),
              ],
            },
          },
        },
        null,
        2
      );
    }

    if (clientKind === 'vscode') {
      return JSON.stringify(
        {
          servers: {
            serverhub: {
              type: 'http',
              url: httpEndpoint,
              ...(authHeader ? { headers: { Authorization: authHeader } } : {}),
            },
          },
        },
        null,
        2
      );
    }

    return [
      `curl -s -X POST "${httpEndpoint}" \\`,
      `  -H "Content-Type: application/json" \\`,
      ...(authHeader ? [`  -H "Authorization: ${authHeader}" \\`] : []),
      `  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
    ].join('\n');
  }, [clientKind, config?.requireAuth, config?.token, httpEndpoint]);

  const logColumns: Column<McpLogEntry>[] = [
    {
      key: 'time',
      header: 'Timestamp',
      render: (l) => (
        <span className="font-mono text-[12px] text-muted tabular-nums">
          {formatTimestamp(l.timestamp, settings.logs.timestampFormat)}
        </span>
      ),
    },
    {
      key: 'client',
      header: 'AI Client',
      render: (l) => <span className="text-primary font-medium">{l.clientName}</span>,
    },
    {
      key: 'method',
      header: 'Method / Tool',
      render: (l) => (
        <span className="font-mono text-[12px] text-accent">
          {l.toolName ? `${l.method} -> ${l.toolName}` : l.method}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (l) => (
        <StatusIndicator
          status={l.status === 'ok' ? 'online' : l.status === 'denied' ? 'warning' : 'error'}
          label={l.status === 'ok' ? 'OK' : l.status === 'denied' ? 'Denied' : 'Error'}
        />
      ),
    },
    {
      key: 'duration',
      header: 'Latency',
      align: 'right',
      render: (l) => <span className="font-mono text-[12px] text-secondary tabular-nums">{l.durationMs} ms</span>,
    },
    {
      key: 'summary',
      header: 'Detail',
      render: (l) => <span className="text-[12px] text-secondary truncate block max-w-[320px]">{l.summary}</span>,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="page-title">MCP Server</h1>
          <p className="text-[14px] text-secondary mt-1">
            Model Context Protocol gateway letting AI assistants inspect telemetry, control servers, run commands, and manage files.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-xl border border-border-subtle bg-surface">
            <span className="text-[13px] font-medium text-primary">
              {config?.enabled ? 'MCP Enabled' : 'MCP Paused'}
            </span>
            <Switch
              checked={Boolean(config?.enabled)}
              onChange={(val) => patchConfig({ enabled: val })}
              ariaLabel="Enable MCP Server"
            />
          </div>
          <Button
            size="sm"
            variant="primary"
            loading={diagnosing}
            icon={<Activity className="w-3.5 h-3.5" />}
            onClick={handleDiagnose}
          >
            Run Full Diagnose
          </Button>
          <Button
            size="sm"
            variant="outline"
            icon={<Copy className="w-3.5 h-3.5" />}
            onClick={() => copyValue(httpEndpoint, 'MCP Endpoint URL')}
          >
            Copy Endpoint
          </Button>
        </div>
      </div>

      {/* Operational Strip */}
      {loading && !config ? (
        <StatCardsSkeleton count={4} columnsClassName="grid-cols-1 sm:grid-cols-2 lg:grid-cols-4" />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="rounded-xl border border-border-subtle bg-surface p-4">
            <div className="flex items-center justify-between text-[12px] text-secondary mb-2">
              <span>Gateway Status</span>
              <Blocks className="w-5 h-5 text-accent" />
            </div>
            <StatusIndicator
              status={config?.enabled ? 'online' : 'stopped'}
              label={config?.enabled ? 'Listening (HTTP + SSE)' : 'Disabled'}
            />
            <div className="text-[12px] font-mono text-muted mt-1.5 truncate">/api/mcp</div>
          </div>

          <div className="rounded-xl border border-border-subtle bg-surface p-4">
            <div className="flex items-center justify-between text-[12px] text-secondary mb-2">
              <span>MCP Capabilities</span>
              <TerminalIcon className="w-5 h-5 text-sky-600 dark:text-sky-400" />
            </div>
            <div className="text-[22px] font-semibold font-mono tabular-nums text-primary">
              {tools.length} tools
            </div>
            <div className="text-[12px] text-muted mt-1 font-mono">
              {resources.length} resources, {prompts.length} prompts
            </div>
          </div>

          <div className="rounded-xl border border-border-subtle bg-surface p-4">
            <div className="flex items-center justify-between text-[12px] text-secondary mb-2">
              <span>Authentication</span>
              <KeyRound className="w-5 h-5 text-amber-600 dark:text-amber-400" />
            </div>
            <div className="text-[18px] font-semibold text-primary">
              {config?.requireAuth ? 'Bearer Token' : 'Open Local'}
            </div>
            <div className="text-[12px] text-muted mt-1">
              {config?.requireAuth ? 'Constant-time token verification' : 'Auth check bypassed'}
            </div>
          </div>

          <div className="rounded-xl border border-border-subtle bg-surface p-4">
            <div className="flex items-center justify-between text-[12px] text-secondary mb-2">
              <span>AI Activity</span>
              <Shield className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div className="text-[22px] font-semibold font-mono tabular-nums text-primary">
              {logs.length}
            </div>
            <div className="text-[12px] text-muted mt-1">Logged MCP JSON-RPC calls</div>
          </div>
        </div>
      )}

      {diagResult && (
        <div
          className={`rounded-xl border p-4 space-y-3 ${
            diagResult.ok
              ? 'border-success/35 bg-success/5'
              : 'border-warning/40 bg-warning/5'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {diagResult.ok ? (
                <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-warning shrink-0" />
              )}
              <span className="text-[13px] font-semibold text-primary">
                {diagResult.ok ? 'All MCP Health Checks Passed' : 'MCP Diagnostic Issues Detected'}
              </span>
              <span className="text-[11px] font-mono text-muted">
                {diagResult.checks.filter((c) => c.ok).length}/{diagResult.checks.length} passed · {diagResult.durationMs} ms · {diagResult.sseSessions} SSE active
              </span>
            </div>
            <Button size="xs" variant="ghost" onClick={() => setDiagResult(null)}>
              Dismiss
            </Button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {diagResult.checks.map((c) => (
              <div
                key={c.id}
                className={`rounded-lg border px-3 py-2 flex items-start gap-2 text-[12px] ${
                  c.ok
                    ? 'border-border-subtle bg-surface/70'
                    : 'border-warning/40 bg-warning/10'
                }`}
              >
                {c.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-success shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 text-warning shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <div className="font-medium text-primary">{c.label}</div>
                  <div className="text-[11px] font-mono text-secondary break-words">{c.detail}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <Tabs
        activeId={tab}
        onChange={(id) => setTab(id as typeof tab)}
        tabs={[
          { id: 'setup', label: 'Setup & Clients' },
          { id: 'playground', label: 'Tools & Playground', count: tools.length },
          { id: 'permissions', label: 'Permissions' },
          { id: 'logs', label: 'Audit Log', count: logs.length },
        ]}
      />

      {tab === 'setup' && loading && !config && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-5">
            <PanelSkeleton lines={6} heightClass="min-h-[320px]" />
          </div>
          <div className="lg:col-span-7">
            <PanelSkeleton lines={6} heightClass="min-h-[320px]" />
          </div>
        </div>
      )}

      {tab === 'setup' && (!loading || config) && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Credentials & Endpoints */}
          <div className="lg:col-span-5 rounded-xl border border-border-subtle bg-surface p-5 space-y-4">
            <h2 className="section-title">Connection Endpoints</h2>

            <div className="space-y-3">
              <div>
                <div className="text-[12px] font-medium text-secondary mb-1">Streamable HTTP Endpoint</div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 truncate rounded-lg bg-elevated border border-border-subtle px-3 py-2 font-mono text-[12px] text-primary">
                    {httpEndpoint}
                  </code>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Copy className="w-3.5 h-3.5" />}
                    onClick={() => copyValue(httpEndpoint, 'HTTP endpoint')}
                  >
                    Copy
                  </Button>
                </div>
              </div>

              <div>
                <div className="text-[12px] font-medium text-secondary mb-1">SSE Stream Endpoint</div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 truncate rounded-lg bg-elevated border border-border-subtle px-3 py-2 font-mono text-[12px] text-primary">
                    {sseEndpoint}
                  </code>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Copy className="w-3.5 h-3.5" />}
                    onClick={() => copyValue(sseEndpoint, 'SSE endpoint')}
                  >
                    Copy
                  </Button>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[12px] font-medium text-secondary">Bearer Access Token</span>
                  <button
                    type="button"
                    onClick={() => setRevealToken((r) => !r)}
                    className="apple-btn apple-btn-ghost inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[12px] text-[var(--accent-text)] cursor-pointer"
                  >
                    {revealToken ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                    <span>{revealToken ? 'Hide' : 'Reveal'}</span>
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 truncate rounded-lg bg-elevated border border-border-subtle px-3 py-2 font-mono text-[12px] text-primary">
                    {config ? (revealToken ? config.token : 'sh_mcp_••••••••••••••••••••••••••••') : 'Loading...'}
                  </code>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Copy className="w-3.5 h-3.5" />}
                    onClick={() => config && copyValue(config.token, 'MCP Token')}
                  >
                    Copy
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    icon={<RefreshCw className="w-3.5 h-3.5" />}
                    onClick={handleRotateToken}
                    title="Generate new Bearer token"
                  >
                    Rotate
                  </Button>
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-border-subtle space-y-2">
              <h3 className="text-[13px] font-semibold text-primary">Exposed MCP Resources</h3>
              <div className="space-y-1.5 max-h-52 overflow-y-auto">
                {resources.map((r) => (
                  <div key={r.uri} className="rounded-lg border border-border-subtle bg-elevated/40 px-3 py-2">
                    <div className="font-mono text-[12px] text-accent">{r.uri}</div>
                    <div className="text-[12px] text-secondary mt-0.5">{r.description}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Client Config Snippets */}
          <div className="lg:col-span-7 rounded-xl border border-border-subtle bg-surface p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="section-title">Connect an AI Client</h2>
                <p className="text-[13px] text-secondary mt-0.5">
                  Paste this snippet into your AI IDE or desktop agent to grant full MCP control.
                </p>
              </div>
              <Button
                size="sm"
                variant="primary"
                icon={<Copy className="w-3.5 h-3.5" />}
                onClick={() => copyValue(clientSnippet, 'Client MCP config')}
              >
                Copy Config
              </Button>
            </div>

            <Tabs
              variant="segmented"
              activeId={clientKind}
              onChange={(id) => setClientKind(id as ClientKind)}
              tabs={[
                { id: 'cursor', label: 'Cursor / Windsurf' },
                { id: 'claude', label: 'Claude Desktop' },
                { id: 'vscode', label: 'VS Code' },
                { id: 'curl', label: 'cURL Test' },
              ]}
            />

            <pre className="rounded-xl border border-border-subtle bg-app p-4 font-mono text-[12px] leading-6 text-primary whitespace-pre-wrap break-all overflow-x-auto">
              {clientSnippet}
            </pre>

            <div className="rounded-lg border border-border-subtle bg-elevated/35 p-3.5 text-[13px] text-secondary flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-accent shrink-0 mt-0.5" />
              <div>
                Supports both <span className="font-mono text-primary">Streamable HTTP (POST /api/mcp)</span> and{' '}
                <span className="font-mono text-primary">SSE (/api/mcp/sse)</span> transports with live audit logging and per-capability scopes.
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'playground' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Tool List */}
          <div className="lg:col-span-5 rounded-xl border border-border-subtle bg-surface p-3.5 space-y-3">
            <SearchField
              value={toolSearch}
              onChange={setToolSearch}
              placeholder={`Filter ${tools.length} MCP tools...`}
              ariaLabel="Filter MCP tools"
            />
            <div className="space-y-1.5 max-h-[520px] overflow-y-auto pr-1">
              {filteredTools.map((t) => {
                const active = selectedTool?.name === t.name;
                const permitted = config ? config.permissions[t.permission] : true;
                return (
                  <button
                    key={t.name}
                    type="button"
                    onClick={() => selectTool(t)}
                    className={`w-full text-left rounded-lg border p-3 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-accent ${
                      active
                        ? 'border-accent bg-accent/10'
                        : 'border-border-subtle bg-elevated/30 hover:border-border-strong'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[13px] font-medium text-primary truncate">
                        {t.name}
                      </span>
                      <span className="text-[11px] font-mono text-muted shrink-0">
                        {permitted ? t.category : `${t.category} (disabled)`}
                      </span>
                    </div>
                    <div className="text-[12px] text-secondary mt-1 line-clamp-2">{t.description}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Playground Runner */}
          <div className="lg:col-span-7 rounded-xl border border-border-subtle bg-surface p-5 space-y-4">
            {selectedTool ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-border-subtle">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="font-mono text-[16px] font-semibold text-primary">{selectedTool.name}</h2>
                      <span className="px-2 py-0.5 rounded-md bg-elevated border border-border-subtle text-[11px] font-mono text-secondary">
                        {selectedTool.category}
                      </span>
                    </div>
                    <p className="text-[13px] text-secondary mt-1">{selectedTool.description}</p>
                  </div>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={runningTool}
                    icon={<Play className="w-3.5 h-3.5" />}
                    onClick={handleRunTool}
                  >
                    Execute Tool
                  </Button>
                </div>

                <div>
                  <label htmlFor="mcp-tool-args" className="block text-[13px] font-medium text-primary mb-1.5">
                    JSON Arguments
                  </label>
                  <textarea
                    id="mcp-tool-args"
                    rows={6}
                    value={argsInput}
                    onChange={(e) => setArgsInput(e.target.value)}
                    className="w-full rounded-lg bg-app border border-border-subtle p-3 font-mono text-[12px] text-primary focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2 focus:border-accent"
                  />
                </div>

                {toolError && (
                  <div className="rounded-lg border border-error/40 bg-error/10 px-3.5 py-2.5 text-[13px] text-error font-mono">
                    {toolError}
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[13px] font-medium text-primary">Tool Response</span>
                    {toolOutput && (
                      <Button
                        size="xs"
                        variant="ghost"
                        icon={<Copy className="w-3 h-3" />}
                        onClick={() => copyValue(toolOutput, 'Tool response')}
                      >
                        Copy JSON
                      </Button>
                    )}
                  </div>
                  <pre className="rounded-lg border border-border-subtle bg-app p-3.5 font-mono text-[12px] leading-6 text-primary max-h-72 overflow-auto">
                    {toolOutput || 'Execute the tool above to inspect the live ServerHub MCP response.'}
                  </pre>
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}

      {tab === 'permissions' && config && (
        <div className="rounded-xl border border-border-subtle bg-surface p-6 max-w-3xl">
          <h2 className="section-title">MCP Security & Capability Scopes</h2>
          <p className="text-[13px] text-secondary mt-1 pb-4 border-b border-border-subtle">
            Control authentication and fine-grained AI agent permissions across ServerHub subsystems.
          </p>

          <SettingsRow
            label="Enable MCP Gateway"
            description="Allow external AI clients to connect to /api/mcp and /api/mcp/sse."
          >
            <Switch
              checked={config.enabled}
              onChange={(v) => patchConfig({ enabled: v })}
              ariaLabel="Enable MCP Gateway"
            />
          </SettingsRow>

          <SettingsRow
            label="Require Bearer Token"
            description="Enforce Authorization: Bearer token verification on all MCP HTTP and SSE endpoints."
          >
            <Switch
              checked={config.requireAuth}
              onChange={(v) => patchConfig({ requireAuth: v })}
              ariaLabel="Require Bearer Token"
            />
          </SettingsRow>

          <SettingsRow
            label="Host Telemetry & Read Access"
            description="Metrics, process list, active ports, server list, logs (redacted), and alerts."
          >
            <Switch
              checked={config.permissions.readTelemetry}
              onChange={(v) => patchPermission('readTelemetry', v)}
              ariaLabel="Read Telemetry Permission"
            />
          </SettingsRow>

          <SettingsRow
            label="Manage Servers, Groups & Processes"
            description="Create, configure, start, stop, restart servers/groups, and terminate OS processes."
          >
            <Switch
              checked={config.permissions.manageServers}
              onChange={(v) => patchPermission('manageServers', v)}
              ariaLabel="Manage Servers Permission"
            />
          </SettingsRow>

          <SettingsRow
            label="Workspace Filesystem Access"
            description="List, read, write, and create folders inside the ServerHub workspace."
          >
            <Switch
              checked={config.permissions.manageFiles}
              onChange={(v) => patchPermission('manageFiles', v)}
              ariaLabel="Workspace Files Permission"
            />
          </SettingsRow>

          <SettingsRow
            label="Run Shell Commands"
            description="Execute bash commands inside the workspace and inspect interactive terminal sessions."
          >
            <Switch
              checked={config.permissions.runShell}
              onChange={(v) => patchPermission('runShell', v)}
              ariaLabel="Run Shell Permission"
            />
          </SettingsRow>

          <SettingsRow
            label="Manage Remotes & Environment Variables"
            description="Add/probe remote SSH hosts and set global or per-server environment variables."
          >
            <Switch
              checked={config.permissions.manageRemotesAndEnv}
              onChange={(v) => patchPermission('manageRemotesAndEnv', v)}
              ariaLabel="Manage Remotes and Env Permission"
            />
          </SettingsRow>

          <SettingsRow
            label="Modify ServerHub Settings"
            description="Allow AI agents to adjust appearance, logging, metric thresholds, and process defaults."
          >
            <Switch
              checked={config.permissions.manageSettings}
              onChange={(v) => patchPermission('manageSettings', v)}
              ariaLabel="Modify Settings Permission"
            />
          </SettingsRow>
        </div>
      )}

      {tab === 'logs' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[13px] text-secondary">
              Recent MCP protocol and tool invocations ({logs.length})
            </span>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" icon={<RefreshCw className="w-3.5 h-3.5" />} onClick={loadInfo}>
                Refresh
              </Button>
              <Button
                size="sm"
                variant="danger"
                icon={<Trash2 className="w-3.5 h-3.5" />}
                disabled={logs.length === 0}
                onClick={async () => {
                  const res = await api.clearMcpLogs();
                  setLogs(res.logs);
                  pushToast('info', 'MCP audit log cleared');
                }}
              >
                Clear Log
              </Button>
            </div>
          </div>

          <DataTable
            data={logs}
            columns={logColumns}
            rowKey={(l) => l.id}
            loading={loading}
            emptyState={
              <div className="rounded-xl border border-border-subtle bg-surface p-10 text-center text-[13px] text-muted">
                No MCP calls recorded yet. Connect an AI client or run a tool in the Playground tab.
              </div>
            }
          />
        </div>
      )}
    </div>
  );
}
