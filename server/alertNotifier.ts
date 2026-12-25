import type { AppSettings, HostMetricsSnapshot, TelegramParseMode } from '../src/shared/types';
import { DEFAULT_TELEGRAM_TEMPLATES, renderTelegramTemplate } from '../src/shared/telegramTemplates';

export interface NotificationDispatchResult {
  telegramSent: boolean;
  telegramError?: string;
  webhookSent: boolean;
  webhookError?: string;
}

export interface SendTelegramOptions {
  botToken: string;
  chatId: string;
  text: string;
  parseMode?: TelegramParseMode;
  webhookUrl?: string;
}

export async function sendTelegramMessage(
  botTokenOrOpts: string | SendTelegramOptions,
  chatIdArg?: string,
  textArg?: string
): Promise<{ ok: boolean; error?: string; description?: string }> {
  const opts: SendTelegramOptions =
    typeof botTokenOrOpts === 'string'
      ? {
          botToken: botTokenOrOpts,
          chatId: chatIdArg || '',
          text: textArg || '',
          parseMode: 'plain',
        }
      : botTokenOrOpts;

  const token = (opts.botToken || '').trim();
  const chat = (opts.chatId || '').trim();
  const customWebhook = (opts.webhookUrl || '').trim();
  const cleanText = (opts.text || '').trim().slice(0, 3800);

  if (!cleanText) {
    return { ok: false, error: 'Message text cannot be empty.' };
  }

  let targetUrl = '';
  let usingCustomRelay = false;

  if (customWebhook) {
    if (!/^https?:\/\//i.test(customWebhook)) {
      return { ok: false, error: 'Telegram Webhook / Relay URL must start with http:// or https://.' };
    }
    targetUrl = customWebhook;
    usingCustomRelay = true;
  } else {
    if (!token || !chat) {
      return {
        ok: false,
        error: 'Telegram Bot Token and Chat ID are required (or configure a Webhook Relay URL).',
      };
    }
    targetUrl = `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);

  const payload: Record<string, unknown> = {
    text: cleanText,
    disable_web_page_preview: true,
  };
  if (chat) payload.chat_id = chat;
  if (opts.parseMode && opts.parseMode !== 'plain') {
    payload.parse_mode = opts.parseMode;
  }
  if (usingCustomRelay) {
    payload.app = 'ServerHub';
    payload.timestamp = new Date().toISOString();
  }

  try {
    const res = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const rawText = await res.text().catch(() => '');
    let data: { ok?: boolean; description?: string } = {};
    try {
      data = rawText ? (JSON.parse(rawText) as { ok?: boolean; description?: string }) : {};
    } catch {
      data = {};
    }

    if (!res.ok) {
      return {
        ok: false,
        error: data.description || `Telegram endpoint returned HTTP ${res.status}`,
      };
    }
    if (!usingCustomRelay && data.ok === false) {
      return {
        ok: false,
        error: data.description || 'Telegram API rejected message.',
      };
    }
    return {
      ok: true,
      description: usingCustomRelay
        ? `Delivered via Telegram webhook relay (HTTP ${res.status})`
        : 'Delivered via Telegram Bot API',
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to reach Telegram endpoint',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function dispatchAlertNotification(
  settings: AppSettings,
  event: {
    kind: 'crash' | 'threshold' | 'auto-heal' | 'info';
    severity: 'info' | 'warning' | 'critical';
    source: string;
    title: string;
    message: string;
    telemetry?: Partial<HostMetricsSnapshot> | null;
  }
): Promise<NotificationDispatchResult> {
  const result: NotificationDispatchResult = {
    telegramSent: false,
    webhookSent: false,
  };

  if (settings.notifications.doNotDisturb && event.severity !== 'critical') {
    return result;
  }

  const tg = settings.notifications.telegram;
  const hasDeliveryTarget =
    Boolean(tg?.webhookUrl?.trim()) || (Boolean(tg?.botToken?.trim()) && Boolean(tg?.chatId?.trim()));
  const shouldSendTg =
    Boolean(tg?.enabled) &&
    hasDeliveryTarget &&
    ((event.kind === 'crash' && tg.notifyOnCrash) ||
      (event.kind === 'threshold' && tg.notifyOnThreshold) ||
      (event.kind === 'auto-heal' && tg.notifyOnAutoHeal) ||
      event.kind === 'info');

  if (shouldSendTg && tg) {
    const parseMode = tg.parseMode || 'HTML';
    const templates = tg.templates || DEFAULT_TELEGRAM_TEMPLATES;
    const rawTemplate =
      event.kind === 'crash'
        ? templates.processCrash || DEFAULT_TELEGRAM_TEMPLATES.processCrash
        : event.kind === 'auto-heal'
        ? templates.autoHeal || DEFAULT_TELEGRAM_TEMPLATES.autoHeal
        : templates.telemetryCritical || DEFAULT_TELEGRAM_TEMPLATES.telemetryCritical;

    const text = renderTelegramTemplate(
      rawTemplate,
      {
        severity: event.severity,
        source: event.source,
        title: event.title,
        message: event.message,
        telemetry: event.telemetry,
      },
      parseMode
    );

    const tgRes = await sendTelegramMessage({
      botToken: tg.botToken,
      chatId: tg.chatId,
      webhookUrl: tg.webhookUrl,
      parseMode,
      text,
    });
    result.telegramSent = tgRes.ok;
    if (!tgRes.ok) {
      result.telegramError = tgRes.error;
      console.error(`[NOTIFY][TELEGRAM ERROR] ${event.source} · ${event.title} -> ${tgRes.error}`);
    } else if (process.env.SERVERHUB_HEADLESS === '1') {
      console.log(`[NOTIFY][TELEGRAM OK] ${event.source} · ${event.title}`);
    }
  }

  const webhookUrl = settings.integrations.webhookUrl?.trim();
  if (webhookUrl && /^https?:\/\//i.test(webhookUrl)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          app: 'ServerHub',
          ...event,
          timestamp: new Date().toISOString(),
        }),
        signal: controller.signal,
      });
      result.webhookSent = res.ok;
      if (!res.ok) {
        result.webhookError = `HTTP ${res.status}`;
        console.error(`[NOTIFY][WEBHOOK ERROR] ${event.source} · ${event.title} -> HTTP ${res.status}`);
      } else if (process.env.SERVERHUB_HEADLESS === '1') {
        console.log(`[NOTIFY][WEBHOOK OK] ${event.source} · ${event.title}`);
      }
    } catch (err) {
      result.webhookError = err instanceof Error ? err.message : 'Webhook request failed';
      console.error(`[NOTIFY][WEBHOOK ERROR] ${event.source} · ${event.title} -> ${result.webhookError}`);
    } finally {
      clearTimeout(timer);
    }
  }

  return result;
}
