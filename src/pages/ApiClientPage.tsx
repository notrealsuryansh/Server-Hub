import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  Clock,
  Copy,
  FileCode2,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Save,
  Send,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  ApiCollectionItem,
  ApiHistoryEntry,
  ApiKeyValueRow,
  ApiRequestDraft,
  ApiResponseData,
  HttpMethod,
  WebhookEvent,
} from '../shared/types';
import { api } from '../lib/api';
import { apiUrl, getApiOrigin } from '../lib/apiBase';
import { formatBytes } from '../lib/format';
import { useServerHub } from '../context/ServerHubContext';
import { Dialog } from '../components/ui/DialogAndMenu';
import { Button, Checkbox, EmptyState, Input, Select, Tabs } from '../components/ui/Primitives';
import { useToast } from '../components/ui/Toast';

const METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

function emptyDraft(): ApiRequestDraft {
  return {
    name: 'Local Health Check',
    method: 'GET',
    url: 'http://127.0.0.1:3000/api/metrics',
    params: [],
    headers: [{ id: 'h1', key: 'Accept', value: 'application/json', enabled: true }],
    bodyMode: 'none',
    bodyText: '{\n  "hello": "world"\n}',
    auth: { type: 'none' },
    envScope: 'global',
  };
}

function KeyValueEditor({
  rows,
  onChange,
  keyPlaceholder,
  valPlaceholder,
}: {
  rows: ApiKeyValueRow[];
  onChange: (next: ApiKeyValueRow[]) => void;
  keyPlaceholder: string;
  valPlaceholder: string;
}) {
  const addRow = () => {
    onChange([
      ...rows,
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, key: '', value: '', enabled: true },
    ]);
  };

  return (
    <div className="space-y-2">
      {rows.map((r, idx) => (
        <div key={r.id} className="flex items-center gap-2">
          <Checkbox
            ariaLabel={`Enable ${r.key || `row ${idx + 1}`}`}
            checked={r.enabled}
            onChange={(checked) => {
              const next = [...rows];
              next[idx] = { ...r, enabled: checked };
              onChange(next);
            }}
          />
          <Input
            aria-label={`Key ${idx + 1}`}
            mono
            className="flex-1"
            placeholder={keyPlaceholder}
            value={r.key}
            onChange={(e) => {
              const next = [...rows];
              next[idx] = { ...r, key: e.target.value };
              onChange(next);
            }}
          />
          <Input
            aria-label={`Value ${idx + 1}`}
            mono
            className="flex-1"
            placeholder={valPlaceholder}
            value={r.value}
            onChange={(e) => {
              const next = [...rows];
              next[idx] = { ...r, value: e.target.value };
              onChange(next);
            }}
          />
          <button
            type="button"
            aria-label={`Remove row ${idx + 1}`}
            onClick={() => onChange(rows.filter((_, i) => i !== idx))}
            className="apple-btn apple-btn-ghost p-1.5 rounded-lg text-muted hover:text-error cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
      <Button size="xs" variant="outline" icon={<Plus className="w-3.5 h-3.5" />} onClick={addRow}>
        Add Row
      </Button>
    </div>
  );
}

export function ApiClientPage() {
  const {
    servers,
    webhooks,
    refreshWebhooks,
    clearWebhooks,
    apiReplayDraft,
    setApiReplayDraft,
  } = useServerHub();
  const { pushToast } = useToast();

  const [topTab, setTopTab] = useState<'client' | 'webhooks'>('client');
  const [sidebarTab, setSidebarTab] = useState<'collections' | 'history'>('collections');
  const [reqSubTab, setReqSubTab] = useState<'params' | 'headers' | 'body' | 'auth'>('params');
  const [resSubTab, setResSubTab] = useState<'pretty' | 'raw' | 'headers'>('pretty');

  const [draft, setDraft] = useState<ApiRequestDraft>(() => emptyDraft());
  const [collectionFolder, setCollectionFolder] = useState('Local Services');
  const [collections, setCollections] = useState<ApiCollectionItem[]>([]);
  const [history, setHistory] = useState<ApiHistoryEntry[]>([]);
  const [response, setResponse] = useState<ApiResponseData | null>(null);
  const [sending, setSending] = useState(false);

  // Import dialogs
  const [curlOpen, setCurlOpen] = useState(false);
  const [curlText, setCurlText] = useState('');
  const [openApiOpen, setOpenApiOpen] = useState(false);
  const [openApiText, setOpenApiText] = useState('');

  // Webhook Inspector state
  const [selectedWebhookId, setSelectedWebhookId] = useState<string | null>(null);
  const [webhookChannel, setWebhookChannel] = useState('default');
  const [sendingTestHook, setSendingTestHook] = useState(false);

  const loadStored = useCallback(async () => {
    try {
      const res = await api.listApiCollections();
      setCollections(res.collections);
      setHistory(res.history);
    } catch {
      // ignore initial empty
    }
  }, []);

  useEffect(() => {
    void loadStored();
  }, [loadStored]);

  useEffect(() => {
    if (apiReplayDraft) {
      setDraft(apiReplayDraft);
      setTopTab('client');
      setApiReplayDraft(null);
      pushToast('info', 'Loaded webhook payload into API Client');
    }
  }, [apiReplayDraft, pushToast, setApiReplayDraft]);

  const selectedWebhook = useMemo(
    () => webhooks.find((w) => w.id === selectedWebhookId) || webhooks[0] || null,
    [selectedWebhookId, webhooks]
  );

  const ingestUrl = useMemo(() => {
    const origin = getApiOrigin();
    return `${origin}/api/webhooks/ingest/${webhookChannel.trim() || 'default'}`;
  }, [webhookChannel]);

  const handleSend = async () => {
    setSending(true);
    try {
      const res = await api.sendApiRequest(draft);
      setResponse(res.response);
      setHistory(res.history);
    } catch (err) {
      pushToast('error', 'Request failed', err instanceof Error ? err.message : undefined);
    } finally {
      setSending(false);
    }
  };

  const handleSaveToCollection = async () => {
    try {
      const res = await api.saveApiCollectionItem({
        ...draft,
        folder: collectionFolder.trim() || 'General',
        name: draft.name.trim() || `${draft.method} ${draft.url}`,
      });
      setCollections(res.collections);
      pushToast('success', 'Saved request to collection', res.item.name);
    } catch (err) {
      pushToast('error', 'Save failed', err instanceof Error ? err.message : undefined);
    }
  };

  const handleImportCurl = async () => {
    try {
      const res = await api.importCurlCommand(curlText);
      setDraft(res.draft);
      setCurlOpen(false);
      setCurlText('');
      pushToast('success', 'Imported cURL command');
    } catch (err) {
      pushToast('error', 'Invalid cURL command', err instanceof Error ? err.message : undefined);
    }
  };

  const handleImportOpenApi = async () => {
    try {
      const res = await api.importOpenApiSpec(openApiText, true);
      setCollections(res.collections);
      if (res.items[0]) setDraft(res.items[0]);
      setOpenApiOpen(false);
      setOpenApiText('');
      pushToast('success', `Imported ${res.imported} OpenAPI endpoint(s)`);
    } catch (err) {
      pushToast('error', 'Invalid OpenAPI JSON', err instanceof Error ? err.message : undefined);
    }
  };

  const handleReplayWebhook = (wh: WebhookEvent) => {
    const headers: ApiKeyValueRow[] = Object.entries(wh.headers)
      .filter(([k]) => !['host', 'content-length', 'connection'].includes(k.toLowerCase()))
      .slice(0, 12)
      .map(([k, v], idx) => ({ id: `wh-h-${idx}`, key: k, value: v, enabled: true }));
    const method = METHODS.includes(wh.method as HttpMethod) ? (wh.method as HttpMethod) : 'POST';
    const origin = getApiOrigin();
    setDraft({
      name: `Replay ${wh.channel}`,
      method,
      url: `${origin}${wh.path}`,
      params: [],
      headers,
      bodyMode: wh.body ? 'json' : 'none',
      bodyText: wh.body,
      auth: { type: 'none' },
      envScope: 'global',
    });
    setTopTab('client');
    pushToast('info', 'Webhook loaded into API Client');
  };

  const handleSendTestWebhook = async () => {
    setSendingTestHook(true);
    try {
      await fetch(apiUrl(`/api/webhooks/ingest/${encodeURIComponent(webhookChannel.trim() || 'default')}`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Webhook-Event': 'serverhub.test.ping',
        },
        body: JSON.stringify({
          event: 'serverhub.test.ping',
          channel: webhookChannel.trim() || 'default',
          timestamp: new Date().toISOString(),
          samplePayload: { service: 'payments-api', status: 'healthy' },
        }),
      });
      await refreshWebhooks();
      pushToast('success', 'Test webhook captured');
    } finally {
      setSendingTestHook(false);
    }
  };

  const serverQuickTargets = useMemo(() => {
    const seen = new Set<string>();
    const targets: Array<{ value: string; label: string }> = [];
    for (const s of servers) {
      if (!s.port) continue;
      const value = `http://127.0.0.1:${s.port}`;
      if (seen.has(value)) continue;
      seen.add(value);
      targets.push({ value, label: `${s.name} (:${s.port})` });
    }
    return targets;
  }, [servers]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="page-title">API Client & Webhooks</h1>
          <p className="text-[14px] text-secondary mt-1">
            Test local and remote HTTP endpoints with environment variables and inspect live incoming webhooks.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" icon={<Upload className="w-3.5 h-3.5" />} onClick={() => setCurlOpen(true)}>
            Import cURL
          </Button>
          <Button size="sm" variant="outline" icon={<FileCode2 className="w-3.5 h-3.5" />} onClick={() => setOpenApiOpen(true)}>
            Import OpenAPI
          </Button>
        </div>
      </div>

      <Tabs
        activeId={topTab}
        onChange={(id) => setTopTab(id as 'client' | 'webhooks')}
        tabs={[
          { id: 'client', label: 'HTTP API Client', count: collections.length },
          { id: 'webhooks', label: 'Webhook Inspector', count: webhooks.length },
        ]}
      />

      {topTab === 'client' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left Rail: Collections & History */}
          <div className="lg:col-span-4 rounded-xl border border-border-subtle bg-surface flex flex-col overflow-hidden max-h-[720px]">
            <div className="p-2.5 border-b border-border-subtle">
              <div className="apple-segment-group w-full">
                <button
                  type="button"
                  data-active={sidebarTab === 'collections'}
                  onClick={() => setSidebarTab('collections')}
                  className={`apple-segment-item flex-1 h-8 text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
                    sidebarTab === 'collections' ? 'text-primary' : 'text-secondary hover:text-primary'
                  }`}
                >
                  <Bookmark className="w-3.5 h-3.5" />
                  Collections ({collections.length})
                </button>
                <button
                  type="button"
                  data-active={sidebarTab === 'history'}
                  onClick={() => setSidebarTab('history')}
                  className={`apple-segment-item flex-1 h-8 text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
                    sidebarTab === 'history' ? 'text-primary' : 'text-secondary hover:text-primary'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" />
                  History ({history.length})
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
              {sidebarTab === 'collections' ? (
                collections.length === 0 ? (
                  <div className="text-[12px] text-muted p-4 text-center">
                    Save requests or import OpenAPI specs to build reusable endpoint collections.
                  </div>
                ) : (
                  collections.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-lg border border-border-subtle/70 bg-elevated/35 px-2.5 py-2 flex items-center justify-between gap-2 hover:border-border-strong"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setDraft(item);
                          setCollectionFolder(item.folder);
                        }}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-accent/15 text-accent">
                            {item.method}
                          </span>
                          <span className="text-[12px] font-medium text-primary truncate">{item.name}</span>
                        </div>
                        <div className="text-[11px] font-mono text-muted truncate mt-0.5">{item.folder}</div>
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${item.name}`}
                        onClick={async () => {
                          const res = await api.deleteApiCollectionItem(item.id);
                          setCollections(res.collections);
                        }}
                        className="p-1 text-muted hover:text-error cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )
              ) : history.length === 0 ? (
                <div className="text-[12px] text-muted p-4 text-center">No requests executed yet.</div>
              ) : (
                <>
                  <div className="flex justify-end pb-1">
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={async () => {
                        const res = await api.clearApiHistory();
                        setHistory(res.history);
                      }}
                    >
                      Clear History
                    </Button>
                  </div>
                  {history.map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => setDraft(h.requestSnapshot)}
                      className="w-full rounded-lg border border-border-subtle/70 bg-elevated/35 px-2.5 py-2 text-left hover:border-border-strong cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                        <span className="text-accent">{h.method}</span>
                        <span className={h.status < 400 ? 'text-success' : 'text-error'}>
                          {h.status} - {h.latencyMs} ms
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-secondary truncate mt-0.5">{h.url}</div>
                    </button>
                  ))}
                </>
              )}
            </div>
          </div>

          {/* Right Builder + Response */}
          <div className="lg:col-span-8 space-y-4">
            <div className="rounded-xl border border-border-subtle bg-surface p-4 space-y-3">
              {/* Save / Quick Server Target Bar */}
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  aria-label="Request name"
                  className="w-48"
                  placeholder="Request name"
                  value={draft.name}
                  onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                />
                <Input
                  aria-label="Collection folder"
                  className="w-36"
                  placeholder="Folder"
                  value={collectionFolder}
                  onChange={(e) => setCollectionFolder(e.target.value)}
                />
                <Select
                  ariaLabel="Environment scope"
                  className="w-44"
                  value={draft.envScope}
                  onChange={(v) => setDraft((d) => ({ ...d, envScope: v }))}
                  options={[
                    { value: 'global', label: 'Env: Global' },
                    ...servers.map((s) => ({ value: s.id, label: `Env: ${s.name}` })),
                  ]}
                />
                {serverQuickTargets.length > 0 && (
                  <Select
                    ariaLabel="Quick local server target"
                    className="w-48"
                    value=""
                    onChange={(base) => {
                      if (base) setDraft((d) => ({ ...d, url: `${base}/` }));
                    }}
                    options={[
                      { value: '', label: 'Target Server Port...' },
                      ...serverQuickTargets,
                    ]}
                  />
                )}
                <Button size="sm" variant="outline" icon={<Save className="w-3.5 h-3.5" />} onClick={handleSaveToCollection}>
                  Save
                </Button>
              </div>

              {/* URL & Method Bar */}
              <div className="flex items-center gap-2">
                <Select
                  ariaLabel="HTTP method"
                  className="w-32 font-mono"
                  value={draft.method}
                  onChange={(v) => setDraft((d) => ({ ...d, method: v as HttpMethod }))}
                  options={METHODS.map((m) => ({ value: m, label: m }))}
                />
                <Input
                  aria-label="Request URL"
                  mono
                  className="flex-1"
                  placeholder="http://127.0.0.1:8000/api/health or {{API_URL}}/users"
                  value={draft.url}
                  onChange={(e) => setDraft((d) => ({ ...d, url: e.target.value }))}
                />
                <Button variant="primary" icon={<Send className="w-4 h-4" />} loading={sending} onClick={handleSend}>
                  Send
                </Button>
              </div>

              <Tabs
                activeId={reqSubTab}
                onChange={(id) => setReqSubTab(id as typeof reqSubTab)}
                tabs={[
                  { id: 'params', label: 'Params', count: draft.params.length },
                  { id: 'headers', label: 'Headers', count: draft.headers.length },
                  { id: 'body', label: 'Body' },
                  { id: 'auth', label: 'Auth' },
                ]}
              />

              {reqSubTab === 'params' && (
                <KeyValueEditor
                  rows={draft.params}
                  onChange={(params) => setDraft((d) => ({ ...d, params }))}
                  keyPlaceholder="Query parameter"
                  valPlaceholder="Value or {{ENV_VAR}}"
                />
              )}

              {reqSubTab === 'headers' && (
                <KeyValueEditor
                  rows={draft.headers}
                  onChange={(headers) => setDraft((d) => ({ ...d, headers }))}
                  keyPlaceholder="Header name"
                  valPlaceholder="Header value"
                />
              )}

              {reqSubTab === 'body' && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <Select
                      ariaLabel="Request body mode"
                      className="w-44"
                      value={draft.bodyMode}
                      onChange={(v) => setDraft((d) => ({ ...d, bodyMode: v as ApiRequestDraft['bodyMode'] }))}
                      options={[
                        { value: 'none', label: 'None' },
                        { value: 'json', label: 'JSON' },
                        { value: 'form', label: 'Form URL-Encoded' },
                        { value: 'raw', label: 'Raw Text' },
                      ]}
                    />
                    {draft.bodyMode === 'json' && (
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => {
                          try {
                            const formatted = JSON.stringify(JSON.parse(draft.bodyText), null, 2);
                            setDraft((d) => ({ ...d, bodyText: formatted }));
                          } catch {
                            pushToast('warning', 'Body is not valid JSON');
                          }
                        }}
                      >
                        Format JSON
                      </Button>
                    )}
                  </div>
                  {draft.bodyMode !== 'none' && (
                    <textarea
                      aria-label="Request body payload"
                      rows={7}
                      value={draft.bodyText}
                      onChange={(e) => setDraft((d) => ({ ...d, bodyText: e.target.value }))}
                      className="w-full rounded-lg border border-border-subtle bg-app p-3 font-mono text-[12px] text-primary focus:border-accent focus:outline-none"
                    />
                  )}
                </div>
              )}

              {reqSubTab === 'auth' && (
                <div className="space-y-3">
                  <Select
                    ariaLabel="Authentication type"
                    className="w-48"
                    value={draft.auth.type}
                    onChange={(v) =>
                      setDraft((d) => ({ ...d, auth: { ...d.auth, type: v as ApiRequestDraft['auth']['type'] } }))
                    }
                    options={[
                      { value: 'none', label: 'No Auth' },
                      { value: 'bearer', label: 'Bearer Token' },
                      { value: 'basic', label: 'Basic Auth' },
                      { value: 'apikey', label: 'API Key' },
                    ]}
                  />
                  {draft.auth.type === 'bearer' && (
                    <Input
                      aria-label="Bearer token"
                      mono
                      placeholder="Token or {{API_TOKEN}}"
                      value={draft.auth.bearerToken || ''}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, auth: { ...d.auth, bearerToken: e.target.value } }))
                      }
                    />
                  )}
                  {draft.auth.type === 'basic' && (
                    <div className="grid grid-cols-2 gap-2">
                      <Input
                        aria-label="Basic auth username"
                        placeholder="Username"
                        value={draft.auth.basicUsername || ''}
                        onChange={(e) =>
                          setDraft((d) => ({ ...d, auth: { ...d.auth, basicUsername: e.target.value } }))
                        }
                      />
                      <Input
                        aria-label="Basic auth password"
                        type="password"
                        placeholder="Password"
                        value={draft.auth.basicPassword || ''}
                        onChange={(e) =>
                          setDraft((d) => ({ ...d, auth: { ...d.auth, basicPassword: e.target.value } }))
                        }
                      />
                    </div>
                  )}
                  {draft.auth.type === 'apikey' && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <Input
                        aria-label="API Key header or query name"
                        mono
                        placeholder="X-API-Key"
                        value={draft.auth.apiKeyName || ''}
                        onChange={(e) =>
                          setDraft((d) => ({ ...d, auth: { ...d.auth, apiKeyName: e.target.value } }))
                        }
                      />
                      <Input
                        aria-label="API Key value"
                        mono
                        placeholder="Value or {{API_KEY}}"
                        value={draft.auth.apiKeyValue || ''}
                        onChange={(e) =>
                          setDraft((d) => ({ ...d, auth: { ...d.auth, apiKeyValue: e.target.value } }))
                        }
                      />
                      <Select
                        ariaLabel="API Key placement"
                        value={draft.auth.apiKeyIn || 'header'}
                        onChange={(v) =>
                          setDraft((d) => ({ ...d, auth: { ...d.auth, apiKeyIn: v as 'header' | 'query' } }))
                        }
                        options={[
                          { value: 'header', label: 'In Header' },
                          { value: 'query', label: 'In Query' },
                        ]}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Response Panel */}
            <div className="rounded-xl border border-border-subtle bg-surface overflow-hidden">
              <div className="px-4 py-3 border-b border-border-subtle flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3 text-[13px]">
                  <span className="font-medium text-primary">Response</span>
                  {response && (
                    <div className="flex items-center gap-2 font-mono text-[12px]">
                      <span
                        className={`px-2 py-0.5 rounded ${
                          response.ok ? 'bg-success/15 text-success' : 'bg-error/15 text-error'
                        }`}
                      >
                        {response.status} {response.statusText}
                      </span>
                      <span className="text-secondary tabular-nums">{response.latencyMs} ms</span>
                      <span className="text-muted tabular-nums">{formatBytes(response.sizeBytes)}</span>
                    </div>
                  )}
                </div>
                {response && (
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="xs"
                      variant={resSubTab === 'pretty' ? 'secondary' : 'ghost'}
                      onClick={() => setResSubTab('pretty')}
                    >
                      Pretty
                    </Button>
                    <Button
                      size="xs"
                      variant={resSubTab === 'raw' ? 'secondary' : 'ghost'}
                      onClick={() => setResSubTab('raw')}
                    >
                      Raw
                    </Button>
                    <Button
                      size="xs"
                      variant={resSubTab === 'headers' ? 'secondary' : 'ghost'}
                      onClick={() => setResSubTab('headers')}
                    >
                      Headers ({Object.keys(response.headers).length})
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      icon={<Copy className="w-3.5 h-3.5" />}
                      onClick={() => {
                        navigator.clipboard?.writeText(response.body);
                        pushToast('info', 'Copied response body');
                      }}
                    >
                      Copy
                    </Button>
                  </div>
                )}
              </div>

              {!response ? (
                <div className="p-8 text-center text-[13px] text-muted">
                  Configure a request above and click Send to inspect status, latency, headers, and formatted JSON.
                </div>
              ) : resSubTab === 'headers' ? (
                <div className="divide-y divide-border-subtle max-h-80 overflow-y-auto text-[12px] font-mono">
                  {Object.entries(response.headers).map(([k, v]) => (
                    <div key={k} className="px-4 py-2 grid grid-cols-12 gap-2">
                      <span className="col-span-4 text-accent truncate">{k}</span>
                      <span className="col-span-8 text-primary break-all">{v}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <pre className="p-4 bg-app font-mono text-[12px] text-primary overflow-auto max-h-96 whitespace-pre-wrap break-all">
                  {response.body || '(empty response body)'}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Webhook Inspector Tab */}
      {topTab === 'webhooks' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-border-subtle bg-surface p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1 min-w-0 flex-1">
              <div className="flex items-center gap-2 text-[13px] font-medium text-primary">
                <Radio className="w-4 h-4 text-success" />
                <span>Live Webhook Capture Endpoint</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  aria-label="Webhook channel name"
                  mono
                  className="w-36"
                  value={webhookChannel}
                  onChange={(e) => setWebhookChannel(e.target.value)}
                />
                <code className="px-3 py-1.5 rounded-lg bg-app border border-border-subtle font-mono text-[12px] text-accent truncate">
                  {ingestUrl}
                </code>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                icon={<Copy className="w-3.5 h-3.5" />}
                onClick={() => {
                  navigator.clipboard?.writeText(ingestUrl);
                  pushToast('info', 'Copied webhook endpoint URL');
                }}
              >
                Copy URL
              </Button>
              <Button
                size="sm"
                variant="primary"
                icon={<Play className="w-3.5 h-3.5" />}
                loading={sendingTestHook}
                onClick={handleSendTestWebhook}
              >
                Send Test Webhook
              </Button>
              {webhooks.length > 0 && (
                <Button size="sm" variant="ghost" icon={<Trash2 className="w-3.5 h-3.5" />} onClick={clearWebhooks}>
                  Clear
                </Button>
              )}
            </div>
          </div>

          {webhooks.length === 0 ? (
            <EmptyState
              icon={<Radio className="w-6 h-6" />}
              title="Listening for incoming webhooks"
              description="Send any HTTP request to the capture URL above or click Send Test Webhook to inspect headers and JSON payloads in real time."
            />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-5 rounded-xl border border-border-subtle bg-surface divide-y divide-border-subtle max-h-[520px] overflow-y-auto">
                {webhooks.map((wh) => (
                  <button
                    key={wh.id}
                    type="button"
                    onClick={() => setSelectedWebhookId(wh.id)}
                    className={`w-full px-3.5 py-3 text-left transition-colors cursor-pointer ${
                      selectedWebhook?.id === wh.id ? 'bg-elevated' : 'hover:bg-hover/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="px-1.5 py-0.5 rounded bg-accent/15 text-accent font-mono text-[11px]">
                          {wh.method}
                        </span>
                        <span className="text-[13px] font-medium text-primary">#{wh.channel}</span>
                      </div>
                      <span className="text-[11px] font-mono text-muted">
                        {new Date(wh.receivedAt).toLocaleTimeString()}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-secondary truncate mt-1">{wh.path}</div>
                  </button>
                ))}
              </div>

              <div className="lg:col-span-7 rounded-xl border border-border-subtle bg-surface p-4 space-y-4">
                {selectedWebhook && (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border-subtle">
                      <div>
                        <div className="text-[14px] font-medium text-primary">
                          {selectedWebhook.method} {selectedWebhook.path}
                        </div>
                        <div className="text-[11px] font-mono text-muted">
                          From {selectedWebhook.remoteIp} - {new Date(selectedWebhook.receivedAt).toLocaleString()}
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<RotateCcw className="w-3.5 h-3.5" />}
                        onClick={() => handleReplayWebhook(selectedWebhook)}
                      >
                        Replay in API Client
                      </Button>
                    </div>

                    <div>
                      <div className="text-[12px] font-medium text-secondary mb-1.5">Headers</div>
                      <div className="rounded-lg border border-border-subtle bg-app divide-y divide-border-subtle/50 max-h-40 overflow-y-auto font-mono text-[11px]">
                        {Object.entries(selectedWebhook.headers).map(([k, v]) => (
                          <div key={k} className="px-3 py-1.5 grid grid-cols-12 gap-2">
                            <span className="col-span-4 text-accent truncate">{k}</span>
                            <span className="col-span-8 text-primary break-all">{v}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="text-[12px] font-medium text-secondary mb-1.5">Payload Body</div>
                      <pre className="rounded-lg border border-border-subtle bg-app p-3 font-mono text-[12px] text-primary max-h-60 overflow-auto whitespace-pre-wrap break-all">
                        {selectedWebhook.body || '(empty body)'}
                      </pre>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Import cURL Dialog */}
      <Dialog open={curlOpen} onClose={() => setCurlOpen(false)} title="Import cURL Command">
        <div className="space-y-3">
          <textarea
            aria-label="Paste cURL command"
            rows={5}
            value={curlText}
            onChange={(e) => setCurlText(e.target.value)}
            placeholder={`curl -X POST http://127.0.0.1:3000/api/webhooks/ingest/demo -H "Content-Type: application/json" -d '{"hello":"serverhub"}'`}
            className="w-full rounded-lg border border-border-subtle bg-app p-3 font-mono text-[12px] text-primary focus:border-accent focus:outline-none"
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCurlOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={handleImportCurl}>
              Import into Builder
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Import OpenAPI Dialog */}
      <Dialog open={openApiOpen} onClose={() => setOpenApiOpen(false)} title="Import OpenAPI JSON Specification">
        <div className="space-y-3">
          <textarea
            aria-label="Paste OpenAPI JSON"
            rows={7}
            value={openApiText}
            onChange={(e) => setOpenApiText(e.target.value)}
            placeholder='{"openapi":"3.0.0","info":{"title":"Sample API"},"servers":[{"url":"http://127.0.0.1:3000"}],"paths":{"/api/metrics":{"get":{"summary":"Get Metrics"}}}}'
            className="w-full rounded-lg border border-border-subtle bg-app p-3 font-mono text-[12px] text-primary focus:border-accent focus:outline-none"
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpenApiOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={handleImportOpenApi}>
              Import Endpoints
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
