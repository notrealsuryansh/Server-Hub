import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Bot,
  Check,
  CheckCheck,
  Eye,
  EyeOff,
  FileCode2,
  Info,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Send,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  AutoHealAction,
  AutoHealRule,
  AutoHealTrigger,
  TelegramAlertConfig,
  TelegramParseMode,
} from '../shared/types';
import {
  DEFAULT_TELEGRAM_TEMPLATES,
  TELEGRAM_TEMPLATE_PRESETS,
  TELEGRAM_TEMPLATE_VARIABLES,
  renderTelegramTemplate,
} from '../shared/telegramTemplates';
import { api } from '../lib/api';
import { formatTimestamp } from '../lib/format';
import { useServerHub } from '../context/ServerHubContext';
import {
  Button,
  EmptyState,
  FilterBar,
  Input,
  Select,
  SettingsRow,
  Switch,
  Tabs,
} from '../components/ui/Primitives';
import { useToast } from '../components/ui/Toast';

type TemplateKind = keyof TelegramAlertConfig['templates'];

export function AlertsPage() {
  const {
    alerts,
    servers,
    metrics,
    settings,
    updateSettings,
    ackAlert,
    ackAllAlerts,
    clearAlerts,
    refreshAlerts,
  } = useServerHub();
  const { pushToast } = useToast();

  const [section, setSection] = useState<'feed' | 'telegram' | 'auto-heal'>('feed');
  const [filter, setFilter] = useState<'all' | 'unacked' | 'critical' | 'warning'>('all');

  // Telegram local form state
  const savedTg = settings.notifications.telegram;
  const [tgEnabled, setTgEnabled] = useState(savedTg.enabled);
  const [tgToken, setTgToken] = useState(savedTg.botToken);
  const [tgChatId, setTgChatId] = useState(savedTg.chatId);
  const [tgWebhookUrl, setTgWebhookUrl] = useState(savedTg.webhookUrl || '');
  const [tgParseMode, setTgParseMode] = useState<TelegramParseMode>(savedTg.parseMode || 'HTML');
  const [tgNotifyCrash, setTgNotifyCrash] = useState(savedTg.notifyOnCrash);
  const [tgNotifyThreshold, setTgNotifyThreshold] = useState(savedTg.notifyOnThreshold);
  const [tgNotifyAutoHeal, setTgNotifyAutoHeal] = useState(savedTg.notifyOnAutoHeal);
  const [tgTemplates, setTgTemplates] = useState<TelegramAlertConfig['templates']>(() => ({
    ...DEFAULT_TELEGRAM_TEMPLATES,
    ...(savedTg.templates || {}),
  }));
  const [activeTemplateKind, setActiveTemplateKind] = useState<TemplateKind>('telemetryCritical');
  const [showToken, setShowToken] = useState(false);
  const [testingKind, setTestingKind] = useState<'ping' | 'telemetry' | 'crash' | null>(null);
  const [lastTestOutcome, setLastTestOutcome] = useState<{
    ok: boolean;
    kind: string;
    detail: string;
  } | null>(null);
  const templateTextareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const tg = settings.notifications.telegram;
    setTgEnabled(tg.enabled);
    setTgToken(tg.botToken);
    setTgChatId(tg.chatId);
    setTgWebhookUrl(tg.webhookUrl || '');
    setTgParseMode(tg.parseMode || 'HTML');
    setTgNotifyCrash(tg.notifyOnCrash);
    setTgNotifyThreshold(tg.notifyOnThreshold);
    setTgNotifyAutoHeal(tg.notifyOnAutoHeal);
    setTgTemplates({
      ...DEFAULT_TELEGRAM_TEMPLATES,
      ...(tg.templates || {}),
    });
  }, [settings.notifications.telegram]);

  // Auto-Heal new rule form
  const [ruleName, setRuleName] = useState('');
  const [ruleServerId, setRuleServerId] = useState('all');
  const [ruleTrigger, setRuleTrigger] = useState<AutoHealTrigger>('crash');
  const [ruleThreshold, setRuleThreshold] = useState(90);
  const [ruleCooldown, setRuleCooldown] = useState(60);
  const [ruleAction, setRuleAction] = useState<AutoHealAction>('restart-server');
  const [ruleNotifyTg, setRuleNotifyTg] = useState(true);
  const [testingRuleId, setTestingRuleId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    return alerts.filter((a) => {
      if (filter === 'unacked') return !a.acknowledged;
      if (filter === 'critical') return a.severity === 'critical';
      if (filter === 'warning') return a.severity === 'warning';
      return true;
    });
  }, [alerts, filter]);

  const unackedCount = alerts.filter((a) => !a.acknowledged).length;
  const rules = settings.autoHealRules || [];

  const livePreviewText = useMemo(() => {
    const tpl = tgTemplates[activeTemplateKind] || DEFAULT_TELEGRAM_TEMPLATES[activeTemplateKind];
    const sampleCtx =
      activeTemplateKind === 'processCrash'
        ? {
            severity: 'critical',
            source: servers[0]?.name || 'api-gateway',
            title: 'Unexpected Process Exit (code 1)',
            message: 'Process exited abruptly after SIGSEGV in worker pool.',
            telemetry: metrics,
          }
        : activeTemplateKind === 'autoHeal'
        ? {
            severity: 'warning',
            source: servers[0]?.name || 'api-gateway',
            title: 'Auto-Heal Rule Triggered: High Memory Guard',
            message: 'RAM 942 MB >= 90% -> executing restart-server.',
            telemetry: metrics,
          }
        : {
            severity: 'critical',
            source: 'Host System',
            title: 'Critical host CPU telemetry spike',
            message: `CPU usage reached ${(metrics?.cpuPercent ?? 96.4).toFixed(1)}% (threshold ${settings.metrics.cpuWarningThreshold}%).`,
            telemetry: metrics,
          };
    return renderTelegramTemplate(tpl, sampleCtx, tgParseMode);
  }, [
    activeTemplateKind,
    metrics,
    servers,
    settings.metrics.cpuWarningThreshold,
    tgParseMode,
    tgTemplates,
  ]);

  const handleSaveTelegram = async () => {
    await updateSettings(
      {
        ...settings,
        notifications: {
          ...settings.notifications,
          telegram: {
            enabled: tgEnabled,
            botToken: tgToken.trim(),
            chatId: tgChatId.trim(),
            webhookUrl: tgWebhookUrl.trim(),
            parseMode: tgParseMode,
            notifyOnCrash: tgNotifyCrash,
            notifyOnThreshold: tgNotifyThreshold,
            notifyOnAutoHeal: tgNotifyAutoHeal,
            templates: { ...tgTemplates },
          },
        },
      },
      true
    );
    pushToast('success', 'Telegram webhook & template settings saved');
  };

  const handleSendTestPing = async (kind: 'ping' | 'telemetry' | 'crash') => {
    setTestingKind(kind);
    const tpl =
      kind === 'telemetry'
        ? tgTemplates.telemetryCritical
        : kind === 'crash'
        ? tgTemplates.processCrash
        : undefined;
    try {
      const res = await api.testTelegramAlert({
        botToken: tgToken.trim(),
        chatId: tgChatId.trim(),
        webhookUrl: tgWebhookUrl.trim(),
        parseMode: tgParseMode,
        testKind: kind,
        template: tpl,
      });
      const detail = res.description || 'Delivered successfully';
      setLastTestOutcome({ ok: true, kind, detail });
      pushToast('success', `Telegram ${kind} test delivered`, detail);
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Delivery failed';
      setLastTestOutcome({ ok: false, kind, detail });
      pushToast('error', `Telegram ${kind} test failed`, detail);
    } finally {
      setTestingKind(null);
    }
  };

  const insertVariableToken = (token: string) => {
    const el = templateTextareaRef.current;
    const current = tgTemplates[activeTemplateKind] || '';
    if (!el) {
      setTgTemplates((prev) => ({
        ...prev,
        [activeTemplateKind]: `${current}${current ? ' ' : ''}${token}`,
      }));
      return;
    }
    const start = el.selectionStart ?? current.length;
    const end = el.selectionEnd ?? current.length;
    const next = current.slice(0, start) + token + current.slice(end);
    setTgTemplates((prev) => ({ ...prev, [activeTemplateKind]: next }));
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    }, 10);
  };

  const applyPreset = (presetId: string) => {
    const found = TELEGRAM_TEMPLATE_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setTgParseMode(found.parseMode);
    setTgTemplates({ ...found.templates });
    pushToast('info', `Applied "${found.label}" formatting preset`);
  };

  const handleAddRule = async () => {
    const trimmedName =
      ruleName.trim() ||
      `${ruleTrigger === 'crash' ? 'Crash Recovery' : ruleTrigger === 'high-cpu' ? 'CPU Guard' : 'Memory Guard'} Rule`;
    const newRule: AutoHealRule = {
      id: `heal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: trimmedName,
      enabled: true,
      serverId: ruleServerId,
      trigger: ruleTrigger,
      thresholdPercent: Math.min(100, Math.max(10, Number(ruleThreshold) || 90)),
      cooldownSeconds: Math.max(10, Number(ruleCooldown) || 60),
      action: ruleAction,
      notifyTelegram: ruleNotifyTg,
      lastTriggeredAt: null,
      triggerCount: 0,
    };

    await updateSettings(
      {
        ...settings,
        autoHealRules: [...rules, newRule],
      },
      true
    );
    setRuleName('');
    pushToast('success', 'Auto-Heal rule created', newRule.name);
  };

  const toggleRule = async (id: string, enabled: boolean) => {
    await updateSettings(
      {
        ...settings,
        autoHealRules: rules.map((r) => (r.id === id ? { ...r, enabled } : r)),
      },
      true
    );
  };

  const deleteRule = async (id: string) => {
    await updateSettings(
      {
        ...settings,
        autoHealRules: rules.filter((r) => r.id !== id),
      },
      true
    );
    pushToast('info', 'Auto-Heal rule deleted');
  };

  const handleTestRule = async (ruleId: string) => {
    setTestingRuleId(ruleId);
    try {
      await api.testAutoHealRule(ruleId);
      await refreshAlerts();
      pushToast('success', 'Auto-Heal rule test triggered', 'Recorded in Alert Feed');
    } catch (err) {
      pushToast('error', 'Failed to test rule', err instanceof Error ? err.message : undefined);
    } finally {
      setTestingRuleId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="page-title">Alerts & Auto-Heal</h1>
          <p className="text-[14px] text-secondary mt-1">
            Process crash alerts, Telegram (tg) webhook & telemetry templates, and automated self-healing rules.
          </p>
        </div>

        {section === 'feed' && (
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
        )}
      </div>

      <Tabs
        variant="segmented"
        activeId={section}
        onChange={(id) => setSection(id as typeof section)}
        tabs={[
          {
            id: 'feed',
            label: 'Alert Feed',
            icon: <Bell className="w-3.5 h-3.5" />,
            count: unackedCount > 0 ? unackedCount : alerts.length,
          },
          {
            id: 'telegram',
            label: 'Telegram Bot (tg)',
            icon: <Send className="w-3.5 h-3.5" />,
          },
          {
            id: 'auto-heal',
            label: 'Auto-Heal Rules',
            icon: <ShieldCheck className="w-3.5 h-3.5" />,
            count: rules.length,
          },
        ]}
      />

      {section === 'feed' && (
        <>
          <FilterBar>
            <Tabs
              variant="segmented"
              activeId={filter}
              onChange={(id) => setFilter(id as typeof filter)}
              tabs={[
                { id: 'all', label: 'All', count: alerts.length },
                { id: 'unacked', label: 'Unacknowledged', count: unackedCount },
                {
                  id: 'critical',
                  label: 'Critical',
                  count: alerts.filter((a) => a.severity === 'critical').length,
                },
                {
                  id: 'warning',
                  label: 'Warnings',
                  count: alerts.filter((a) => a.severity === 'warning').length,
                },
              ]}
            />
          </FilterBar>

          {filtered.length === 0 ? (
            <EmptyState
              icon={<Bell className="w-5 h-5" />}
              title="No alerts recorded"
              description="Alerts appear here when a managed server crashes unexpectedly, host thresholds trigger, or an Auto-Heal rule runs."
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
        </>
      )}

      {section === 'telegram' && (
        <div className="space-y-5 max-w-4xl">
          {/* Card 1: Credentials, Webhook Endpoint & Test Pings */}
          <div className="rounded-2xl border border-border-subtle bg-surface p-6 space-y-5">
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-border-subtle">
              <div className="flex items-start gap-3 flex-1 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-elevated border border-border-subtle flex items-center justify-center text-[var(--accent-text)] shrink-0">
                  <Bot className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-[16px] font-semibold text-primary">
                    Telegram Webhook & Bot Integration
                  </h2>
                  <p className="text-[13px] text-secondary mt-0.5">
                    Deliver real-time critical host telemetry, crash, and Auto-Heal alerts via the Telegram Bot API or a custom Telegram webhook relay.
                  </p>
                </div>
              </div>
              <div className="shrink-0 pt-0.5">
                <Switch
                  checked={tgEnabled}
                  onChange={setTgEnabled}
                  ariaLabel="Enable Telegram notifications"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="tg-bot-token" className="text-[13px] font-medium text-primary">
                  Telegram Bot Token
                </label>
                <div className="relative flex items-center">
                  <Input
                    id="tg-bot-token"
                    type={showToken ? 'text' : 'password'}
                    mono
                    value={tgToken}
                    onChange={(e) => setTgToken(e.target.value)}
                    placeholder="123456789:ABCdefGhIJKlmNoPQR..."
                    className="pr-9"
                  />
                  <button
                    type="button"
                    onClick={() => setShowToken((s) => !s)}
                    aria-label={showToken ? 'Hide Bot Token' : 'Show Bot Token'}
                    className="absolute right-2.5 text-muted hover:text-primary cursor-pointer"
                  >
                    {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <p className="text-[12px] text-muted">
                  Create a bot via <span className="font-mono">@BotFather</span> and paste the token.
                </p>
              </div>

              <Input
                id="tg-chat-id"
                label="Telegram Chat ID"
                mono
                value={tgChatId}
                onChange={(e) => setTgChatId(e.target.value)}
                placeholder="-1001234567890 or 987654321"
                hint="Send /start to your bot first so it can message your Chat ID."
              />

              <Input
                id="tg-webhook-url"
                label="Custom Telegram Webhook / Relay URL (Optional)"
                mono
                value={tgWebhookUrl}
                onChange={(e) => setTgWebhookUrl(e.target.value)}
                placeholder="https://relay.example.com/telegram-webhook"
                hint="Leave blank to send directly via api.telegram.org using your Bot Token."
              />

              <Select
                label="Formatting Parse Mode"
                value={tgParseMode}
                onChange={(v) => setTgParseMode(v as TelegramParseMode)}
                options={[
                  { value: 'HTML', label: 'HTML Tags (Recommended)' },
                  { value: 'Markdown', label: 'Markdown' },
                  { value: 'plain', label: 'Plain Text' },
                ]}
              />
            </div>

            <div className="rounded-xl border border-border-subtle bg-elevated/30 px-4 divide-y divide-border-subtle">
              <SettingsRow
                label="Critical Host Telemetry & Threshold Alerts"
                description="Dispatch formatted Telegram alerts when CPU, RAM, or Disk telemetry crosses configured warning or critical levels."
              >
                <Switch
                  checked={tgNotifyThreshold}
                  onChange={setTgNotifyThreshold}
                  ariaLabel="Telegram threshold alerts"
                />
              </SettingsRow>
              <SettingsRow
                label="Process Crash Alerts"
                description="Dispatch Telegram alerts immediately when a managed server terminates unexpectedly."
              >
                <Switch
                  checked={tgNotifyCrash}
                  onChange={setTgNotifyCrash}
                  ariaLabel="Telegram crash alerts"
                />
              </SettingsRow>
              <SettingsRow
                label="Auto-Heal Execution Alerts"
                description="Send confirmation messages whenever an Auto-Heal rule restarts or stops a server."
              >
                <Switch
                  checked={tgNotifyAutoHeal}
                  onChange={setTgNotifyAutoHeal}
                  ariaLabel="Telegram auto-heal alerts"
                />
              </SettingsRow>
            </div>

            {/* Test Ping Action Buttons & Delivery Result */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  icon={<Radio className="w-3.5 h-3.5" />}
                  loading={testingKind === 'ping'}
                  onClick={() => void handleSendTestPing('ping')}
                >
                  Test Ping
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  icon={<Activity className="w-3.5 h-3.5 text-warning" />}
                  loading={testingKind === 'telemetry'}
                  onClick={() => void handleSendTestPing('telemetry')}
                >
                  Test Critical Telemetry
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  icon={<AlertTriangle className="w-3.5 h-3.5 text-error" />}
                  loading={testingKind === 'crash'}
                  onClick={() => void handleSendTestPing('crash')}
                >
                  Test Crash Alert
                </Button>
              </div>

              <Button variant="primary" onClick={() => void handleSaveTelegram()}>
                Save Telegram Config
              </Button>
            </div>

            {lastTestOutcome && (
              <div
                className={`rounded-xl border px-3.5 py-2.5 text-[12.5px] flex items-center justify-between gap-3 ${
                  lastTestOutcome.ok
                    ? 'border-success/35 bg-success/10 text-success'
                    : 'border-error/35 bg-error/10 text-error'
                }`}
              >
                <span className="truncate">
                  <strong className="uppercase">{lastTestOutcome.kind}:</strong>{' '}
                  {lastTestOutcome.detail}
                </span>
              </div>
            )}
          </div>

          {/* Card 2: Formatting Templates for Critical Host Telemetry Events */}
          <div className="rounded-2xl border border-border-subtle bg-surface p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-border-subtle">
              <div className="flex items-start gap-2.5">
                <FileCode2 className="w-4 h-4 text-[var(--accent-text)] mt-1 shrink-0" />
                <div>
                  <h3 className="text-[15px] font-semibold text-primary">
                    Formatting Templates
                  </h3>
                  <p className="text-[12.5px] text-secondary mt-0.5">
                    Customize message layouts and telemetry placeholders for critical host CPU/RAM/Disk spikes, crashes, and Auto-Heal events.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {TELEGRAM_TEMPLATE_PRESETS.map((preset) => (
                  <Button
                    key={preset.id}
                    size="xs"
                    variant="outline"
                    onClick={() => applyPreset(preset.id)}
                  >
                    {preset.label}
                  </Button>
                ))}
                <Button
                  size="xs"
                  variant="ghost"
                  icon={<RotateCcw className="w-3 h-3" />}
                  onClick={() => {
                    setTgTemplates((prev) => ({
                      ...prev,
                      [activeTemplateKind]: DEFAULT_TELEGRAM_TEMPLATES[activeTemplateKind],
                    }));
                    pushToast('info', 'Reset active template to default');
                  }}
                >
                  Reset
                </Button>
              </div>
            </div>

            <Tabs
              variant="segmented"
              activeId={activeTemplateKind}
              onChange={(id) => setActiveTemplateKind(id as TemplateKind)}
              tabs={[
                { id: 'telemetryCritical', label: 'Critical Host Telemetry' },
                { id: 'processCrash', label: 'Process Crash' },
                { id: 'autoHeal', label: 'Auto-Heal Event' },
              ]}
            />

            {/* Variable Placeholder Chips */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-muted mr-1">Insert variable:</span>
              {TELEGRAM_TEMPLATE_VARIABLES.map((v) => (
                <button
                  key={v.token}
                  type="button"
                  onClick={() => insertVariableToken(v.token)}
                  title={`Insert ${v.label} (${v.token})`}
                  className="px-2 py-0.5 rounded-full text-[11px] font-mono bg-elevated hover:bg-hover border border-border-subtle text-secondary hover:text-primary transition-colors cursor-pointer"
                >
                  {v.token}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="tg-template-editor"
                  className="text-[12.5px] font-medium text-primary"
                >
                  Template Source ({tgParseMode})
                </label>
                <textarea
                  ref={templateTextareaRef}
                  id="tg-template-editor"
                  rows={8}
                  value={tgTemplates[activeTemplateKind] || ''}
                  onChange={(e) =>
                    setTgTemplates((prev) => ({
                      ...prev,
                      [activeTemplateKind]: e.target.value,
                    }))
                  }
                  className="w-full rounded-xl border border-border-subtle bg-app p-3 font-mono text-[12px] text-primary leading-relaxed focus:outline-none focus:border-accent resize-y"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[12.5px]">
                  <span className="font-medium text-primary">Live Rendered Payload Preview</span>
                  <span className="text-[11px] font-mono text-muted">
                    {metrics ? `${metrics.hostname} · ${metrics.cpuPercent.toFixed(0)}% CPU` : 'Sample Host'}
                  </span>
                </div>
                <pre className="h-[196px] overflow-y-auto rounded-xl border border-border-subtle bg-app p-3 font-mono text-[12px] text-secondary whitespace-pre-wrap break-words leading-relaxed m-0">
                  {livePreviewText}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}

      {section === 'auto-heal' && (
        <div className="space-y-5">
          {/* Create Auto-Heal Rule Card */}
          <div className="rounded-2xl border border-border-subtle bg-surface p-5 space-y-4">
            <div>
              <h2 className="text-[15px] font-semibold text-primary">Create Auto-Heal Rule</h2>
              <p className="text-[12.5px] text-secondary mt-0.5">
                Define automatic recovery policies triggered on crashes or resource spikes, with optional Telegram alerts.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              <Input
                label="Rule Name"
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                placeholder="e.g. API Memory Guard"
              />
              <Select
                label="Target Server"
                value={ruleServerId}
                onChange={setRuleServerId}
                options={[
                  { value: 'all', label: 'All Managed Servers' },
                  ...servers.map((s) => ({ value: s.id, label: s.name })),
                ]}
              />
              <Select
                label="Trigger Condition"
                value={ruleTrigger}
                onChange={(v) => setRuleTrigger(v as AutoHealTrigger)}
                options={[
                  { value: 'crash', label: 'Unexpected Process Crash' },
                  { value: 'high-cpu', label: 'High CPU Utilization (%)' },
                  { value: 'high-ram', label: 'High RAM Utilization (%)' },
                ]}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 items-end">
              <Input
                label={ruleTrigger === 'crash' ? 'Threshold % (Resource Rules)' : 'Threshold (%)'}
                type="number"
                mono
                disabled={ruleTrigger === 'crash'}
                min={10}
                max={100}
                value={ruleThreshold}
                onChange={(e) => setRuleThreshold(Number(e.target.value) || 90)}
              />
              <Input
                label="Cooldown (Seconds)"
                type="number"
                mono
                min={10}
                value={ruleCooldown}
                onChange={(e) => setRuleCooldown(Number(e.target.value) || 60)}
              />
              <Select
                label="Action"
                value={ruleAction}
                onChange={(v) => setRuleAction(v as AutoHealAction)}
                options={[
                  { value: 'restart-server', label: 'Restart Server' },
                  { value: 'stop-server', label: 'Stop Server' },
                  { value: 'alert-only', label: 'Alert Only (No Restart)' },
                ]}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-border-subtle">
              <div className="flex items-center gap-2.5">
                <Switch
                  checked={ruleNotifyTg}
                  onChange={setRuleNotifyTg}
                  ariaLabel="Notify Telegram when rule triggers"
                />
                <span className="text-[13px] text-secondary">
                  Send Telegram alert when triggered
                </span>
              </div>

              <Button
                variant="primary"
                icon={<Plus className="w-4 h-4" />}
                onClick={() => void handleAddRule()}
              >
                Add Auto-Heal Rule
              </Button>
            </div>
          </div>

          {/* Configured Rules List */}
          {rules.length === 0 ? (
            <EmptyState
              icon={<ShieldCheck className="w-5 h-5" />}
              title="No Auto-Heal rules configured"
              description="Create a rule above to automatically restart crashed services or contain high CPU/RAM usage."
            />
          ) : (
            <div className="rounded-xl border border-border-subtle bg-surface divide-y divide-border-subtle overflow-hidden">
              {rules.map((rule) => {
                const targetName =
                  rule.serverId === 'all'
                    ? 'All Servers'
                    : servers.find((s) => s.id === rule.serverId)?.name || 'Missing Server';
                const triggerLabel =
                  rule.trigger === 'crash'
                    ? 'Process Crash'
                    : rule.trigger === 'high-cpu'
                    ? `CPU >= ${rule.thresholdPercent}%`
                    : `RAM >= ${rule.thresholdPercent}%`;
                const actionLabel =
                  rule.action === 'restart-server'
                    ? 'Restart Server'
                    : rule.action === 'stop-server'
                    ? 'Stop Server'
                    : 'Alert Only';

                return (
                  <div
                    key={rule.id}
                    className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[14px] font-semibold text-primary">{rule.name}</span>
                        <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-elevated border border-border-subtle text-secondary">
                          {targetName}
                        </span>
                        {rule.notifyTelegram && (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--accent-fill)]/15 text-[var(--accent-text)]">
                            tg alert
                          </span>
                        )}
                      </div>
                      <div className="text-[12.5px] text-secondary font-mono">
                        If {triggerLabel} → {actionLabel} · Cooldown {rule.cooldownSeconds}s · Triggered{' '}
                        {rule.triggerCount || 0} time(s)
                        {rule.lastTriggeredAt
                          ? ` (last: ${formatTimestamp(rule.lastTriggeredAt, settings.logs.timestampFormat)})`
                          : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        size="xs"
                        variant="outline"
                        icon={<Play className="w-3 h-3" />}
                        loading={testingRuleId === rule.id}
                        onClick={() => void handleTestRule(rule.id)}
                      >
                        Test
                      </Button>
                      <Switch
                        checked={rule.enabled}
                        onChange={(v) => void toggleRule(rule.id, v)}
                        ariaLabel={`Toggle ${rule.name}`}
                      />
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => void deleteRule(rule.id)}
                        title="Delete rule"
                      >
                        <Trash2 className="w-3.5 h-3.5 text-error" />
                      </Button>
                    </div>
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
