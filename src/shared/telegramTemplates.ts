import type { HostMetricsSnapshot, TelegramAlertConfig, TelegramParseMode } from './types';

export const DEFAULT_TELEGRAM_TEMPLATES: TelegramAlertConfig['templates'] = {
  telemetryCritical: [
    '<b>[{{severity}}] Host Telemetry Alert — {{hostname}}</b>',
    '<b>Event:</b> {{title}}',
    '<b>Source:</b> <code>{{source}}</code> ({{platform}})',
    '<b>CPU:</b> <code>{{cpuPercent}}%</code>  |  <b>RAM:</b> <code>{{ramPercent}}%</code> (<code>{{ramUsedMb}}/{{ramTotalMb}} MB</code>)',
    '<b>Disk:</b> <code>{{diskPercent}}%</code>',
    '<b>Detail:</b> {{message}}',
    '<i>{{timestamp}}</i>',
  ].join('\n'),
  processCrash: [
    '<b>[{{severity}}] Process Crash — {{source}}</b>',
    '<b>Host:</b> <code>{{hostname}}</code>',
    '<b>Title:</b> {{title}}',
    '<b>Detail:</b> {{message}}',
    '<i>{{timestamp}}</i>',
  ].join('\n'),
  autoHeal: [
    '<b>[AUTO-HEAL] {{title}}</b>',
    '<b>Target:</b> <code>{{source}}</code> on <code>{{hostname}}</code>',
    '<b>CPU:</b> <code>{{cpuPercent}}%</code>  |  <b>RAM:</b> <code>{{ramPercent}}%</code>',
    '<b>Action:</b> {{message}}',
    '<i>{{timestamp}}</i>',
  ].join('\n'),
};

export interface TelegramTemplatePreset {
  id: string;
  label: string;
  parseMode: TelegramParseMode;
  templates: TelegramAlertConfig['templates'];
}

export const TELEGRAM_TEMPLATE_PRESETS: TelegramTemplatePreset[] = [
  {
    id: 'detailed-telemetry',
    label: 'Detailed Host Telemetry',
    parseMode: 'HTML',
    templates: DEFAULT_TELEGRAM_TEMPLATES,
  },
  {
    id: 'compact-ops',
    label: 'Compact Ops Ping',
    parseMode: 'Markdown',
    templates: {
      telemetryCritical:
        '*[{{severity}}]* `{{hostname}}` — {{title}}\nCPU `{{cpuPercent}}%` · RAM `{{ramPercent}}%` (`{{ramUsedMb}}/{{ramTotalMb}} MB`) · Disk `{{diskPercent}}%`\n{{message}}',
      processCrash:
        '*[CRASH]* `{{source}}` on `{{hostname}}` — {{title}}\n{{message}}',
      autoHeal:
        '*[AUTO-HEAL]* `{{source}}` — {{title}}\n{{message}}',
    },
  },
  {
    id: 'plain-brief',
    label: 'Plain Text Incident',
    parseMode: 'plain',
    templates: {
      telemetryCritical:
        '[{{severity}}] {{hostname}} | {{title}}\nCPU: {{cpuPercent}}% | RAM: {{ramPercent}}% ({{ramUsedMb}}/{{ramTotalMb}} MB) | Disk: {{diskPercent}}%\n{{message}}\nTime: {{timestamp}}',
      processCrash:
        '[{{severity}}] {{source}} ({{hostname}}) | {{title}}\n{{message}}\nTime: {{timestamp}}',
      autoHeal:
        '[AUTO-HEAL] {{source}} ({{hostname}}) | {{title}}\n{{message}}\nTime: {{timestamp}}',
    },
  },
];

export const TELEGRAM_TEMPLATE_VARIABLES: Array<{ token: string; label: string }> = [
  { token: '{{severity}}', label: 'Severity' },
  { token: '{{hostname}}', label: 'Hostname' },
  { token: '{{platform}}', label: 'Platform' },
  { token: '{{cpuPercent}}', label: 'CPU %' },
  { token: '{{ramPercent}}', label: 'RAM %' },
  { token: '{{ramUsedMb}}', label: 'RAM Used MB' },
  { token: '{{ramTotalMb}}', label: 'RAM Total MB' },
  { token: '{{diskPercent}}', label: 'Disk %' },
  { token: '{{source}}', label: 'Source' },
  { token: '{{title}}', label: 'Title' },
  { token: '{{message}}', label: 'Message' },
  { token: '{{timestamp}}', label: 'Timestamp' },
];

export function escapeTelegramValue(value: string, parseMode: TelegramParseMode): string {
  if (parseMode === 'HTML') {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }
  if (parseMode === 'Markdown') {
    return value.replace(/([_*`\[])/g, '\\$1');
  }
  return value;
}

export interface TelegramRenderContext {
  severity: string;
  source: string;
  title: string;
  message: string;
  timestamp?: string;
  telemetry?: Partial<HostMetricsSnapshot> | null;
}

export function renderTelegramTemplate(
  template: string,
  ctx: TelegramRenderContext,
  parseMode: TelegramParseMode
): string {
  const t = ctx.telemetry || {};
  const values: Record<string, string> = {
    severity: ctx.severity.toUpperCase(),
    hostname: String(t.hostname || 'localhost'),
    platform: String(t.platform || 'linux'),
    cpuPercent: typeof t.cpuPercent === 'number' ? t.cpuPercent.toFixed(1) : '0.0',
    ramPercent: typeof t.ramPercent === 'number' ? t.ramPercent.toFixed(1) : '0.0',
    ramUsedMb: typeof t.ramUsedMb === 'number' ? String(Math.round(t.ramUsedMb)) : '0',
    ramTotalMb: typeof t.ramTotalMb === 'number' ? String(Math.round(t.ramTotalMb)) : '0',
    diskPercent: typeof t.diskPercent === 'number' ? t.diskPercent.toFixed(1) : '0.0',
    source: ctx.source || 'ServerHub',
    title: ctx.title || 'Alert',
    message: ctx.message || '',
    timestamp: ctx.timestamp || new Date().toISOString(),
  };

  let output = template || DEFAULT_TELEGRAM_TEMPLATES.telemetryCritical;
  for (const [key, raw] of Object.entries(values)) {
    const safe = escapeTelegramValue(raw, parseMode);
    output = output.split(`{{${key}}}`).join(safe);
  }
  return output.trim().slice(0, 3800);
}
