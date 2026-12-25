import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { DEFAULT_SETTINGS } from './src/shared/defaults';
import { DEFAULT_TELEGRAM_TEMPLATES, renderTelegramTemplate } from './src/shared/telegramTemplates';
import type {
  AppSettings,
  ApiCollectionItem,
  ApiRequestDraft,
  DatabasePartitionEngine,
  DoctorFixAction,
  EnvVariable,
  HostMetricsSnapshot,
  ManagedServer,
  RemoteServer,
  ServerGroup,
  ServerRepoLink,
  TelegramParseMode,
} from './src/shared/types';
import {
  allocateServerPartitions,
  buildCompanionServiceDrafts,
  buildPartitionEnvVars,
  detectPartitionCollisions,
  getRequiredPartitionDirs,
  normalizePartitionsConfig,
  pickNextFreePort,
} from './src/shared/partitions';
import {
  createWorkspaceDirectory,
  listWorkspaceDirectory,
  readWorkspaceFile,
  resolveSafeWorkspacePath,
  WORKSPACE_ROOT,
  writeWorkspaceFile,
} from './server/fileService';
import { batchSaveServers, discoverWorkspaceConfigs } from './server/importDiscovery';
import { enrichProcessesWithAiTelemetry } from './server/aiProcessMetrics';
import {
  checkLlamaCppStatus,
  detectOomWarning,
  getLocalAiLogs,
} from './server/localAiLogsService';
import {
  analyzeLogsWithOllama,
  checkOllamaStatus,
  unloadOllamaModels,
} from './server/ollamaService';
import { orderServersByDependencies, ProcessManager } from './server/processManager';
import {
  fetchAgentHealth,
  fetchAgentSnapshot,
  probeRemoteTcp,
  validateAgentUrl,
  validateRemoteHost,
  validateSshParams,
  verifySshCredentials,
} from './server/remoteService';
import { detectInstalledRuntimes } from './server/runtimeDetector';
import { getStoragePaths, LocalStore } from './server/store';
import {
  collectHostMetrics,
  killOsProcess,
  listActivePorts,
  listOsProcesses,
} from './server/systemMetrics';
import { TerminalService } from './server/terminalService';
import {
  executeMcpToolDirect,
  getMcpCapabilitiesMeta,
  handleMcpJsonRpc,
  verifyMcpBearerToken,
  type McpDeps,
} from './server/mcpServer';
import {
  addGitRemote,
  branchGitAction,
  cloneGitRepo,
  commitGitChanges,
  createGitTag,
  createGitWorktree,
  deleteGitTag,
  discardGitFileChanges,
  discoverGitRepos,
  explainDiffWithAi,
  fetchGitRepo,
  findNextFreePort,
  generateAiCommitMessage,
  getGitBlame,
  getGitCommitHistory,
  getGitDiff,
  getRepoHeadQuick,
  getRepoStatus,
  initGitRepo,
  isGitAvailable,
  listGitBranches,
  listGitRemotes,
  listGitStashes,
  listGitTags,
  listGitWorktrees,
  pullGitRepo,
  pushGitRepo,
  readGitignore,
  removeGitRemote,
  removeGitWorktree,
  resolveGitConflict,
  rollbackGitVersion,
  stageGitFiles,
  stashGitAction,
  unstageGitFiles,
  writeGitignore,
} from './server/gitService';
import {
  applyDoctorFix,
  diagnoseIncidentWithAi,
  runServerDoctor,
} from './server/doctorService';
import {
  buildWebhookEvent,
  executeApiRequest,
  parseCurlCommand,
  parseOpenApiSpec,
} from './server/apiClientService';
import {
  getContainerLogs,
  getDockerOverview,
  runComposeAction,
  runContainerAction,
} from './server/dockerService';
import { dispatchAlertNotification, sendTelegramMessage } from './server/alertNotifier';

const execFileAsync = promisify(execFile);

function resolveServerPort(): number {
  const portFlagIdx = process.argv.indexOf('--port');
  if (portFlagIdx !== -1 && process.argv[portFlagIdx + 1]) {
    const parsed = Number(process.argv[portFlagIdx + 1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  const envPort = Number(process.env.SERVERHUB_PORT || process.env.PORT);
  return Number.isFinite(envPort) && envPort > 0 ? envPort : 3000;
}

function resolveBindHost(isSidecar: boolean): string {
  // Always keep the embedded Tauri desktop sidecar strictly on loopback.
  if (isSidecar) return '127.0.0.1';
  const hostFlagIdx = process.argv.indexOf('--host');
  if (hostFlagIdx !== -1 && process.argv[hostFlagIdx + 1]?.trim()) {
    return process.argv[hostFlagIdx + 1].trim();
  }
  const envHost = process.env.SERVERHUB_HOST?.trim();
  return envHost || '127.0.0.1';
}

function isLoopbackHost(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return normalized === '127.0.0.1' || normalized === 'localhost' || normalized === '::1';
}

function isAllowedDesktopOrigin(origin: string): boolean {
  if (!origin) return false;
  return (
    origin === 'tauri://localhost' ||
    origin === 'http://tauri.localhost' ||
    origin === 'https://tauri.localhost' ||
    /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)
  );
}

async function bootstrap() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log(`ServerHub CLI

Usage:
  npm run dev                          Start server + web GUI (dev)
  npm run headless                     Run all services without GUI (API, MCP, alerts, Telegram)
  npm run headless:all                 Run headless and start all configured servers
  npm run headless:prod                Run compiled server.mjs in headless mode

Options:
  --headless        Disable GUI / Vite serving; run API, MCP, monitoring & notifications in CLI
  --start-all       Auto-start all configured managed servers on boot
  --no-restore      Do not restore previously running servers on boot
  --quiet           Only print warnings, errors, incidents, and notifications in CLI
  --port <number>   Override listening port (default: 3000)
  --host <addr>     Override bind host (default: 127.0.0.1 in sidecar/headless)
  --sidecar         Run as Tauri desktop sidecar
  --help, -h        Show this help message
`);
    process.exit(0);
  }

  const bootStartedAt = Date.now();
  let startupMs = 0;
  const isSidecar = process.env.SERVERHUB_SIDECAR === '1' || process.argv.includes('--sidecar');
  const isHeadless = process.env.SERVERHUB_HEADLESS === '1' || process.argv.includes('--headless');
  const startAllOnBoot = process.argv.includes('--start-all');
  const noRestore = process.argv.includes('--no-restore');
  const quietMode = process.argv.includes('--quiet');
  if (isHeadless) {
    process.env.SERVERHUB_HEADLESS = '1';
  }
  const PORT = resolveServerPort();
  const app = express();

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (typeof origin === 'string' && isAllowedDesktopOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use('/api/webhooks/ingest', express.text({ type: '*/*', limit: '512kb' }));
  app.use(express.json({ limit: '2mb' }));
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    next(err);
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      mode: isHeadless ? 'headless' : isSidecar ? 'sidecar' : 'server',
      port: PORT,
      startupMs,
    });
  });

  app.get('/api/updates/check', async (_req, res) => {
    try {
      const response = await fetch('https://api.github.com/repos/notrealsuryansh/Server-Hub/releases/latest', {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'ServerHub-updater' },
      });
      if (!response.ok) {
        res.status(response.status).json({ available: false, error: `GitHub Releases responded ${response.status}` });
        return;
      }
      const release = (await response.json()) as {
        tag_name?: string;
        html_url?: string;
        name?: string;
        published_at?: string;
        body?: string;
        assets?: Array<{ name: string; browser_download_url: string; size: number }>;
      };
      const version = (release.tag_name || '').replace(/^v/, '');
      res.json({
        available: Boolean(version && version !== process.env.APP_VERSION),
        version,
        currentVersion: process.env.APP_VERSION || 'unknown',
        releaseUrl: release.html_url || 'https://github.com/notrealsuryansh/Server-Hub/releases/latest',
        title: release.name || release.tag_name || 'Latest ServerHub release',
        publishedAt: release.published_at || null,
        notes: release.body || '',
        assets: (release.assets || []).map(({ name, browser_download_url, size }) => ({ name, url: browser_download_url, size })),
      });
    } catch (error) {
      res.json({ available: false, error: error instanceof Error ? error.message : 'Unable to check GitHub Releases' });
    }
  });

  const store = new LocalStore();
  const processManager = new ProcessManager(store);
  const terminalService = new TerminalService();

  // Optional session recovery or --start-all boot in headless/server mode
  setTimeout(() => {
    if (startAllOnBoot) {
      const configured = processManager.listServers();
      if (isHeadless) {
        console.log(`[BOOT] Starting ${configured.length} configured server(s)...`);
      }
      for (const srv of configured) {
        const res = processManager.startServer(srv.id);
        if (!res.ok) {
          console.error(`[BOOT][ERROR] Failed to start "${srv.name}": ${res.error}`);
        }
      }
    } else if (!noRestore) {
      const restored = processManager.restorePreviousSession();
      if (isHeadless && restored > 0) {
        console.log(`[BOOT] Restored ${restored} previously running server(s).`);
      }
    }
  }, 500);

  let latestMetrics: HostMetricsSnapshot = await collectHostMetrics();
  // Warm up second CPU sample immediately after 200ms so initial UI render has live delta
  setTimeout(async () => {
    try {
      latestMetrics = await collectHostMetrics();
      store.recordMetricPoint(latestMetrics);
    } catch (err) {
      console.warn('Initial metrics warmup failed:', err);
    }
  }, 250);

  let lastThresholdAlertAt = 0;

  const sseClients = new Set<express.Response>();
  function broadcastEvent(event: string, data: unknown) {
    if (sseClients.size === 0) return;
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) {
      if (res.writableEnded || res.destroyed) {
        sseClients.delete(res);
        continue;
      }
      try {
        res.write(payload);
      } catch {
        sseClients.delete(res);
      }
    }
  }

  processManager.onLog((entry) => {
    broadcastEvent('log', entry);
    if (!isHeadless) return;
    const ts = entry.timestamp.slice(11, 19);
    const prefix = `[${ts}][${entry.serverName}][${entry.level}]`;
    if (entry.level === 'ERROR') {
      console.error(`\x1b[31m${prefix}\x1b[0m ${entry.message}`);
    } else if (entry.level === 'WARN') {
      console.warn(`\x1b[33m${prefix}\x1b[0m ${entry.message}`);
    } else if (!quietMode) {
      console.log(`\x1b[90m${prefix}\x1b[0m ${entry.message}`);
    }
  });
  processManager.onStateChange(() => broadcastEvent('servers', processManager.listServers()));
  processManager.onIncident((inc) => {
    broadcastEvent('incident', inc);
    if (isHeadless) {
      console.error(
        `\x1b[31m[INCIDENT][${inc.severity.toUpperCase()}]\x1b[0m ${inc.title}${inc.summary ? ` — ${inc.summary}` : ''}`
      );
    }
  });

  // Background host metrics & threshold monitor (always active in headless mode even with 0 GUI clients)
  const metricsInterval = setInterval(async () => {
    try {
      const settings = store.getSettings();
      if (!isHeadless && !settings.metrics.backgroundMonitoring && sseClients.size === 0) {
        return;
      }

      latestMetrics = await collectHostMetrics();
      store.recordMetricPoint(latestMetrics);

      const managedPidMap = processManager.getManagedPidMap();
      if (managedPidMap.size > 0) {
        const procs = await listOsProcesses(managedPidMap);
        processManager.syncProcessTelemetry(procs);
      }

      if (settings.notifications.thresholdAlerts) {
        const now = Date.now();
        const cooldownMs = (settings.notifications.cooldownSeconds || 60) * 1000;
        if (now - lastThresholdAlertAt >= cooldownMs) {
          if (latestMetrics.cpuPercent >= settings.metrics.cpuWarningThreshold) {
            lastThresholdAlertAt = now;
            const severity = latestMetrics.cpuPercent >= 95 ? 'critical' : 'warning';
            const title =
              severity === 'critical'
                ? 'Critical host CPU telemetry spike'
                : 'High host CPU utilization';
            const message = `CPU usage reached ${latestMetrics.cpuPercent}% (threshold ${settings.metrics.cpuWarningThreshold}%).`;
            store.addAlert({
              id: crypto.randomUUID(),
              severity,
              source: 'Host System',
              title,
              message,
              createdAt: new Date().toISOString(),
              acknowledged: false,
            });
            broadcastEvent('alerts', store.listAlerts());
            void dispatchAlertNotification(settings, {
              kind: 'threshold',
              severity,
              source: 'Host System',
              title,
              message,
              telemetry: latestMetrics,
            });
          } else if (latestMetrics.ramPercent >= settings.metrics.ramWarningThreshold) {
            lastThresholdAlertAt = now;
            const severity = latestMetrics.ramPercent >= 95 ? 'critical' : 'warning';
            const title =
              severity === 'critical'
                ? 'Critical host memory pressure'
                : 'High host memory utilization';
            const message = `Memory usage reached ${latestMetrics.ramPercent}% (threshold ${settings.metrics.ramWarningThreshold}%).`;
            store.addAlert({
              id: crypto.randomUUID(),
              severity,
              source: 'Host System',
              title,
              message,
              createdAt: new Date().toISOString(),
              acknowledged: false,
            });
            broadcastEvent('alerts', store.listAlerts());
            void dispatchAlertNotification(settings, {
              kind: 'threshold',
              severity,
              source: 'Host System',
              title,
              message,
              telemetry: latestMetrics,
            });
          } else if (latestMetrics.diskPercent >= 92) {
            lastThresholdAlertAt = now;
            const severity = latestMetrics.diskPercent >= 96 ? 'critical' : 'warning';
            const title =
              severity === 'critical'
                ? 'Critical host disk capacity'
                : 'High host disk utilization';
            const message = `Root filesystem usage reached ${latestMetrics.diskPercent}%.`;
            store.addAlert({
              id: crypto.randomUUID(),
              severity,
              source: 'Host System',
              title,
              message,
              createdAt: new Date().toISOString(),
              acknowledged: false,
            });
            broadcastEvent('alerts', store.listAlerts());
            void dispatchAlertNotification(settings, {
              kind: 'threshold',
              severity,
              source: 'Host System',
              title,
              message,
              telemetry: latestMetrics,
            });
          }
        }
      }

      // Evaluate CPU/RAM Auto-Heal Rules across running managed servers
      if (Array.isArray(settings.autoHealRules) && settings.autoHealRules.length > 0) {
        const now = Date.now();
        const allServers = processManager.listServers();
        let rulesDirty = false;
        const updatedRules = [...settings.autoHealRules];

        for (let i = 0; i < updatedRules.length; i += 1) {
          const rule = updatedRules[i];
          if (!rule.enabled || rule.trigger === 'crash') continue;
          const lastAt = rule.lastTriggeredAt ? Date.parse(rule.lastTriggeredAt) : 0;
          if (now - lastAt < Math.max(10, rule.cooldownSeconds || 60) * 1000) continue;

          const candidates = allServers.filter(
            (s) => s.status === 'running' && (rule.serverId === 'all' || rule.serverId === s.id)
          );
          const matched = candidates.find((s) => {
            if (rule.trigger === 'high-cpu') return s.cpuPercent >= rule.thresholdPercent;
            if (rule.trigger === 'high-ram') {
              const limit = Math.max(128, s.ramLimitMb || 1024);
              const ramPct = (s.ramMb / limit) * 100;
              return ramPct >= rule.thresholdPercent;
            }
            return false;
          });

          if (matched) {
            rulesDirty = true;
            updatedRules[i] = {
              ...rule,
              lastTriggeredAt: new Date(now).toISOString(),
              triggerCount: (rule.triggerCount || 0) + 1,
            };
            const detail =
              rule.trigger === 'high-cpu'
                ? `CPU ${matched.cpuPercent.toFixed(1)}% >= ${rule.thresholdPercent}%`
                : `RAM ${matched.ramMb.toFixed(0)} MB >= ${rule.thresholdPercent}%`;

            store.addAlert({
              id: crypto.randomUUID(),
              severity: 'warning',
              source: matched.name,
              title: `Auto-Heal: ${rule.name}`,
              message: `${detail} -> executing ${rule.action}`,
              createdAt: new Date().toISOString(),
              acknowledged: false,
            });
            store.addActivity({
              id: crypto.randomUUID(),
              type: 'alert',
              title: `Auto-Heal: ${rule.name}`,
              detail: `${matched.name} (${detail}) -> ${rule.action}`,
              timestamp: new Date().toISOString(),
            });
            broadcastEvent('alerts', store.listAlerts());

            if (rule.notifyTelegram && settings.notifications.telegram?.enabled) {
              void dispatchAlertNotification(settings, {
                kind: 'auto-heal',
                severity: 'warning',
                source: matched.name,
                title: `Auto-Heal Rule Triggered: ${rule.name}`,
                message: `${matched.name} matched ${detail}. Executing ${rule.action}.`,
                telemetry: latestMetrics,
              });
            }

            if (rule.action === 'restart-server') {
              void processManager.restartServer(matched.id);
            } else if (rule.action === 'stop-server') {
              void processManager.stopServer(matched.id);
            }
          }
        }

        if (rulesDirty) {
          const saved = store.saveSettings({ ...settings, autoHealRules: updatedRules });
          broadcastEvent('settings', saved);
        }
      }

      broadcastEvent('metrics', latestMetrics);
    } catch {
      // keep background loop alive
    }
  }, 2000);

  // SSE stream
  app.get('/api/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    sseClients.add(res);
    res.write(`event: metrics\ndata: ${JSON.stringify(latestMetrics)}\n\n`);
    res.write(`event: servers\ndata: ${JSON.stringify(processManager.listServers())}\n\n`);

    req.on('close', () => {
      sseClients.delete(res);
    });
  });

  // Host Metrics
  app.get('/api/metrics', (_req, res) => {
    res.json({ current: latestMetrics });
  });

  app.get('/api/metrics/history', (req, res) => {
    const minutes = Math.min(1440, Math.max(1, Number(req.query.minutes) || 60));
    res.json({ points: store.getMetricsHistory(minutes) });
  });

  // Servers CRUD + Lifecycle
  app.get('/api/servers', (_req, res) => {
    res.json({ servers: processManager.listServers() });
  });

  app.post('/api/servers', (req, res) => {
    const body = req.body as Partial<ManagedServer> & {
      autoPort?: boolean;
      autoPartition?: boolean;
      partitionServices?: {
        redis?: boolean;
        database?: boolean;
        databaseEngine?: DatabasePartitionEngine;
        qdrant?: boolean;
      };
    };
    const name = String(body.name || '').trim();
    const command = String(body.command || '').trim();
    if (!name || !command) {
      res.status(400).json({ error: 'Server name and launch command are required.' });
      return;
    }

    const cwd = String(body.cwd || '.').trim() || '.';
    try {
      const resolved = resolveSafeWorkspacePath(cwd);
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
        res.status(400).json({ error: `Working directory does not exist inside workspace: ${cwd}` });
        return;
      }
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid working directory.' });
      return;
    }

    const existingAll = store.listServerConfigs();
    const existing = body.id ? existingAll.find((s) => s.id === body.id) : undefined;
    const usedPorts = new Set<number>([3000]);
    for (const s of existingAll) {
      if (s.port && s.id !== existing?.id) usedPorts.add(s.port);
    }

    let port = body.port !== null && body.port !== undefined && String(body.port) !== '' ? Number(body.port) : null;
    if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535)) {
      res.status(400).json({ error: 'Port must be between 1 and 65535.' });
      return;
    }
    if (body.autoPort && (port === null || usedPorts.has(port))) {
      port = pickNextFreePort(usedPorts, port || 4100);
    }

    const now = new Date().toISOString();
    const id = body.id && typeof body.id === 'string' ? body.id : crypto.randomUUID();
    const settings = store.getSettings();

    let partitions = body.partitions !== undefined
      ? normalizePartitionsConfig(body.partitions)
      : normalizePartitionsConfig(existing?.partitions || {});

    if (body.autoPartition) {
      const svcs = body.partitionServices || {};
      partitions = allocateServerPartitions(
        name,
        existingAll.map((s) => ({ id: s.id, name: s.name, port: s.port, partitions: s.partitions })),
        {
          serverId: id,
          redis: svcs.redis ?? partitions.redis?.enabled ?? true,
          database: svcs.database ?? partitions.database?.enabled ?? true,
          databaseEngine: svcs.databaseEngine || partitions.database?.engine || 'sqlite',
          qdrant: svcs.qdrant ?? partitions.qdrant?.enabled ?? false,
          existing: partitions,
        }
      );
    }

    const nextGroupId = body.groupId || null;
    store.upsertServerConfig({
      id,
      name,
      runtime: body.runtime || 'custom',
      command,
      cwd,
      port,
      groupId: nextGroupId,
      autoRestart: body.autoRestart ?? settings.processManagement.defaultAutoRestart,
      ramLimitMb: Number(body.ramLimitMb) || 1024,
      partitions,
      createdAt: existing?.createdAt || body.createdAt || now,
      updatedAt: now,
    });
    store.syncGroupForServer(id, nextGroupId);

    // Ensure isolated partition directories exist immediately on save
    for (const relDir of getRequiredPartitionDirs({ id, name, partitions })) {
      try {
        const absDir = resolveSafeWorkspacePath(relDir);
        if (!fs.existsSync(absDir)) fs.mkdirSync(absDir, { recursive: true });
      } catch {
        // ignore invalid dir
      }
    }

    store.addActivity({
      id: crypto.randomUUID(),
      type: 'config',
      title: `Configured ${name}`,
      detail: `${command} (${cwd})`,
      timestamp: now,
    });

    const servers = processManager.listServers();
    const groups = store.listGroups();
    broadcastEvent('servers', servers);
    broadcastEvent('groups', groups);
    res.status(201).json({ server: servers.find((s) => s.id === id), servers, groups });
  });

  app.get('/api/servers/discover', (req, res) => {
    try {
      const reqPath = typeof req.query.path === 'string' ? req.query.path : '.';
      res.json(discoverWorkspaceConfigs(reqPath));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to scan workspace.' });
    }
  });

  app.post('/api/servers/batch', (req, res) => {
    try {
      const body = req.body as {
        servers?: Array<Partial<ManagedServer>>;
        groupId?: string | null;
        groupName?: string;
        groupDescription?: string;
        autoAssignPorts?: boolean;
        isolatePartitions?: boolean;
        partitionServices?: {
          redis?: boolean;
          database?: boolean;
          databaseEngine?: DatabasePartitionEngine;
          qdrant?: boolean;
        };
      };
      const result = batchSaveServers(
        {
          servers: body.servers || [],
          groupId: body.groupId,
          groupName: body.groupName,
          groupDescription: body.groupDescription,
          autoAssignPorts: body.autoAssignPorts,
          isolatePartitions: body.isolatePartitions,
          partitionServices: body.partitionServices,
        },
        { store, processManager, broadcastEvent }
      );
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Batch configuration failed.' });
    }
  });

  app.patch('/api/servers/:id', (req, res) => {
    const id = req.params.id;
    const existing = store.listServerConfigs().find((s) => s.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Server not found.' });
      return;
    }
    const body = req.body as Partial<ManagedServer>;

    const nextCwd = body.cwd !== undefined ? String(body.cwd).trim() || '.' : existing.cwd;
    try {
      const resolved = resolveSafeWorkspacePath(nextCwd);
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
        res.status(400).json({ error: `Working directory does not exist inside workspace: ${nextCwd}` });
        return;
      }
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid working directory.' });
      return;
    }

    let nextPort = existing.port;
    if (body.port !== undefined) {
      if (body.port === null || String(body.port) === '') {
        nextPort = null;
      } else {
        const parsed = Number(body.port);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
          res.status(400).json({ error: 'Port must be an integer between 1 and 65535.' });
          return;
        }
        nextPort = parsed;
      }
    }

    const nextGroupId = body.groupId !== undefined ? (body.groupId || null) : existing.groupId;
    const nextPartitions = body.partitions !== undefined
      ? normalizePartitionsConfig(body.partitions)
      : existing.partitions;

    const updated = {
      ...existing,
      name: body.name !== undefined ? String(body.name).trim() || existing.name : existing.name,
      runtime: body.runtime ?? existing.runtime,
      command: body.command !== undefined ? String(body.command).trim() || existing.command : existing.command,
      cwd: nextCwd,
      port: nextPort,
      groupId: nextGroupId,
      autoRestart: body.autoRestart !== undefined ? Boolean(body.autoRestart) : existing.autoRestart,
      ramLimitMb: body.ramLimitMb !== undefined ? Math.max(64, Number(body.ramLimitMb) || existing.ramLimitMb) : existing.ramLimitMb,
      partitions: nextPartitions,
      updatedAt: new Date().toISOString(),
    };
    store.upsertServerConfig(updated);
    if (body.groupId !== undefined) {
      store.syncGroupForServer(id, nextGroupId);
    }
    const servers = processManager.listServers();
    const groups = store.listGroups();
    broadcastEvent('servers', servers);
    broadcastEvent('groups', groups);
    res.json({ server: servers.find((s) => s.id === id), servers, groups });
  });

  // Per-server Isolated Service Partitions (Redis, Database, Qdrant, custom)
  app.get('/api/partitions', (_req, res) => {
    const servers = processManager.listServers();
    const usedPorts = new Set<number>([3000]);
    for (const s of servers) {
      if (s.port) usedPorts.add(s.port);
    }
    res.json({
      partitions: servers.map((s) => ({
        serverId: s.id,
        serverName: s.name,
        runtime: s.runtime,
        status: s.status,
        port: s.port,
        groupId: s.groupId,
        partitions: s.partitions || {},
        envPreview: buildPartitionEnvVars(s, { maskSecrets: true }),
        requiredDirs: getRequiredPartitionDirs(s),
      })),
      collisions: detectPartitionCollisions(servers),
      nextFreePort: pickNextFreePort(usedPorts, 4100),
    });
  });

  app.post('/api/servers/:id/partitions/auto', (req, res) => {
    const id = req.params.id;
    const all = store.listServerConfigs();
    const target = all.find((s) => s.id === id);
    if (!target) {
      res.status(404).json({ error: 'Server not found.' });
      return;
    }
    const body = (req.body || {}) as {
      redis?: boolean;
      database?: boolean;
      databaseEngine?: DatabasePartitionEngine;
      qdrant?: boolean;
      dedicatedPorts?: boolean;
    };
    const nextPartitions = allocateServerPartitions(
      target.name,
      all.map((s) => ({ id: s.id, name: s.name, port: s.port, partitions: s.partitions })),
      {
        serverId: id,
        redis: body.redis ?? target.partitions?.redis?.enabled ?? true,
        database: body.database ?? target.partitions?.database?.enabled ?? true,
        databaseEngine: body.databaseEngine || target.partitions?.database?.engine || 'sqlite',
        qdrant: body.qdrant ?? target.partitions?.qdrant?.enabled ?? true,
        dedicatedPorts: Boolean(body.dedicatedPorts),
        existing: target.partitions,
      }
    );
    store.upsertServerConfig({ ...target, partitions: nextPartitions, updatedAt: new Date().toISOString() });
    for (const relDir of getRequiredPartitionDirs({ id, name: target.name, partitions: nextPartitions })) {
      try {
        const absDir = resolveSafeWorkspacePath(relDir);
        if (!fs.existsSync(absDir)) fs.mkdirSync(absDir, { recursive: true });
      } catch {
        // ignore invalid dir
      }
    }
    const servers = processManager.listServers();
    broadcastEvent('servers', servers);
    const updated = servers.find((s) => s.id === id);
    res.json({
      server: updated,
      servers,
      envPreview: updated ? buildPartitionEnvVars(updated, { maskSecrets: true }) : {},
      collisions: detectPartitionCollisions(servers),
    });
  });

  app.post('/api/servers/:id/partitions/provision', (req, res) => {
    const id = req.params.id;
    const target = store.listServerConfigs().find((s) => s.id === id);
    if (!target) {
      res.status(404).json({ error: 'Server not found.' });
      return;
    }
    const createCompanions = Boolean(req.body?.createCompanions);
    const createdDirs: string[] = [];
    for (const relDir of getRequiredPartitionDirs(target)) {
      try {
        const absDir = resolveSafeWorkspacePath(relDir);
        if (!fs.existsSync(absDir)) fs.mkdirSync(absDir, { recursive: true });
        createdDirs.push(relDir);
      } catch {
        // skip unsafe dir
      }
    }
    let createdCompanions: ManagedServer[] = [];
    if (createCompanions) {
      const all = store.listServerConfigs();
      const drafts = buildCompanionServiceDrafts(target, all);
      if (drafts.length > 0) {
        const batch = batchSaveServers(
          {
            servers: drafts,
            groupId: target.groupId,
          },
          { store, processManager, broadcastEvent }
        );
        createdCompanions = batch.servers.filter((s) => batch.createdIds.includes(s.id));
      }
    }
    const servers = processManager.listServers();
    res.json({ ok: true, createdDirs, createdCompanions, servers, groups: store.listGroups() });
  });

  app.post('/api/partitions/auto-isolate', (req, res) => {
    const body = (req.body || {}) as {
      groupId?: string | null;
      redis?: boolean;
      database?: boolean;
      databaseEngine?: DatabasePartitionEngine;
      qdrant?: boolean;
    };
    const all = store.listServerConfigs();
    const targetIds = new Set(
      body.groupId
        ? all.filter((s) => s.groupId === body.groupId).map((s) => s.id)
        : all.map((s) => s.id)
    );
    const virtual = all
      .filter((s) => !targetIds.has(s.id))
      .map((s) => ({ id: s.id, name: s.name, port: s.port, partitions: s.partitions }));
    const now = new Date().toISOString();
    let updatedCount = 0;

    for (const s of all) {
      if (!targetIds.has(s.id)) continue;
      // Avoid attaching app-level partitions to pure infra companion daemons
      if (s.runtime === 'redis' || s.runtime === 'qdrant' || s.runtime === 'postgres' || s.runtime === 'mysql' || s.runtime === 'mongodb') {
        virtual.push({ id: s.id, name: s.name, port: s.port, partitions: s.partitions });
        continue;
      }
      const nextPartitions = allocateServerPartitions(s.name, virtual, {
        serverId: s.id,
        redis: body.redis ?? s.partitions?.redis?.enabled ?? true,
        database: body.database ?? s.partitions?.database?.enabled ?? true,
        databaseEngine: body.databaseEngine || s.partitions?.database?.engine || 'sqlite',
        qdrant: body.qdrant ?? s.partitions?.qdrant?.enabled ?? true,
        existing: s.partitions,
      });
      store.upsertServerConfig({ ...s, partitions: nextPartitions, updatedAt: now });
      for (const relDir of getRequiredPartitionDirs({ id: s.id, name: s.name, partitions: nextPartitions })) {
        try {
          const absDir = resolveSafeWorkspacePath(relDir);
          if (!fs.existsSync(absDir)) fs.mkdirSync(absDir, { recursive: true });
        } catch {
          // ignore
        }
      }
      virtual.push({ id: s.id, name: s.name, port: s.port, partitions: nextPartitions });
      updatedCount += 1;
    }

    const servers = processManager.listServers();
    broadcastEvent('servers', servers);
    res.json({
      ok: true,
      updatedCount,
      servers,
      collisions: detectPartitionCollisions(servers),
    });
  });

  app.delete('/api/servers/:id', async (req, res) => {
    try {
      await processManager.deleteServer(req.params.id);
      const servers = processManager.listServers();
      broadcastEvent('servers', servers);
      res.json({ ok: true, servers });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete server.' });
    }
  });

  app.post('/api/servers/:id/start', (req, res) => {
    const result = processManager.startServer(req.params.id);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, servers: processManager.listServers() });
  });

  app.post('/api/servers/:id/stop', async (req, res) => {
    try {
      const result = await processManager.stopServer(req.params.id);
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({ ok: true, servers: processManager.listServers() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to stop server.' });
    }
  });

  app.post('/api/servers/:id/restart', async (req, res) => {
    try {
      const result = await processManager.restartServer(req.params.id);
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({ ok: true, servers: processManager.listServers() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to restart server.' });
    }
  });

  app.post('/api/servers/:id/force-stop', (req, res) => {
    const result = processManager.forceStopServer(req.params.id);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, servers: processManager.listServers() });
  });

  app.post('/api/servers/:id/health', async (req, res) => {
    try {
      const result = await processManager.checkServerHealth(req.params.id);
      if (!result.ok) {
        res.status(404).json({ error: result.detail });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Health check failed.' });
    }
  });

  app.get('/api/runtimes', async (req, res) => {
    try {
      const force = req.query.refresh === '1';
      const runtimes = await detectInstalledRuntimes(force);
      res.json({ runtimes });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Runtime detection failed.' });
    }
  });

  app.get('/api/ai/ollama/status', async (_req, res) => {
    const settings = store.getSettings();
    const status = await checkOllamaStatus(settings.integrations.ollamaUrl);
    res.json(status);
  });

  app.post('/api/ai/ollama/unload', async (req, res) => {
    const settings = store.getSettings();
    const body = (req.body || {}) as { model?: unknown; all?: unknown };
    const all = Boolean(body.all);
    const model = typeof body.model === 'string' ? body.model : undefined;
    const result = await unloadOllamaModels({
      ollamaUrl: settings.integrations.ollamaUrl,
      model,
      all,
    });
    if (!result.ok && result.unloaded.length === 0) {
      res.status(result.error?.includes('valid model') ? 400 : 502).json(result);
      return;
    }
    res.json(result);
  });

  app.get('/api/ai/llama/status', async (_req, res) => {
    const settings = store.getSettings();
    const status = await checkLlamaCppStatus(
      settings.integrations.llamaCppUrl || process.env.LLAMA_CPP_URL || 'http://127.0.0.1:8080'
    );
    res.json(status);
  });

  app.post('/api/ai/ollama/analyze', async (req, res) => {
    const settings = store.getSettings();
    const { serverId = 'all', mode = 'errors', model } = req.body as {
      serverId?: string;
      mode?: 'errors' | 'stacktrace' | 'summary';
      model?: string;
    };
    let logs = processManager.getLogs({ serverId, limit: 200 });
    if (serverId === 'external-ollama' || serverId === 'external-llama-cpp' || serverId === 'local-ai') {
      const localAi = await getLocalAiLogs({
        provider:
          serverId === 'external-ollama'
            ? 'ollama'
            : serverId === 'external-llama-cpp'
            ? 'llama-cpp'
            : 'all',
        limit: 200,
        ollamaUrl: settings.integrations.ollamaUrl,
        llamaUrl: settings.integrations.llamaCppUrl,
        ollamaLogPath: settings.integrations.ollamaLogPath,
        llamaCppLogPath: settings.integrations.llamaCppLogPath,
        workspaceRoot: WORKSPACE_ROOT,
        managedLogs: processManager.getLogs({ serverId: 'all', limit: 400 }),
        managedServers: processManager.listServers().map((s) => ({
          id: s.id,
          name: s.name,
          runtime: s.runtime,
          command: s.command,
        })),
      });
      logs = localAi.logs;
    }
    const result = await analyzeLogsWithOllama({
      ollamaUrl: settings.integrations.ollamaUrl,
      model: model || settings.integrations.ollamaModel,
      mode,
      logs,
    });
    res.json(result);
  });

  app.get('/api/git/status', async (req, res) => {
    try {
      const repoPath = typeof req.query.repoPath === 'string' && req.query.repoPath.trim() ? req.query.repoPath.trim() : '.';
      const available = await isGitAvailable();
      if (!available) {
        res.json({ available: false, branch: null, changes: [], status: null });
        return;
      }
      const status = await getRepoStatus(repoPath);
      res.json({
        available: true,
        branch: status.branch,
        changes: status.changes.map((c) => `${c.indexStatus}${c.worktreeStatus} ${c.path}`),
        status,
      });
    } catch {
      res.json({ available: false, branch: null, changes: [], status: null });
    }
  });

  app.get('/api/git/repos', async (_req, res) => {
    try {
      const available = await isGitAvailable();
      const repos = available ? await discoverGitRepos(processManager.listServers()) : [];
      res.json({ available, repos, links: store.listServerRepoLinks() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to discover repositories.' });
    }
  });

  app.post('/api/git/clone', async (req, res) => {
    try {
      const { url = '', targetDir = '' } = req.body as { url?: string; targetDir?: string };
      const out = await cloneGitRepo(url, targetDir);
      res.status(201).json({ ok: true, ...out });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Clone failed.' });
    }
  });

  app.post('/api/git/init', async (req, res) => {
    try {
      const { targetDir = '.', defaultBranch } = req.body as { targetDir?: string; defaultBranch?: string };
      const branch = defaultBranch || store.getSettings().git.defaultBranchName || 'main';
      const out = await initGitRepo(targetDir, branch);
      res.status(201).json({ ok: true, ...out });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Git init failed.' });
    }
  });

  app.post('/api/git/stage', async (req, res) => {
    try {
      const { repoPath = '.', files = [], all = false } = req.body as { repoPath?: string; files?: string[]; all?: boolean };
      await stageGitFiles(repoPath, files, Boolean(all));
      res.json({ ok: true, status: await getRepoStatus(repoPath) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Stage failed.' });
    }
  });

  app.post('/api/git/unstage', async (req, res) => {
    try {
      const { repoPath = '.', files = [], all = false } = req.body as { repoPath?: string; files?: string[]; all?: boolean };
      await unstageGitFiles(repoPath, files, Boolean(all));
      res.json({ ok: true, status: await getRepoStatus(repoPath) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unstage failed.' });
    }
  });

  app.post('/api/git/discard', async (req, res) => {
    try {
      const { repoPath = '.', filePath = '', untracked = false } = req.body as {
        repoPath?: string;
        filePath?: string;
        untracked?: boolean;
      };
      await discardGitFileChanges(repoPath, filePath, Boolean(untracked));
      res.json({ ok: true, status: await getRepoStatus(repoPath) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Discard failed.' });
    }
  });

  app.get('/api/git/diff', async (req, res) => {
    try {
      const repoPath = typeof req.query.repoPath === 'string' ? req.query.repoPath : '.';
      const filePath = typeof req.query.filePath === 'string' && req.query.filePath ? req.query.filePath : undefined;
      const staged = req.query.staged === '1';
      const commitHash = typeof req.query.commitHash === 'string' && req.query.commitHash ? req.query.commitHash : undefined;
      const diff = await getGitDiff(repoPath, { filePath, staged, commitHash });
      res.json({ diff });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to compute diff.' });
    }
  });

  app.post('/api/git/commit', async (req, res) => {
    try {
      const { repoPath = '.', message = '', amend = false } = req.body as {
        repoPath?: string;
        message?: string;
        amend?: boolean;
      };
      const gitCfg = store.getSettings().git;
      const out = await commitGitChanges(repoPath, {
        message,
        amend: Boolean(amend),
        authorName: gitCfg.defaultAuthorName,
        authorEmail: gitCfg.defaultAuthorEmail,
        preCommitCommand: gitCfg.preCommitCommand,
      });
      res.json({ ok: true, ...out, status: await getRepoStatus(repoPath) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Commit failed.' });
    }
  });

  app.post('/api/git/ai-commit-message', async (req, res) => {
    try {
      const { repoPath = '.' } = req.body as { repoPath?: string };
      const { ollamaUrl, ollamaModel } = store.getSettings().integrations;
      const result = await generateAiCommitMessage(repoPath, ollamaUrl, ollamaModel);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to generate commit message.' });
    }
  });

  app.post('/api/git/ai-explain-diff', async (req, res) => {
    try {
      const { repoPath = '.', filePath } = req.body as { repoPath?: string; filePath?: string };
      const { ollamaUrl, ollamaModel } = store.getSettings().integrations;
      const result = await explainDiffWithAi(repoPath, filePath, ollamaUrl, ollamaModel);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to explain diff.' });
    }
  });

  app.get('/api/git/branches', async (req, res) => {
    try {
      const repoPath = typeof req.query.repoPath === 'string' ? req.query.repoPath : '.';
      res.json({ branches: await listGitBranches(repoPath) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to list branches.' });
    }
  });

  app.post('/api/git/branches/action', async (req, res) => {
    try {
      const { repoPath = '.', action, name, newName, fromRef, force } = req.body as {
        repoPath?: string;
        action: 'create' | 'switch' | 'rename' | 'delete' | 'merge' | 'rebase';
        name?: string;
        newName?: string;
        fromRef?: string;
        force?: boolean;
      };
      const out = await branchGitAction(repoPath, action, { name, newName, fromRef, force });
      res.json({ ok: true, ...out, branches: await listGitBranches(repoPath), status: await getRepoStatus(repoPath) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Branch operation failed.' });
    }
  });

  app.post('/api/git/fetch', async (req, res) => {
    try {
      const { repoPath = '.' } = req.body as { repoPath?: string };
      const out = await fetchGitRepo(repoPath);
      res.json({ ok: true, ...out, status: await getRepoStatus(repoPath) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Fetch failed.' });
    }
  });

  app.post('/api/git/pull', async (req, res) => {
    try {
      const { repoPath = '.' } = req.body as { repoPath?: string };
      const out = await pullGitRepo(repoPath);
      let restartedServerIds: string[] = [];
      if (out.updated) {
        restartedServerIds = await processManager.restartServersByRepoPath(repoPath);
      }
      res.json({ ok: true, ...out, restartedServerIds, status: await getRepoStatus(repoPath) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Pull failed.' });
    }
  });

  app.post('/api/git/push', async (req, res) => {
    try {
      const { repoPath = '.', remote, branch } = req.body as { repoPath?: string; remote?: string; branch?: string };
      const out = await pushGitRepo(repoPath, remote, branch);
      res.json({ ok: true, ...out, status: await getRepoStatus(repoPath) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Push failed.' });
    }
  });

  app.get('/api/git/stashes', async (req, res) => {
    try {
      const repoPath = typeof req.query.repoPath === 'string' ? req.query.repoPath : '.';
      res.json({ stashes: await listGitStashes(repoPath) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to list stashes.' });
    }
  });

  app.post('/api/git/stashes/action', async (req, res) => {
    try {
      const { repoPath = '.', action, message, index, includeUntracked } = req.body as {
        repoPath?: string;
        action: 'push' | 'apply' | 'pop' | 'drop';
        message?: string;
        index?: number;
        includeUntracked?: boolean;
      };
      const out = await stashGitAction(repoPath, action, { message, index, includeUntracked });
      res.json({ ok: true, ...out, stashes: await listGitStashes(repoPath), status: await getRepoStatus(repoPath) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Stash action failed.' });
    }
  });

  app.post('/api/git/resolve-conflict', async (req, res) => {
    try {
      const { repoPath = '.', filePath = '', strategy = 'ours' } = req.body as {
        repoPath?: string;
        filePath?: string;
        strategy?: 'ours' | 'theirs';
      };
      await resolveGitConflict(repoPath, filePath, strategy);
      res.json({ ok: true, status: await getRepoStatus(repoPath) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Conflict resolution failed.' });
    }
  });

  app.get('/api/git/remotes', async (req, res) => {
    try {
      const repoPath = typeof req.query.repoPath === 'string' ? req.query.repoPath : '.';
      res.json({ remotes: await listGitRemotes(repoPath) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to list remotes.' });
    }
  });

  app.post('/api/git/remotes', async (req, res) => {
    try {
      const { repoPath = '.', name = '', url = '' } = req.body as { repoPath?: string; name?: string; url?: string };
      await addGitRemote(repoPath, name, url);
      res.status(201).json({ ok: true, remotes: await listGitRemotes(repoPath) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to add remote.' });
    }
  });

  app.delete('/api/git/remotes/:name', async (req, res) => {
    try {
      const repoPath = typeof req.query.repoPath === 'string' ? req.query.repoPath : '.';
      await removeGitRemote(repoPath, req.params.name);
      res.json({ ok: true, remotes: await listGitRemotes(repoPath) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to remove remote.' });
    }
  });

  app.get('/api/git/tags', async (req, res) => {
    try {
      const repoPath = typeof req.query.repoPath === 'string' ? req.query.repoPath : '.';
      res.json({ tags: await listGitTags(repoPath) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to list tags.' });
    }
  });

  app.post('/api/git/tags', async (req, res) => {
    try {
      const { repoPath = '.', name = '', message } = req.body as { repoPath?: string; name?: string; message?: string };
      await createGitTag(repoPath, name, message);
      res.status(201).json({ ok: true, tags: await listGitTags(repoPath) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create tag.' });
    }
  });

  app.delete('/api/git/tags/:name', async (req, res) => {
    try {
      const repoPath = typeof req.query.repoPath === 'string' ? req.query.repoPath : '.';
      await deleteGitTag(repoPath, req.params.name);
      res.json({ ok: true, tags: await listGitTags(repoPath) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to delete tag.' });
    }
  });

  app.get('/api/git/gitignore', (req, res) => {
    try {
      const repoPath = typeof req.query.repoPath === 'string' ? req.query.repoPath : '.';
      res.json({ content: readGitignore(repoPath) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to read .gitignore.' });
    }
  });

  app.post('/api/git/gitignore', (req, res) => {
    try {
      const { repoPath = '.', content = '' } = req.body as { repoPath?: string; content?: string };
      writeGitignore(repoPath, content);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to write .gitignore.' });
    }
  });

  app.get('/api/git/blame', async (req, res) => {
    try {
      const repoPath = typeof req.query.repoPath === 'string' ? req.query.repoPath : '.';
      const filePath = typeof req.query.filePath === 'string' ? req.query.filePath : '';
      res.json({ lines: await getGitBlame(repoPath, filePath) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to inspect blame.' });
    }
  });

  app.get('/api/git/history', async (req, res) => {
    try {
      const repoPath = typeof req.query.repoPath === 'string' ? req.query.repoPath : '.';
      const limit = Number(req.query.limit) || 40;
      res.json({ commits: await getGitCommitHistory(repoPath, limit) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to load commit history.' });
    }
  });

  app.post('/api/git/rollback', async (req, res) => {
    try {
      const { repoPath = '.', commitHash = '', mode = 'checkout' } = req.body as {
        repoPath?: string;
        commitHash?: string;
        mode?: 'checkout' | 'revert';
      };
      const out = await rollbackGitVersion(repoPath, commitHash, mode);
      res.json({ ok: true, ...out, status: await getRepoStatus(repoPath) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Rollback failed.' });
    }
  });

  app.get('/api/git/worktrees', async (req, res) => {
    try {
      const repoPath = typeof req.query.repoPath === 'string' ? req.query.repoPath : '.';
      res.json({ worktrees: await listGitWorktrees(repoPath, processManager.listServers()) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to list worktrees.' });
    }
  });

  app.post('/api/git/worktrees', async (req, res) => {
    try {
      const {
        repoPath = '.',
        branch = '',
        targetDir = '',
        createNewBranch = false,
        createServer = false,
        serverName,
        serverCommand,
        serverRuntime,
        preferredPort,
      } = req.body as {
        repoPath?: string;
        branch?: string;
        targetDir?: string;
        createNewBranch?: boolean;
        createServer?: boolean;
        serverName?: string;
        serverCommand?: string;
        serverRuntime?: ManagedServer['runtime'];
        preferredPort?: number;
      };
      const created = await createGitWorktree(repoPath, branch, targetDir, Boolean(createNewBranch));
      let createdServer: ManagedServer | null = null;
      if (createServer) {
        const existingServers = processManager.listServers();
        const usedPorts = new Set<number>(
          existingServers.filter((s) => s.port).map((s) => s.port as number)
        );
        const port = findNextFreePort(usedPorts, preferredPort || 3200);
        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        store.upsertServerConfig({
          id,
          name: serverName?.trim() || `${branch} Server`,
          runtime: serverRuntime || 'node',
          command: serverCommand?.trim() || 'npm run dev',
          cwd: created.relativePath,
          port,
          groupId: null,
          autoRestart: false,
          ramLimitMb: 1024,
          createdAt: now,
          updatedAt: now,
        });
        const list = processManager.listServers();
        createdServer = list.find((s) => s.id === id) || null;
        broadcastEvent('servers', list);
      }
      res.status(201).json({
        ok: true,
        ...created,
        createdServer,
        worktrees: await listGitWorktrees(repoPath, processManager.listServers()),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Worktree creation failed.' });
    }
  });

  app.delete('/api/git/worktrees', async (req, res) => {
    try {
      const repoPath = typeof req.query.repoPath === 'string' ? req.query.repoPath : '.';
      const worktreePath = typeof req.query.worktreePath === 'string' ? req.query.worktreePath : '';
      const force = req.query.force === '1';
      await removeGitWorktree(repoPath, worktreePath, force);
      res.json({ ok: true, worktrees: await listGitWorktrees(repoPath, processManager.listServers()) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Worktree removal failed.' });
    }
  });

  app.get('/api/git/server-link/:serverId', async (req, res) => {
    try {
      const server = processManager.listServers().find((s) => s.id === req.params.serverId);
      if (!server) {
        res.status(404).json({ error: 'Server not found.' });
        return;
      }
      const link = store.listServerRepoLinks().find((l) => l.serverId === server.id) || null;
      const head = await getRepoHeadQuick(link?.repoPath || server.cwd);
      const repoPath = head.repoPath || link?.repoPath || null;
      const status = repoPath ? await getRepoStatus(repoPath).catch(() => null) : null;
      const commits = repoPath ? await getGitCommitHistory(repoPath, 15).catch(() => []) : [];
      const incidents = store.listIncidents(50).filter((i) => i.serverId === server.id);
      res.json({ link, head, status, commits, incidents });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to inspect server repository.' });
    }
  });

  app.put('/api/git/server-link/:serverId', (req, res) => {
    const body = req.body as Partial<ServerRepoLink>;
    const link: ServerRepoLink = {
      serverId: req.params.serverId,
      repoPath: String(body.repoPath || '.'),
      restartOnPull: Boolean(body.restartOnPull),
      lastPulledCommit: body.lastPulledCommit ?? null,
      updatedAt: new Date().toISOString(),
    };
    store.upsertServerRepoLink(link);
    res.json({ ok: true, link });
  });

  // Server Doctor & Incident Timeline
  app.get('/api/doctor/scan', async (_req, res) => {
    try {
      const report = await runServerDoctor({ store, processManager, broadcastEvent });
      res.json({ report });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Doctor scan failed.' });
    }
  });

  app.post('/api/doctor/fix', async (req, res) => {
    try {
      const fix = req.body as DoctorFixAction;
      const result = await applyDoctorFix(fix, { store, processManager, broadcastEvent });
      const report = await runServerDoctor({ store, processManager, broadcastEvent });
      res.json({ ...result, report });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Auto-fix failed.' });
    }
  });

  app.get('/api/incidents', (req, res) => {
    const limit = Number(req.query.limit) || 100;
    res.json({ incidents: store.listIncidents(limit) });
  });

  app.post('/api/incidents/:id/resolve', (req, res) => {
    store.resolveIncident(req.params.id);
    res.json({ ok: true, incidents: store.listIncidents(100) });
  });

  app.post('/api/incidents/:id/diagnose', async (req, res) => {
    try {
      const result = await diagnoseIncidentWithAi(req.params.id, { store, processManager });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Diagnosis failed.' });
    }
  });

  app.delete('/api/incidents', (_req, res) => {
    store.clearIncidents();
    res.json({ ok: true, incidents: [] });
  });

  // Built-in API Client & Webhook Inspector
  app.post('/api/api-client/send', async (req, res) => {
    try {
      const draft = req.body as ApiRequestDraft;
      const result = await executeApiRequest(draft, store);
      res.json({ ...result, history: store.listApiHistory(50) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Request failed.' });
    }
  });

  app.post('/api/api-client/import-curl', (req, res) => {
    try {
      const { raw = '' } = req.body as { raw?: string };
      res.json({ draft: parseCurlCommand(raw) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid cURL command.' });
    }
  });

  app.post('/api/api-client/import-openapi', (req, res) => {
    try {
      const { raw = '', save = true } = req.body as { raw?: string; save?: boolean };
      const items = parseOpenApiSpec(raw);
      if (save) {
        for (const item of items) {
          store.upsertApiCollectionItem(item);
        }
      }
      res.json({ imported: items.length, items, collections: store.listApiCollections() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid OpenAPI specification.' });
    }
  });

  app.get('/api/api-client/collections', (_req, res) => {
    res.json({ collections: store.listApiCollections(), history: store.listApiHistory(50) });
  });

  app.post('/api/api-client/collections', (req, res) => {
    const body = req.body as Partial<ApiCollectionItem>;
    const now = new Date().toISOString();
    const item: ApiCollectionItem = {
      id: body.id || crypto.randomUUID(),
      folder: String(body.folder || 'General').trim() || 'General',
      name: String(body.name || 'Saved Request').trim() || 'Saved Request',
      method: body.method || 'GET',
      url: String(body.url || '').trim(),
      params: Array.isArray(body.params) ? body.params : [],
      headers: Array.isArray(body.headers) ? body.headers : [],
      bodyMode: body.bodyMode || 'none',
      bodyText: body.bodyText || '',
      auth: body.auth || { type: 'none' },
      envScope: body.envScope || 'global',
      createdAt: body.createdAt || now,
      updatedAt: now,
    };
    store.upsertApiCollectionItem(item);
    res.status(201).json({ item, collections: store.listApiCollections() });
  });

  app.delete('/api/api-client/collections/:id', (req, res) => {
    store.deleteApiCollectionItem(req.params.id);
    res.json({ ok: true, collections: store.listApiCollections() });
  });

  app.delete('/api/api-client/history', (_req, res) => {
    store.clearApiHistory();
    res.json({ ok: true, history: [] });
  });

  app.get('/api/webhooks', (_req, res) => {
    res.json({ webhooks: store.listWebhooks(100) });
  });

  app.delete('/api/webhooks', (_req, res) => {
    store.clearWebhooks();
    res.json({ ok: true, webhooks: [] });
  });

  app.all('/api/webhooks/ingest/:channel?', (req, res) => {
    const channel = req.params.channel || 'default';
    const rawBody = typeof req.body === 'string'
      ? req.body
      : req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0
      ? JSON.stringify(req.body)
      : '';
    const event = buildWebhookEvent(req, channel, rawBody);
    store.addWebhook(event);
    broadcastEvent('webhook', event);
    res.status(200).json({ ok: true, receivedId: event.id, channel: event.channel, receivedAt: event.receivedAt });
  });

  // Groups CRUD + Bulk Actions
  app.get('/api/groups', (_req, res) => {
    res.json({ groups: store.listGroups() });
  });

  app.post('/api/groups', (req, res) => {
    const body = req.body as Partial<ServerGroup>;
    const name = String(body.name || '').trim();
    if (!name) {
      res.status(400).json({ error: 'Group name is required.' });
      return;
    }
    const id = body.id || crypto.randomUUID();
    const existing = store.listGroups().find((g) => g.id === id);
    const serverIds = Array.isArray(body.serverIds) ? Array.from(new Set(body.serverIds.map(String))) : [];
    const group: ServerGroup = {
      id,
      name,
      description: String(body.description ?? existing?.description ?? '').trim(),
      rootPath: String(body.rootPath ?? existing?.rootPath ?? '.').trim() || '.',
      serverIds,
      dependencies: Array.isArray(body.dependencies) ? body.dependencies : (existing?.dependencies ?? []),
      createdAt: existing?.createdAt || body.createdAt || new Date().toISOString(),
    };
    store.upsertGroup(group);
    store.syncServerGroupMemberships(group.id, serverIds);
    const groups = store.listGroups();
    const servers = processManager.listServers();
    broadcastEvent('groups', groups);
    broadcastEvent('servers', servers);
    res.status(existing ? 200 : 201).json({ group, groups, servers });
  });

  app.delete('/api/groups/:id', (req, res) => {
    store.deleteGroup(req.params.id);
    const groups = store.listGroups();
    const servers = processManager.listServers();
    broadcastEvent('groups', groups);
    broadcastEvent('servers', servers);
    res.json({ ok: true, groups, servers });
  });

  app.post('/api/groups/:id/action', async (req, res) => {
    const group = store.listGroups().find((g) => g.id === req.params.id);
    if (!group) {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }
    const action = String(req.body?.action || '');
    if (action !== 'start' && action !== 'stop' && action !== 'restart') {
      res.status(400).json({ error: 'Invalid action. Must be start, stop, or restart.' });
      return;
    }
    const rawMembers = processManager
      .listServers()
      .filter((s) => s.groupId === group.id || group.serverIds.includes(s.id));

    const settings = store.getSettings();
    const members = settings.processManagement.respectDependencies
      ? orderServersByDependencies(rawMembers, group.dependencies, action === 'stop')
      : rawMembers;

    const results: Array<{ serverId: string; name: string; ok: boolean; error?: string }> = [];
    for (const s of members) {
      try {
        if (action === 'start') {
          const r = processManager.startServer(s.id);
          results.push({ serverId: s.id, name: s.name, ok: r.ok, error: r.error });
        } else if (action === 'stop') {
          const r = await processManager.stopServer(s.id);
          results.push({ serverId: s.id, name: s.name, ok: r.ok, error: r.error });
        } else {
          const r = await processManager.restartServer(s.id);
          results.push({ serverId: s.id, name: s.name, ok: r.ok, error: r.error });
        }
      } catch (err) {
        results.push({
          serverId: s.id,
          name: s.name,
          ok: false,
          error: err instanceof Error ? err.message : 'Group action failed',
        });
      }
    }
    const servers = processManager.listServers();
    broadcastEvent('servers', servers);
    res.json({ ok: results.every((r) => r.ok), results, servers });
  });

  // Logs
  app.get('/api/logs', (req, res) => {
    const serverId = typeof req.query.serverId === 'string' ? req.query.serverId : 'all';
    const limit = Number(req.query.limit) || 500;
    res.json({ logs: processManager.getLogs({ serverId, limit }) });
  });

  app.delete('/api/logs', (req, res) => {
    const serverId = typeof req.query.serverId === 'string' ? req.query.serverId : 'all';
    processManager.clearLogs(serverId);
    res.json({ ok: true });
  });

  app.get('/api/logs/local-ai', async (req, res) => {
    try {
      const rawProvider = typeof req.query.provider === 'string' ? req.query.provider : 'all';
      const provider =
        rawProvider === 'ollama' || rawProvider === 'llama-cpp' ? rawProvider : 'all';
      const limit = Number(req.query.limit) || 300;
      const settings = store.getSettings();
      const result = await getLocalAiLogs({
        provider,
        limit,
        ollamaUrl: settings.integrations.ollamaUrl,
        llamaUrl: settings.integrations.llamaCppUrl,
        ollamaLogPath: settings.integrations.ollamaLogPath,
        llamaCppLogPath: settings.integrations.llamaCppLogPath,
        workspaceRoot: WORKSPACE_ROOT,
        managedLogs: processManager.getLogs({ serverId: 'all', limit: 500 }),
        managedServers: processManager.listServers().map((s) => ({
          id: s.id,
          name: s.name,
          runtime: s.runtime,
          command: s.command,
        })),
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to read local AI logs.',
      });
    }
  });

  app.get('/api/logs/local-ai/stream', (req, res) => {
    const rawProvider = typeof req.query.provider === 'string' ? req.query.provider : 'all';
    const provider =
      rawProvider === 'ollama' || rawProvider === 'llama-cpp' ? rawProvider : 'all';
    const limit = Math.min(Math.max(Number(req.query.limit) || 350, 20), 1000);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    let closed = false;
    let lastSignature = '';
    let inFlight = false;

    const pushSnapshot = async () => {
      if (closed || inFlight) return;
      inFlight = true;
      try {
        const settings = store.getSettings();
        const result = await getLocalAiLogs({
          provider,
          limit,
          ollamaUrl: settings.integrations.ollamaUrl,
          llamaUrl: settings.integrations.llamaCppUrl,
          ollamaLogPath: settings.integrations.ollamaLogPath,
          llamaCppLogPath: settings.integrations.llamaCppLogPath,
          workspaceRoot: WORKSPACE_ROOT,
          managedLogs: processManager.getLogs({ serverId: 'all', limit: 500 }),
          managedServers: processManager.listServers().map((s) => ({
            id: s.id,
            name: s.name,
            runtime: s.runtime,
            command: s.command,
          })),
        });
        if (closed) return;
        const lastLog = result.logs[result.logs.length - 1];
        const sig = [
          result.logs.length,
          lastLog?.id || '',
          lastLog?.message || '',
          result.sources.ollama.reachable ? 1 : 0,
          result.sources.ollama.logPath || '',
          result.sources.ollama.models.length,
          result.sources.llamaCpp.reachable ? 1 : 0,
          result.sources.llamaCpp.logPath || '',
          result.sources.llamaCpp.models.length,
        ].join('|');
        if (sig !== lastSignature) {
          lastSignature = sig;
          res.write(`event: local-ai-logs\ndata: ${JSON.stringify(result)}\n\n`);
        } else {
          res.write(': ping\n\n');
        }
      } catch (err) {
        if (!closed) {
          res.write(
            `event: stream-error\ndata: ${JSON.stringify({
              error: err instanceof Error ? err.message : 'Unable to read local AI logs.',
            })}\n\n`
          );
        }
      } finally {
        inFlight = false;
      }
    };

    void pushSnapshot();
    const timer = setInterval(() => {
      void pushSnapshot();
    }, 2000);

    req.on('close', () => {
      closed = true;
      clearInterval(timer);
    });
  });

  // Processes & Ports
  const lastAiAlertAt = new Map<string, number>();
  const AI_ALERT_COOLDOWN_MS = 5 * 60 * 1000;

  app.get('/api/processes', async (_req, res) => {
    const rawProcesses = await listOsProcesses(processManager.getManagedPidMap());
    const settings = store.getSettings();
    const recentLogs = await getLocalAiLogs({
      provider: 'all',
      limit: 60,
      ollamaUrl: settings.integrations.ollamaUrl,
      llamaUrl: settings.integrations.llamaCppUrl,
      ollamaLogPath: settings.integrations.ollamaLogPath,
      llamaCppLogPath: settings.integrations.llamaCppLogPath,
      workspaceRoot: WORKSPACE_ROOT,
      managedLogs: processManager.getLogs({ serverId: 'all', limit: 200 }),
      managedServers: processManager.listServers().map((s) => ({
        id: s.id,
        name: s.name,
        runtime: s.runtime,
        command: s.command,
      })),
    }).catch(() => null);

    const recentOllamaOom = recentLogs
      ? detectOomWarning(recentLogs.logs.filter((l) => l.runtime === 'ollama'))
      : null;
    const recentLlamaOom = recentLogs
      ? detectOomWarning(recentLogs.logs.filter((l) => l.runtime === 'llama-cpp'))
      : null;

    const { processes, aiTelemetry } = await enrichProcessesWithAiTelemetry({
      processes: rawProcesses,
      ollamaUrl: settings.integrations.ollamaUrl,
      llamaUrl: settings.integrations.llamaCppUrl,
      vramWarnThresholdPercent: settings.integrations.vramWarnThresholdPercent,
      vramCriticalThresholdPercent: settings.integrations.vramCriticalThresholdPercent,
      recentOllamaOom,
      recentLlamaOom,
    });

    // Emit deduplicated real VRAM threshold & OOM alerts
    const now = Date.now();
    let alertsChanged = false;
    for (const rt of [aiTelemetry.ollama, aiTelemetry.llamaCpp]) {
      if (rt.vramAlert && rt.vramAlert.level !== 'none') {
        const key = `vram:${rt.id}:${rt.vramAlert.level}`;
        const prev = lastAiAlertAt.get(key) || 0;
        if (now - prev >= AI_ALERT_COOLDOWN_MS) {
          lastAiAlertAt.set(key, now);
          store.addAlert({
            id: crypto.randomUUID(),
            severity: rt.vramAlert.level === 'critical' ? 'critical' : 'warning',
            source: rt.label,
            title:
              rt.vramAlert.level === 'critical'
                ? `${rt.label} VRAM critical (${rt.vramAlert.percent}%)`
                : `${rt.label} VRAM high (${rt.vramAlert.percent}%)`,
            message: rt.vramAlert.message,
            createdAt: new Date().toISOString(),
            acknowledged: false,
          });
          alertsChanged = true;
        }
      }
      if (rt.recentOomWarning) {
        const key = `oom:${rt.id}:${rt.recentOomWarning.slice(0, 64)}`;
        const prev = lastAiAlertAt.get(key) || 0;
        if (now - prev >= AI_ALERT_COOLDOWN_MS) {
          lastAiAlertAt.set(key, now);
          store.addAlert({
            id: crypto.randomUUID(),
            severity: 'critical',
            source: rt.label,
            title: `${rt.label} OOM / memory warning detected`,
            message: rt.recentOomWarning,
            createdAt: new Date().toISOString(),
            acknowledged: false,
          });
          alertsChanged = true;
        }
      }
    }
    if (alertsChanged) {
      broadcastEvent('alerts', store.listAlerts());
    }

    res.json({ processes, aiTelemetry });
  });

  app.post('/api/processes/:pid/kill', (req, res) => {
    const pid = Number(req.params.pid);
    const signal = req.body?.signal === 'SIGKILL' ? 'SIGKILL' : 'SIGTERM';
    const result = killOsProcess(pid, signal);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/ports', async (_req, res) => {
    const servers = processManager.listServers().map((s) => ({ id: s.id, port: s.port, pid: s.pid }));
    const ports = await listActivePorts(servers);
    res.json({ ports });
  });

  // Filesystem Explorer
  app.get('/api/files', (req, res) => {
    try {
      const reqPath = typeof req.query.path === 'string' ? req.query.path : '.';
      res.json({ root: WORKSPACE_ROOT, ...listWorkspaceDirectory(reqPath) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to list directory.' });
    }
  });

  app.get('/api/files/read', (req, res) => {
    try {
      const reqPath = typeof req.query.path === 'string' ? req.query.path : '';
      if (!reqPath) {
        res.status(400).json({ error: 'File path is required.' });
        return;
      }
      res.json(readWorkspaceFile(reqPath));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to read file.' });
    }
  });

  app.post('/api/files/write', (req, res) => {
    try {
      const { path: relPath, content } = req.body as { path?: string; content?: string };
      if (!relPath || typeof content !== 'string') {
        res.status(400).json({ error: 'Path and content are required.' });
        return;
      }
      writeWorkspaceFile(relPath, content);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save file.' });
    }
  });

  app.post('/api/files/mkdir', (req, res) => {
    try {
      const { path: relPath } = req.body as { path?: string };
      if (!relPath) {
        res.status(400).json({ error: 'Directory path is required.' });
        return;
      }
      createWorkspaceDirectory(relPath);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create directory.' });
    }
  });

  // Terminal Sessions
  app.get('/api/terminal/sessions', (_req, res) => {
    res.json({ sessions: terminalService.listSessions(), cwd: WORKSPACE_ROOT });
  });

  app.post('/api/terminal/sessions', (req, res) => {
    const title = typeof req.body?.title === 'string' ? req.body.title : undefined;
    const cwd = typeof req.body?.cwd === 'string' ? req.body.cwd : undefined;
    const session = terminalService.createSession(title, cwd);
    res.status(201).json({ session });
  });

  app.get('/api/terminal/sessions/:id/stream', (req, res) => {
    const id = req.params.id;
    const history = terminalService.getHistory(id);
    if (history === null) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    res.write(`event: data\ndata: ${JSON.stringify(history)}\n\n`);
    const meta = terminalService.getMeta(id);
    if (meta) {
      res.write(`event: meta\ndata: ${JSON.stringify(meta)}\n\n`);
    }
    const unsub = terminalService.subscribeEvents(id, (ev) => {
      if (ev.type === 'data') {
        res.write(`event: data\ndata: ${JSON.stringify(ev.chunk)}\n\n`);
      } else if (ev.type === 'meta') {
        res.write(
          `event: meta\ndata: ${JSON.stringify({
            cwd: ev.cwd,
            shell: ev.shell,
            running: ev.running,
            exited: ev.exited,
            exitCode: ev.exitCode,
          })}\n\n`
        );
      } else if (ev.type === 'clear') {
        res.write(`event: clear\ndata: true\n\n`);
      }
    });
    req.on('close', () => {
      unsub?.();
    });
  });

  app.post('/api/terminal/sessions/:id/exec', (req, res) => {
    const cmd = typeof req.body?.command === 'string' ? req.body.command : '';
    const ok = terminalService.writeCommand(req.params.id, cmd);
    if (!ok) {
      res.status(404).json({ error: 'Terminal session not found or terminated.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/terminal/sessions/:id/interrupt', (req, res) => {
    const ok = terminalService.interruptSession(req.params.id);
    res.json({ ok });
  });

  app.post('/api/terminal/sessions/:id/clear', (req, res) => {
    const ok = terminalService.clearBuffer(req.params.id);
    res.json({ ok });
  });

  app.post('/api/terminal/sessions/:id/restart', (req, res) => {
    const session = terminalService.restartSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: 'Terminal session not found.' });
      return;
    }
    res.json({ session });
  });

  app.post('/api/terminal/sessions/:id/complete', (req, res) => {
    const input = typeof req.body?.input === 'string' ? req.body.input : '';
    const result = terminalService.completeInput(req.params.id, input);
    res.json(result);
  });

  app.delete('/api/terminal/sessions/:id', (req, res) => {
    terminalService.closeSession(req.params.id);
    res.json({ ok: true });
  });

  // Remote Servers & Ultra-Lightweight Telemetry Agent
  const REMOTE_AGENT_VERSION = '1.0.0';
  const AGENT_FILES: Record<
    'linux-x64' | 'python' | 'c-source',
    { label: string; filename: string; relPath: string; ramEstimate: string; platform: string; mime: string }
  > = {
    'linux-x64': {
      label: 'Linux x64 Binary',
      filename: 'serverhub-agent-linux-x64',
      relPath: 'agent/dist/serverhub-agent-linux-x64',
      ramEstimate: '~2 MB RAM',
      platform: 'Linux (x86_64)',
      mime: 'application/octet-stream',
    },
    python: {
      label: 'Python 3 Script',
      filename: 'serverhub-agent.py',
      relPath: 'agent/serverhub-agent.py',
      ramEstimate: '~15 MB RAM',
      platform: 'Linux / macOS / Windows',
      mime: 'text/x-python; charset=utf-8',
    },
    'c-source': {
      label: 'C Source (Build Anywhere)',
      filename: 'serverhub-agent.c',
      relPath: 'agent/serverhub-agent.c',
      ramEstimate: '~2 MB RAM',
      platform: 'Any Linux (ARM64 / x64)',
      mime: 'text/plain; charset=utf-8',
    },
  };

  app.get('/api/remotes/agent/meta', (_req, res) => {
    const targets = (Object.keys(AGENT_FILES) as Array<keyof typeof AGENT_FILES>).map((id) => {
      const cfg = AGENT_FILES[id];
      const fullPath = path.resolve(process.cwd(), cfg.relPath);
      let sizeBytes = 0;
      try {
        if (fs.existsSync(fullPath)) {
          sizeBytes = fs.statSync(fullPath).size;
        }
      } catch {
        sizeBytes = 0;
      }
      return {
        id,
        label: cfg.label,
        filename: cfg.filename,
        sizeBytes,
        ramEstimate: cfg.ramEstimate,
        platform: cfg.platform,
        downloadPath: `/api/remotes/agent/download/${id}`,
      };
    });
    res.json({
      version: REMOTE_AGENT_VERSION,
      defaultPort: 9109,
      targets,
    });
  });

  app.get('/api/remotes/agent/download/:target', (req, res) => {
    const target = req.params.target as keyof typeof AGENT_FILES;
    if (!Object.prototype.hasOwnProperty.call(AGENT_FILES, target)) {
      res.status(404).json({ error: 'Unknown agent target.' });
      return;
    }
    const cfg = AGENT_FILES[target];
    const baseDir = path.resolve(process.cwd(), 'agent');
    const resolved = path.resolve(process.cwd(), cfg.relPath);
    if (!resolved.startsWith(baseDir + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Agent artifact is not available on this host.' });
      return;
    }
    res.setHeader('Content-Type', cfg.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${cfg.filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(resolved);
  });

  app.get('/api/remotes', (_req, res) => {
    res.json({ remotes: store.listRemotes() });
  });

  app.post('/api/remotes', async (req, res) => {
    try {
      const body = req.body as Partial<RemoteServer>;
      const name = String(body.name || '').trim();
      const mode = body.mode === 'agent' ? 'agent' : 'ssh';
      if (!name) {
        res.status(400).json({ error: 'Remote name is required.' });
        return;
      }

      const id = body.id || crypto.randomUUID();
      const existing = body.id ? store.listRemotes().find((r) => r.id === body.id) : undefined;
      const timeoutMs = store.getSettings().remoteAccess.timeoutMs;

      if (mode === 'agent') {
        const rawUrl = String(body.agentUrl || '').trim();
        const urlCheck = validateAgentUrl(rawUrl);
        if (!urlCheck.ok || !urlCheck.url || !urlCheck.normalized) {
          res.status(400).json({ error: urlCheck.error || 'Valid agent URL is required.' });
          return;
        }
        const suppliedToken = typeof body.agentToken === 'string' ? body.agentToken.trim() : '';
        const existingToken = existing ? store.getRemoteAgentToken(existing.id) : '';
        if (!suppliedToken && !existingToken) {
          res.status(400).json({ error: 'Agent Bearer token is required.' });
          return;
        }
        const tokenToTest = suppliedToken || existingToken;
        const parsed = urlCheck.url;
        const derivedHost = parsed.hostname.replace(/^\[|\]$/g, '');
        const derivedPort = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80;

        const health = await fetchAgentHealth(urlCheck.normalized, timeoutMs);
        let osLabel = String(body.osLabel || existing?.osLabel || health.os || 'Linux').trim();
        let status: RemoteServer['status'] = health.status;
        let latencyMs = health.latencyMs;
        let agentVersion = health.version ?? existing?.agentVersion ?? null;
        let agentRssBytes = health.rssBytes ?? existing?.agentRssBytes ?? null;
        let agentRuntime = health.runtime ?? existing?.agentRuntime ?? null;

        if (health.status === 'online') {
          const snap = await fetchAgentSnapshot(urlCheck.normalized, tokenToTest, timeoutMs);
          if (snap.ok && snap.snapshot) {
            osLabel = snap.snapshot.os || osLabel;
            agentVersion = snap.snapshot.agent?.version || agentVersion;
            agentRssBytes = snap.snapshot.agent?.rssBytes ?? agentRssBytes;
            agentRuntime = snap.snapshot.agent?.runtime || agentRuntime;
            latencyMs = snap.latencyMs ?? latencyMs;
          } else if (snap.statusCode === 401 || snap.statusCode === 403) {
            status = 'offline';
          }
        }

        const remote: RemoteServer = {
          id,
          name,
          host: derivedHost,
          port: derivedPort,
          username: String(body.username || existing?.username || 'agent').trim(),
          keyPath: String(body.keyPath || existing?.keyPath || '').trim(),
          osLabel,
          status,
          latencyMs,
          lastCheckedAt: new Date().toISOString(),
          tags: Array.isArray(body.tags) ? body.tags : existing?.tags || [],
          notes: String(body.notes ?? existing?.notes ?? ''),
          mode: 'agent',
          agentUrl: urlCheck.normalized,
          agentToken: suppliedToken || undefined,
          agentVersion,
          agentRssBytes,
          agentRuntime,
        };
        store.upsertRemote(remote);
        const saved = store.listRemotes().find((r) => r.id === id) || { ...remote, agentToken: undefined };
        res.status(201).json({ remote: saved, remotes: store.listRemotes() });
        return;
      }

      const host = String(body.host || '').trim();
      const port = Number(body.port) || 22;
      const valid = validateRemoteHost(host, port);
      if (!valid.ok) {
        res.status(400).json({ error: valid.error });
        return;
      }

      const probe = await probeRemoteTcp(host, port, timeoutMs);
      const remote: RemoteServer = {
        id,
        name,
        host,
        port,
        username: String(body.username || store.getSettings().remoteAccess.defaultUser).trim(),
        keyPath: String(body.keyPath || store.getSettings().remoteAccess.defaultKeyPath).trim(),
        osLabel: String(body.osLabel || 'Linux').trim(),
        status: probe.status,
        latencyMs: probe.latencyMs,
        lastCheckedAt: new Date().toISOString(),
        tags: Array.isArray(body.tags) ? body.tags : [],
        notes: String(body.notes || ''),
        mode: 'ssh',
        agentUrl: '',
      };
      store.upsertRemote(remote);
      const saved = store.listRemotes().find((r) => r.id === id) || remote;
      res.status(201).json({ remote: saved, remotes: store.listRemotes() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save remote server.' });
    }
  });

  app.post('/api/remotes/:id/probe', async (req, res) => {
    try {
      const remote = store.listRemotes().find((r) => r.id === req.params.id);
      if (!remote) {
        res.status(404).json({ error: 'Remote server not found.' });
        return;
      }
      const timeoutMs = store.getSettings().remoteAccess.timeoutMs;
      if (remote.mode === 'agent' && remote.agentUrl) {
        const token = store.getRemoteAgentToken(remote.id);
        const snap = await fetchAgentSnapshot(remote.agentUrl, token, timeoutMs);
        if (snap.ok && snap.snapshot) {
          const updated: RemoteServer = {
            ...remote,
            status: 'online',
            latencyMs: snap.latencyMs,
            lastCheckedAt: new Date().toISOString(),
            osLabel: snap.snapshot.os || remote.osLabel,
            agentVersion: snap.snapshot.agent?.version || remote.agentVersion,
            agentRssBytes: snap.snapshot.agent?.rssBytes ?? remote.agentRssBytes,
            agentRuntime: snap.snapshot.agent?.runtime || remote.agentRuntime,
          };
          store.upsertRemote(updated);
          const clean = store.listRemotes().find((r) => r.id === remote.id) || updated;
          res.json({ remote: clean, snapshot: snap.snapshot, remotes: store.listRemotes() });
          return;
        }
        const updated: RemoteServer = {
          ...remote,
          status: 'offline',
          latencyMs: snap.latencyMs,
          lastCheckedAt: new Date().toISOString(),
        };
        store.upsertRemote(updated);
        const clean = store.listRemotes().find((r) => r.id === remote.id) || updated;
        res.json({ remote: clean, error: snap.error, remotes: store.listRemotes() });
        return;
      }

      const probe = await probeRemoteTcp(remote.host, remote.port, timeoutMs);
      const updated: RemoteServer = {
        ...remote,
        status: probe.status,
        latencyMs: probe.latencyMs,
        lastCheckedAt: new Date().toISOString(),
      };
      store.upsertRemote(updated);
      res.json({ remote: updated, error: probe.error, remotes: store.listRemotes() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to probe remote server.' });
    }
  });

  app.get('/api/remotes/:id/snapshot', async (req, res) => {
    try {
      const remote = store.listRemotes().find((r) => r.id === req.params.id);
      if (!remote) {
        res.status(404).json({ error: 'Remote server not found.' });
        return;
      }
      if (remote.mode !== 'agent' || !remote.agentUrl) {
        res.status(400).json({ error: 'This remote is configured as SSH-only. Switch it to Lightweight Agent mode to view live telemetry.' });
        return;
      }
      const token = store.getRemoteAgentToken(remote.id);
      const timeoutMs = store.getSettings().remoteAccess.timeoutMs;
      const result = await fetchAgentSnapshot(remote.agentUrl, token, Math.max(timeoutMs, 4500));
      if (!result.ok || !result.snapshot) {
        store.upsertRemote({
          ...remote,
          status: 'offline',
          latencyMs: result.latencyMs,
          lastCheckedAt: new Date().toISOString(),
        });
        res.status(result.statusCode || 502).json({
          error: result.error || 'Unable to fetch telemetry from agent.',
          remotes: store.listRemotes(),
        });
        return;
      }

      store.upsertRemote({
        ...remote,
        status: 'online',
        latencyMs: result.latencyMs,
        lastCheckedAt: new Date().toISOString(),
        osLabel: result.snapshot.os || remote.osLabel,
        agentVersion: result.snapshot.agent?.version || remote.agentVersion,
        agentRssBytes: result.snapshot.agent?.rssBytes ?? remote.agentRssBytes,
        agentRuntime: result.snapshot.agent?.runtime || remote.agentRuntime,
      });
      res.json({
        snapshot: result.snapshot,
        remote: store.listRemotes().find((r) => r.id === remote.id),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load remote snapshot.' });
    }
  });

  app.delete('/api/remotes/:id', (req, res) => {
    store.deleteRemote(req.params.id);
    res.json({ ok: true, remotes: store.listRemotes() });
  });

  // SSH Credential Verification & Persistent Connection Logs
  app.get('/api/remotes/ssh/logs', (req, res) => {
    const limit = Number(req.query.limit) || 50;
    res.json({ logs: store.listSshConnectionLogs(limit) });
  });

  app.post('/api/remotes/ssh/verify', async (req, res) => {
    try {
      const body = req.body as {
        host?: string;
        port?: number;
        username?: string;
        keyPath?: string;
      };
      const validated = validateSshParams({
        host: String(body.host || ''),
        port: Number(body.port) || 22,
        username: String(body.username || ''),
        keyPath: String(body.keyPath || ''),
      });
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }

      const timeoutMs = store.getSettings().remoteAccess.timeoutMs;
      const result = await verifySshCredentials({
        host: validated.host,
        port: validated.port,
        username: validated.username,
        keyPath: validated.keyPath,
        timeoutMs,
      });

      const logStatus: 'verified' | 'failed' = result.authenticated || (result.reachable && result.ok) ? 'verified' : 'failed';
      const message = result.authenticated
        ? `SSH auth verified${result.banner ? ` (${result.banner})` : ''}`
        : result.error || 'Verification failed.';

      const log = {
        id: crypto.randomUUID(),
        host: validated.host,
        port: validated.port,
        username: validated.username,
        keyPath: validated.keyPath,
        status: logStatus,
        authMethod: result.authMethod,
        latencyMs: result.latencyMs,
        message,
        createdAt: new Date().toISOString(),
      };
      store.addSshConnectionLog(log);

      // Update any matching saved SSH remote's live status & latency
      const matching = store
        .listRemotes()
        .find((r) => r.mode !== 'agent' && r.host === validated.host && r.port === validated.port);
      if (matching) {
        store.upsertRemote({
          ...matching,
          status: result.reachable ? 'online' : 'offline',
          latencyMs: result.latencyMs,
          lastCheckedAt: log.createdAt,
        });
      }

      res.json({ ...result, log });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to verify SSH connection.' });
    }
  });

  app.post('/api/remotes/ssh/logs', (req, res) => {
    try {
      const body = req.body as {
        host?: string;
        port?: number;
        username?: string;
        keyPath?: string;
        status?: 'verified' | 'connected' | 'failed';
        authMethod?: 'key' | 'agent' | 'tcp-only';
        latencyMs?: number | null;
        message?: string;
      };
      const validated = validateSshParams({
        host: String(body.host || ''),
        port: Number(body.port) || 22,
        username: String(body.username || ''),
        keyPath: String(body.keyPath || ''),
      });
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }

      const status =
        body.status === 'verified' || body.status === 'connected' || body.status === 'failed'
          ? body.status
          : 'connected';
      const authMethod =
        body.authMethod === 'key' || body.authMethod === 'agent' || body.authMethod === 'tcp-only'
          ? body.authMethod
          : validated.keyPath
            ? 'key'
            : 'agent';
      const log = {
        id: crypto.randomUUID(),
        host: validated.host,
        port: validated.port,
        username: validated.username,
        keyPath: validated.keyPath,
        status,
        authMethod,
        latencyMs: typeof body.latencyMs === 'number' && Number.isFinite(body.latencyMs) ? Math.round(body.latencyMs) : null,
        message: String(body.message || (status === 'connected' ? 'Launched SSH terminal session' : 'SSH event')).slice(0, 400),
        createdAt: new Date().toISOString(),
      };
      store.addSshConnectionLog(log);
      res.status(201).json({ log, logs: store.listSshConnectionLogs(50) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to record SSH log.' });
    }
  });

  app.delete('/api/remotes/ssh/logs', (_req, res) => {
    store.clearSshConnectionLogs();
    res.json({ ok: true, logs: [] });
  });

  // Environment Variables
  app.get('/api/environments', (req, res) => {
    const scope = typeof req.query.scope === 'string' ? req.query.scope : undefined;
    res.json({ variables: store.listEnvVars(scope) });
  });

  app.post('/api/environments', (req, res) => {
    const body = req.body as Partial<EnvVariable>;
    const key = String(body.key || '').trim();
    if (!key || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      res.status(400).json({ error: 'Valid variable key required (letters, numbers, underscores).' });
      return;
    }
    const item: EnvVariable = {
      id: body.id || crypto.randomUUID(),
      scope: String(body.scope || 'global'),
      key,
      value: String(body.value ?? ''),
      isSecret: Boolean(body.isSecret),
      updatedAt: new Date().toISOString(),
    };
    store.upsertEnvVar(item);
    res.status(201).json({ variable: item, variables: store.listEnvVars() });
  });

  app.post('/api/environments/import', (req, res) => {
    const { scope = 'global', raw = '' } = req.body as { scope?: string; raw?: string };
    const lines = raw.split(/\r?\n/);
    let count = 0;
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
      const looksSecret = /SECRET|KEY|TOKEN|PASSWORD|PASS|AUTH|URI|URL/i.test(key);
      store.upsertEnvVar({
        id: crypto.randomUUID(),
        scope,
        key,
        value: val,
        isSecret: looksSecret,
        updatedAt: new Date().toISOString(),
      });
      count += 1;
    }
    res.json({ imported: count, variables: store.listEnvVars() });
  });

  app.delete('/api/environments/:id', (req, res) => {
    store.deleteEnvVar(req.params.id);
    res.json({ ok: true, variables: store.listEnvVars() });
  });

  // Alerts & Activities
  app.get('/api/alerts', (_req, res) => {
    res.json({ alerts: store.listAlerts(), activities: store.listActivities() });
  });

  app.post('/api/alerts/:id/ack', (req, res) => {
    store.acknowledgeAlert(req.params.id);
    res.json({ alerts: store.listAlerts() });
  });

  app.post('/api/alerts/ack-all', (_req, res) => {
    store.acknowledgeAllAlerts();
    res.json({ alerts: store.listAlerts() });
  });

  app.delete('/api/alerts', (_req, res) => {
    store.clearAlerts();
    res.json({ alerts: [] });
  });

  // Telegram Bot / Webhook Alert Testing & Auto-Heal Rule Verification
  app.post('/api/notifications/telegram/test', async (req, res) => {
    const body = (req.body || {}) as {
      botToken?: string;
      chatId?: string;
      webhookUrl?: string;
      parseMode?: TelegramParseMode;
      testKind?: 'ping' | 'telemetry' | 'crash' | 'auto-heal';
      template?: string;
      message?: string;
    };
    const settings = store.getSettings();
    const savedTg = settings.notifications.telegram;
    const token = body.botToken ?? savedTg?.botToken ?? '';
    const chatId = body.chatId ?? savedTg?.chatId ?? '';
    const webhookUrl = body.webhookUrl ?? savedTg?.webhookUrl ?? '';
    const parseMode: TelegramParseMode = body.parseMode ?? savedTg?.parseMode ?? 'HTML';
    const testKind = body.testKind || 'ping';

    let text = '';
    if (body.message?.trim()) {
      text = body.message.trim();
    } else if (testKind === 'telemetry') {
      const tpl =
        body.template?.trim() ||
        savedTg?.templates?.telemetryCritical ||
        DEFAULT_TELEGRAM_TEMPLATES.telemetryCritical;
      text = renderTelegramTemplate(
        tpl,
        {
          severity: 'critical',
          source: 'Host System',
          title: 'Test Critical Host Telemetry Event',
          message: `Threshold diagnostic ping (CPU ${latestMetrics.cpuPercent}%, RAM ${latestMetrics.ramPercent}%, Disk ${latestMetrics.diskPercent}%).`,
          telemetry: latestMetrics,
        },
        parseMode
      );
    } else if (testKind === 'crash') {
      const tpl =
        body.template?.trim() ||
        savedTg?.templates?.processCrash ||
        DEFAULT_TELEGRAM_TEMPLATES.processCrash;
      text = renderTelegramTemplate(
        tpl,
        {
          severity: 'critical',
          source: 'Sample Worker',
          title: 'Test Process Crash Notification',
          message: 'Simulated exit code 1 crash alert from ServerHub.',
          telemetry: latestMetrics,
        },
        parseMode
      );
    } else if (testKind === 'auto-heal') {
      const tpl =
        body.template?.trim() ||
        savedTg?.templates?.autoHeal ||
        DEFAULT_TELEGRAM_TEMPLATES.autoHeal;
      text = renderTelegramTemplate(
        tpl,
        {
          severity: 'warning',
          source: 'Sample Worker',
          title: 'Test Auto-Heal Trigger',
          message: 'Simulated restart-server recovery execution.',
          telemetry: latestMetrics,
        },
        parseMode
      );
    } else {
      text =
        parseMode === 'HTML'
          ? `<b>[PING] ServerHub Telegram Connected</b>\nHost: <code>${latestMetrics.hostname}</code> (${latestMetrics.platform})\nCPU: <code>${latestMetrics.cpuPercent}%</code> | RAM: <code>${latestMetrics.ramPercent}%</code>`
          : parseMode === 'Markdown'
          ? `*[PING] ServerHub Telegram Connected*\nHost: \`${latestMetrics.hostname}\` (${latestMetrics.platform})\nCPU: \`${latestMetrics.cpuPercent}%\` | RAM: \`${latestMetrics.ramPercent}%\``
          : `[PING] ServerHub Telegram Connected\nHost: ${latestMetrics.hostname} (${latestMetrics.platform})\nCPU: ${latestMetrics.cpuPercent}% | RAM: ${latestMetrics.ramPercent}%`;
    }

    const result = await sendTelegramMessage({
      botToken: token,
      chatId,
      webhookUrl,
      parseMode,
      text,
    });
    if (!result.ok) {
      res.status(400).json({ ...result, renderedText: text });
      return;
    }
    res.json({ ...result, renderedText: text });
  });

  app.post('/api/auto-heal/test/:ruleId', async (req, res) => {
    const settings = store.getSettings();
    const rule = (settings.autoHealRules || []).find((r) => r.id === req.params.ruleId);
    if (!rule) {
      res.status(404).json({ ok: false, error: 'Auto-heal rule not found.' });
      return;
    }
    const targetName =
      rule.serverId === 'all'
        ? 'All Managed Servers'
        : processManager.listServers().find((s) => s.id === rule.serverId)?.name || rule.serverId;
    store.addAlert({
      id: crypto.randomUUID(),
      severity: 'info',
      source: targetName,
      title: `Auto-Heal Test: ${rule.name}`,
      message: `Simulated ${rule.trigger} -> ${rule.action}.`,
      createdAt: new Date().toISOString(),
      acknowledged: false,
    });
    broadcastEvent('alerts', store.listAlerts());
    let notifyResult = null;
    if (rule.notifyTelegram && settings.notifications.telegram?.enabled) {
      notifyResult = await dispatchAlertNotification(settings, {
        kind: 'auto-heal',
        severity: 'info',
        source: targetName,
        title: `Auto-Heal Test: ${rule.name}`,
        message: `Test trigger for ${rule.trigger} -> action ${rule.action}.`,
        telemetry: latestMetrics,
      });
    }
    res.json({ ok: true, notifyResult, alerts: store.listAlerts() });
  });

  // Docker Containers, Compose Stacks & Images
  app.get('/api/docker/status', async (_req, res) => {
    const overview = await getDockerOverview();
    res.json(overview);
  });

  app.post('/api/docker/containers/:id/action', async (req, res) => {
    const action = (req.body as { action?: 'start' | 'stop' | 'restart' | 'pause' | 'unpause' | 'remove' })?.action;
    if (!action || !['start', 'stop', 'restart', 'pause', 'unpause', 'remove'].includes(action)) {
      res.status(400).json({ error: 'Invalid container action.' });
      return;
    }
    try {
      const result = await runContainerAction(req.params.id, action);
      const overview = await getDockerOverview();
      res.json({ ok: true, output: result.output, overview });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Docker action failed.' });
    }
  });

  app.get('/api/docker/containers/:id/logs', async (req, res) => {
    const tail = Number(req.query.tail) || 200;
    try {
      const logs = await getContainerLogs(req.params.id, tail);
      res.json({ logs });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to fetch container logs.' });
    }
  });

  app.post('/api/docker/compose/action', async (req, res) => {
    const body = (req.body || {}) as {
      action?: 'up' | 'down' | 'restart' | 'pull';
      project?: string;
      composeFile?: string;
    };
    if (!body.action || !['up', 'down', 'restart', 'pull'].includes(body.action)) {
      res.status(400).json({ error: 'Invalid compose action.' });
      return;
    }
    try {
      const result = await runComposeAction({
        action: body.action,
        project: body.project,
        composeFile: body.composeFile,
      });
      const overview = await getDockerOverview();
      res.json({ ok: true, output: result.output, overview });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Docker Compose action failed.' });
    }
  });

  // Settings & Storage
  app.get('/api/settings', (_req, res) => {
    res.json({ settings: store.getSettings(), storage: store.getStorageStats() });
  });

  app.put('/api/settings', (req, res) => {
    const saved = store.saveSettings(req.body as AppSettings);
    res.json({ settings: saved, storage: store.getStorageStats() });
  });

  app.post('/api/settings/reset', (_req, res) => {
    const saved = store.saveSettings(DEFAULT_SETTINGS);
    res.json({ settings: saved, storage: store.getStorageStats() });
  });

  app.post('/api/storage/vacuum', (_req, res) => {
    store.vacuum();
    res.json({ storage: store.getStorageStats() });
  });

  app.post('/api/storage/purge-telemetry', (_req, res) => {
    store.purgeTelemetry();
    res.json({ storage: store.getStorageStats() });
  });

  app.get('/api/storage/backups', (_req, res) => {
    res.json({
      paths: getStoragePaths(),
      backups: store.listBackups(),
      storage: store.getStorageStats(),
    });
  });

  app.post('/api/storage/backup', (req, res) => {
    const body = (req.body || {}) as {
      reason?: string;
      currentVersion?: string;
      targetVersion?: string;
    };
    const backup = store.createBackup({
      reason: body.reason || 'manual',
      currentVersion: body.currentVersion || '1.0.0',
      targetVersion: body.targetVersion,
    });
    res.json({
      backup,
      storage: store.getStorageStats(),
      backups: store.listBackups(),
    });
  });

  // Release Updater: asset discovery, streaming download with SHA-256, and safe local file serve
  type GithubReleasePayload = {
    tag_name?: string;
    html_url?: string;
    published_at?: string;
    body?: string;
    assets?: Array<{ name: string; browser_download_url: string; size?: number }>;
  };

  const GITHUB_RELEASES_API_URL = 'https://api.github.com/repos/notrealsuryansh/Server-Hub/releases/latest';
  const GITHUB_RELEASES_FALLBACK_URL = 'https://github.com/notrealsuryansh/Server-Hub/releases/latest';

  const TRUSTED_GITHUB_DOWNLOAD_HOSTS = new Set([
    'github.com',
    'objects.githubusercontent.com',
    'release-assets.githubusercontent.com',
    'github-releases.githubusercontent.com',
    'codeload.githubusercontent.com',
    'media.githubusercontent.com',
  ]);

  const isTrustedGithubUrl = (rawUrl: string): boolean => {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:') return false;
      return TRUSTED_GITHUB_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase());
    } catch {
      return false;
    }
  };

  const isBuildHelperAsset = (name: string): boolean => {
    const lower = name.toLowerCase();
    return (
      lower.startsWith('linuxdeploy') ||
      lower.includes('linuxdeploy-plugin') ||
      lower.startsWith('appimagetool')
    );
  };

  const normalizeTargetPlatform = (raw?: string | null): 'windows' | 'macos' | 'linux' => {
    const val = (raw || '').toLowerCase().trim();
    if (val === 'win32' || val === 'windows' || val === 'win') return 'windows';
    if (val === 'darwin' || val === 'macos' || val === 'mac') return 'macos';
    if (val === 'linux') return 'linux';
    if (process.platform === 'win32') return 'windows';
    if (process.platform === 'darwin') return 'macos';
    return 'linux';
  };

  const normalizeTargetArch = (raw?: string | null): 'arm64' | 'x64' => {
    const val = (raw || '').toLowerCase().trim();
    if (val === 'arm64' || val === 'aarch64') return 'arm64';
    if (val === 'x64' || val === 'x86_64' || val === 'amd64') return 'x64';
    return process.arch === 'arm64' ? 'arm64' : 'x64';
  };

  const sanitizeAssetFileName = (name: string): string =>
    path.basename(name).replace(/[^a-zA-Z0-9._-]/g, '_');

  const classifyReleaseAsset = (
    name: string
  ): {
    platform: 'windows' | 'macos' | 'linux' | 'other';
    arch: 'arm64' | 'x64' | 'universal' | null;
    kind: 'installer' | 'archive' | 'checksum' | 'other';
  } => {
    const lower = name.toLowerCase();
    let kind: 'installer' | 'archive' | 'checksum' | 'other' = 'other';
    if (lower === 'sha256sums.txt' || lower.endsWith('.sha256') || lower.endsWith('.sig')) {
      kind = 'checksum';
    } else if (isBuildHelperAsset(name)) {
      kind = 'other';
    } else if (
      lower.endsWith('.exe') ||
      lower.endsWith('.msi') ||
      lower.endsWith('.dmg') ||
      lower.endsWith('.pkg') ||
      lower.endsWith('.appimage') ||
      lower.endsWith('.deb') ||
      lower.endsWith('.rpm')
    ) {
      kind = 'installer';
    } else if (lower.endsWith('.zip') || lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) {
      kind = 'archive';
    }

    let platform: 'windows' | 'macos' | 'linux' | 'other' = 'other';
    if (lower.endsWith('.exe') || lower.endsWith('.msi') || /win(?:dows|32|64)/i.test(lower)) {
      platform = 'windows';
    } else if (lower.endsWith('.dmg') || lower.endsWith('.pkg') || /mac|darwin|apple/i.test(lower)) {
      platform = 'macos';
    } else if (
      lower.endsWith('.appimage') ||
      lower.endsWith('.deb') ||
      lower.endsWith('.rpm') ||
      /linux/i.test(lower)
    ) {
      platform = 'linux';
    }

    let arch: 'arm64' | 'x64' | 'universal' | null = null;
    if (/universal/.test(lower)) arch = 'universal';
    else if (/aarch64|arm64/.test(lower)) arch = 'arm64';
    else if (/x86_64|x64|amd64/.test(lower)) arch = 'x64';

    return { platform, arch, kind };
  };

  const pickRecommendedAsset = (
    assets: Array<{ name: string; browser_download_url: string; size?: number }>,
    targetPlatform?: string | null,
    targetArch?: string | null
  ) => {
    const installers = assets.filter((a) => classifyReleaseAsset(a.name).kind === 'installer');
    const pool = installers.length > 0 ? installers : assets.filter((a) => !isBuildHelperAsset(a.name));
    const platform = normalizeTargetPlatform(targetPlatform);
    const arch = normalizeTargetArch(targetArch);
    const isArm = arch === 'arm64';

    const pick = (predicates: Array<(name: string) => boolean>) => {
      for (const pred of predicates) {
        const hit = pool.find((a) => pred(a.name));
        if (hit) return hit;
      }
      return null;
    };

    if (platform === 'windows') {
      return pick([
        (n) => (isArm ? /arm64|aarch64/i.test(n) : /x64|x86_64|amd64/i.test(n)) && n.toLowerCase().endsWith('-setup.exe'),
        (n) => n.toLowerCase().endsWith('-setup.exe'),
        (n) => (isArm ? /arm64|aarch64/i.test(n) : /x64|x86_64|amd64/i.test(n)) && n.toLowerCase().endsWith('.exe'),
        (n) => n.toLowerCase().endsWith('.exe'),
        (n) => n.toLowerCase().endsWith('.msi'),
      ]);
    }
    if (platform === 'macos') {
      return pick([
        (n) => (isArm ? /aarch64|arm64/i.test(n) : /x86_64|x64|amd64/i.test(n)) && n.toLowerCase().endsWith('.dmg'),
        (n) => /universal/i.test(n) && n.toLowerCase().endsWith('.dmg'),
        (n) => n.toLowerCase().endsWith('.dmg'),
        (n) => n.toLowerCase().endsWith('.pkg'),
      ]);
    }
    return pick([
      (n) => (isArm ? /aarch64|arm64/i.test(n) : /amd64|x86_64|x64/i.test(n)) && n.toLowerCase().endsWith('.appimage'),
      (n) => n.toLowerCase().endsWith('.appimage'),
      (n) => (isArm ? /aarch64|arm64/i.test(n) : /amd64|x86_64|x64/i.test(n)) && n.toLowerCase().endsWith('.deb'),
      (n) => n.toLowerCase().endsWith('.deb'),
      (n) => n.toLowerCase().endsWith('.rpm'),
    ]);
  };

  const fetchLatestRelease = async (signal?: AbortSignal) => {
    const relRes = await fetch(GITHUB_RELEASES_API_URL, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'ServerHub-Updater' },
      signal: signal || AbortSignal.timeout(15000),
    });
    if (relRes.status === 404) {
      return { notFound: true as const, status: 404 };
    }
    if (!relRes.ok) {
      throw new Error(`GitHub Releases returned HTTP ${relRes.status}`);
    }
    const release = (await relRes.json()) as GithubReleasePayload;
    const assets = Array.isArray(release.assets)
      ? release.assets.filter((a) => a && typeof a.name === 'string' && typeof a.browser_download_url === 'string')
      : [];
    const version = String(release.tag_name || '').replace(/^v/i, '').trim() || 'latest';
    const releaseUrl =
      typeof release.html_url === 'string' && release.html_url.startsWith('https://github.com/')
        ? release.html_url
        : GITHUB_RELEASES_FALLBACK_URL;
    return {
      notFound: false as const,
      version,
      releaseUrl,
      publishedAt: typeof release.published_at === 'string' ? release.published_at : null,
      notes: typeof release.body === 'string' ? release.body : '',
      assets,
    };
  };

  const computeFileSha256 = (filePath: string): Promise<string> =>
    new Promise((resolve, reject) => {
      const hash = crypto.createHash('sha256');
      const stream = fs.createReadStream(filePath);
      stream.on('data', (chunk) => hash.update(chunk));
      stream.on('error', reject);
      stream.on('end', () => resolve(hash.digest('hex')));
    });

  const verifyAssetChecksum = async (
    assets: Array<{ name: string; browser_download_url: string }>,
    assetName: string,
    actualSha256: string,
    signal?: AbortSignal
  ): Promise<{ verified: boolean; mismatch: boolean; expectedHash: string | null }> => {
    const sumsAsset = assets.find((a) => a.name === 'SHA256SUMS.txt');
    if (!sumsAsset || !isTrustedGithubUrl(sumsAsset.browser_download_url)) {
      return { verified: false, mismatch: false, expectedHash: null };
    }
    try {
      const sumsRes = await fetch(sumsAsset.browser_download_url, {
        headers: { 'User-Agent': 'ServerHub-Updater' },
        redirect: 'follow',
        signal: signal || AbortSignal.timeout(15000),
      });
      if (!sumsRes.ok || !isTrustedGithubUrl(sumsRes.url)) {
        return { verified: false, mismatch: false, expectedHash: null };
      }
      const sumsText = await sumsRes.text();
      const line = sumsText
        .split(/\r?\n/)
        .find((l) => l.trim().endsWith(` ${assetName}`) || l.trim().endsWith(`*${assetName}`));
      if (!line) return { verified: false, mismatch: false, expectedHash: null };
      const expectedHash = line.trim().split(/\s+/)[0]?.toLowerCase() || null;
      if (!expectedHash) return { verified: false, mismatch: false, expectedHash: null };
      if (expectedHash !== actualSha256.toLowerCase()) {
        return { verified: false, mismatch: true, expectedHash };
      }
      return { verified: true, mismatch: false, expectedHash };
    } catch {
      return { verified: false, mismatch: false, expectedHash: null };
    }
  };

  const executeInstallerDownload = async (options: {
    currentVersion: string;
    requestedAssetName?: string;
    forceRedownload?: boolean;
    signal?: AbortSignal;
    onEvent?: (event: Record<string, unknown>) => void;
  }) => {
    const emit = options.onEvent || (() => {});
    emit({
      type: 'progress',
      phase: 'resolving',
      downloaded: 0,
      total: null,
      percent: null,
      speedBytesPerSec: 0,
      etaSeconds: null,
      message: 'Fetching latest GitHub Release metadata…',
    });

    const release = await fetchLatestRelease(options.signal);
    if (release.notFound) {
      const err = new Error('No public GitHub releases have been published yet.');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }

    const { updatesDir } = getStoragePaths();
    fs.mkdirSync(updatesDir, { recursive: true });

    let asset = options.requestedAssetName
      ? release.assets.find((a) => a.name === options.requestedAssetName) || null
      : pickRecommendedAsset(release.assets);

    if (!asset && !options.requestedAssetName) {
      // Fallback to first installer asset if platform didn't match (e.g., running in Linux container)
      asset =
        release.assets.find((a) => classifyReleaseAsset(a.name).kind === 'installer') || null;
    }

    if (!asset) {
      const err = new Error(
        options.requestedAssetName
          ? `Asset "${options.requestedAssetName}" not found in release v${release.version}.`
          : `No matching installer asset found for ${process.platform} (${process.arch}) in release v${release.version}.`
      );
      (err as Error & { statusCode?: number; releaseUrl?: string }).statusCode = 404;
      (err as Error & { releaseUrl?: string }).releaseUrl = release.releaseUrl;
      throw err;
    }

    if (!isTrustedGithubUrl(asset.browser_download_url)) {
      const err = new Error('Refusing to download installer from untrusted host.');
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }

    const safeName = sanitizeAssetFileName(asset.name);
    const targetPath = path.join(updatesDir, safeName);
    const partPath = `${targetPath}.part`;

    // Check if the exact asset is already downloaded and complete in ~/.serverhub/updates/
    if (!options.forceRedownload && fs.existsSync(targetPath)) {
      const stat = fs.statSync(targetPath);
      const expectedSize = typeof asset.size === 'number' && asset.size > 0 ? asset.size : null;
      if (stat.isFile() && stat.size > 0 && (expectedSize === null || stat.size === expectedSize)) {
        emit({
          type: 'progress',
          phase: 'verifying',
          fileName: safeName,
          downloaded: stat.size,
          total: expectedSize ?? stat.size,
          percent: 100,
          speedBytesPerSec: 0,
          etaSeconds: 0,
          message: 'Verified existing installer in ~/.serverhub/updates/',
        });
        const sha256 = await computeFileSha256(targetPath);
        const checksum = await verifyAssetChecksum(release.assets, asset.name, sha256, options.signal);
        if (!checksum.mismatch) {
          const backup = store.createBackup({
            reason: 'pre-update',
            currentVersion: options.currentVersion,
            targetVersion: release.version,
          });
          if (process.platform !== 'win32' && safeName.toLowerCase().endsWith('.appimage')) {
            try {
              fs.chmodSync(targetPath, 0o755);
            } catch {
              // Ignore chmod errors
            }
          }
          return {
            ok: true,
            version: release.version,
            fileName: safeName,
            filePath: targetPath,
            sizeBytes: stat.size,
            sha256,
            sha256Verified: checksum.verified,
            downloadUrl: asset.browser_download_url,
            releaseUrl: release.releaseUrl,
            alreadyCached: true,
            backup,
          };
        }
        // Cached file failed checksum mismatch -> fall through to re-download
      }
    }

    // Always snapshot config & SQLite database into ~/.serverhub/backups before downloading update
    emit({
      type: 'progress',
      phase: 'backup',
      fileName: safeName,
      downloaded: 0,
      total: asset.size || null,
      percent: 0,
      speedBytesPerSec: 0,
      etaSeconds: null,
      message: 'Backing up config and SQLite database to ~/.serverhub/backups…',
    });
    const backup = store.createBackup({
      reason: 'pre-update',
      currentVersion: options.currentVersion,
      targetVersion: release.version,
    });
    emit({ type: 'backup', backup });

    // Clean any stale partial file
    try {
      if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
    } catch {
      // Ignore cleanup errors
    }

    const dlRes = await fetch(asset.browser_download_url, {
      headers: { 'User-Agent': 'ServerHub-Updater' },
      redirect: 'follow',
      signal: options.signal,
    });
    if (!dlRes.ok) {
      const err = new Error(`Installer download failed (HTTP ${dlRes.status}).`);
      (err as Error & { statusCode?: number }).statusCode = 502;
      throw err;
    }
    if (!isTrustedGithubUrl(dlRes.url)) {
      const err = new Error('Installer redirect pointed to an untrusted host.');
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }
    if (!dlRes.body) {
      throw new Error('Release download returned an empty response body.');
    }

    const headerLen = Number.parseInt(dlRes.headers.get('content-length') || '', 10);
    const totalBytes =
      Number.isFinite(headerLen) && headerLen > 0
        ? headerLen
        : typeof asset.size === 'number' && asset.size > 0
        ? asset.size
        : null;

    const hash = crypto.createHash('sha256');
    const writeStream = fs.createWriteStream(partPath);
    const reader = dlRes.body.getReader();

    let downloaded = 0;
    const startedAt = Date.now();
    let lastEmitAt = 0;

    try {
      emit({
        type: 'progress',
        phase: 'downloading',
        fileName: safeName,
        downloaded: 0,
        total: totalBytes,
        percent: totalBytes ? 0 : null,
        speedBytesPerSec: 0,
        etaSeconds: null,
        message: `Downloading ${safeName}…`,
      });

      while (true) {
        if (options.signal?.aborted) {
          throw new Error('Download cancelled.');
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
        hash.update(chunk);
        downloaded += chunk.length;

        if (!writeStream.write(chunk)) {
          await new Promise<void>((resolve, reject) => {
            const onDrain = () => {
              writeStream.off('error', onErr);
              resolve();
            };
            const onErr = (err: Error) => {
              writeStream.off('drain', onDrain);
              reject(err);
            };
            writeStream.once('drain', onDrain);
            writeStream.once('error', onErr);
          });
        }

        const now = Date.now();
        if (now - lastEmitAt >= 120 || (totalBytes && downloaded >= totalBytes)) {
          lastEmitAt = now;
          const elapsedSec = Math.max(0.05, (now - startedAt) / 1000);
          const speedBytesPerSec = Math.round(downloaded / elapsedSec);
          const percent = totalBytes ? Math.min(100, Math.round((downloaded / totalBytes) * 100)) : null;
          const etaSeconds =
            totalBytes && speedBytesPerSec > 0
              ? Math.max(0, Math.round((totalBytes - downloaded) / speedBytesPerSec))
              : null;
          emit({
            type: 'progress',
            phase: 'downloading',
            fileName: safeName,
            downloaded,
            total: totalBytes,
            percent,
            speedBytesPerSec,
            etaSeconds,
          });
        }
      }

      await new Promise<void>((resolve, reject) => {
        writeStream.on('error', reject);
        writeStream.end(() => resolve());
      });
    } catch (err) {
      writeStream.destroy();
      try {
        await reader.cancel();
      } catch {
        // Ignore reader cancel error
      }
      try {
        if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
      } catch {
        // Ignore cleanup error
      }
      throw err;
    }

    const sha256 = hash.digest('hex');
    emit({
      type: 'progress',
      phase: 'verifying',
      fileName: safeName,
      downloaded,
      total: totalBytes ?? downloaded,
      percent: 100,
      speedBytesPerSec: 0,
      etaSeconds: 0,
      message: 'Verifying SHA-256 checksum…',
    });

    const checksum = await verifyAssetChecksum(release.assets, asset.name, sha256, options.signal);
    if (checksum.mismatch) {
      try {
        if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
      } catch {
        // Ignore cleanup error
      }
      const err = new Error('Downloaded installer SHA-256 checksum mismatch — aborted for safety.');
      (err as Error & { statusCode?: number }).statusCode = 502;
      throw err;
    }

    if (fs.existsSync(targetPath)) {
      fs.unlinkSync(targetPath);
    }
    fs.renameSync(partPath, targetPath);

    if (process.platform !== 'win32' && safeName.toLowerCase().endsWith('.appimage')) {
      try {
        fs.chmodSync(targetPath, 0o755);
      } catch {
        // Ignore chmod errors
      }
    }

    return {
      ok: true,
      version: release.version,
      fileName: safeName,
      filePath: targetPath,
      sizeBytes: downloaded,
      sha256,
      sha256Verified: checksum.verified,
      downloadUrl: asset.browser_download_url,
      releaseUrl: release.releaseUrl,
      alreadyCached: false,
      backup,
    };
  };

  app.get('/api/updates/assets', async (req, res) => {
    const { updatesDir } = getStoragePaths();
    const targetPlatform = normalizeTargetPlatform(
      typeof req.query.platform === 'string' ? req.query.platform : null
    );
    const targetArch = normalizeTargetArch(
      typeof req.query.arch === 'string' ? req.query.arch : null
    );
    try {
      const release = await fetchLatestRelease();
      if (release.notFound) {
        return res.json({
          ok: true,
          version: null,
          releaseUrl: GITHUB_RELEASES_FALLBACK_URL,
          publishedAt: null,
          notes: '',
          hostPlatform: targetPlatform,
          hostArch: targetArch,
          updatesDir,
          recommendedAssetName: null,
          hasChecksumFile: false,
          assets: [],
        });
      }

      const recommended = pickRecommendedAsset(release.assets, targetPlatform, targetArch);
      const hasChecksumFile = release.assets.some((a) => a.name === 'SHA256SUMS.txt');

      const assets = release.assets
        .filter((a) => {
          const kind = classifyReleaseAsset(a.name).kind;
          return kind !== 'checksum' && !isBuildHelperAsset(a.name);
        })
        .map((a) => {
          const meta = classifyReleaseAsset(a.name);
          const safeName = sanitizeAssetFileName(a.name);
          const localPath = path.join(updatesDir, safeName);
          let downloaded = false;
          let localSizeBytes: number | null = null;
          if (fs.existsSync(localPath)) {
            try {
              const st = fs.statSync(localPath);
              if (st.isFile() && st.size > 0) {
                localSizeBytes = st.size;
                downloaded = !a.size || st.size === a.size;
              }
            } catch {
              // ignore stat failure
            }
          }
          return {
            name: a.name,
            sizeBytes: typeof a.size === 'number' ? a.size : 0,
            downloadUrl: a.browser_download_url,
            platform: meta.platform,
            arch: meta.arch,
            kind: meta.kind,
            recommended: Boolean(recommended && recommended.name === a.name),
            downloaded,
            localPath: downloaded ? localPath : null,
            localSizeBytes,
          };
        })
        .sort((a, b) => Number(b.recommended) - Number(a.recommended) || a.name.localeCompare(b.name));

      return res.json({
        ok: true,
        version: release.version,
        releaseUrl: release.releaseUrl,
        publishedAt: release.publishedAt,
        notes: release.notes,
        hostPlatform: targetPlatform,
        hostArch: targetArch,
        updatesDir,
        recommendedAssetName: recommended?.name || null,
        hasChecksumFile,
        assets,
      });
    } catch (err) {
      return res.status(502).json({
        ok: false,
        version: null,
        releaseUrl: GITHUB_RELEASES_FALLBACK_URL,
        publishedAt: null,
        notes: '',
        hostPlatform: process.platform,
        hostArch: process.arch,
        updatesDir,
        recommendedAssetName: null,
        hasChecksumFile: false,
        assets: [],
        error: err instanceof Error ? err.message : 'Unable to load GitHub release assets',
      });
    }
  });

  app.post('/api/updates/download/stream', async (req, res) => {
    const body = (req.body || {}) as {
      currentVersion?: string;
      assetName?: string;
      forceRedownload?: boolean;
    };
    const currentVersion = String(body.currentVersion || '1.0.0').trim() || '1.0.0';
    const requestedAssetName =
      typeof body.assetName === 'string' && body.assetName.trim() ? body.assetName.trim() : undefined;
    const forceRedownload = Boolean(body.forceRedownload);

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    };
    res.on('close', onClose);

    const writeEvent = (event: Record<string, unknown>) => {
      if (!res.writableEnded && !res.destroyed) {
        res.write(`${JSON.stringify(event)}\n`);
      }
    };

    try {
      const result = await executeInstallerDownload({
        currentVersion,
        requestedAssetName,
        forceRedownload,
        signal: controller.signal,
        onEvent: writeEvent,
      });
      writeEvent({ type: 'ready', result });
    } catch (err) {
      if (!controller.signal.aborted) {
        writeEvent({
          type: 'error',
          error: err instanceof Error ? err.message : 'Failed to download installer',
        });
      }
    } finally {
      res.off('close', onClose);
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  app.post('/api/updates/download', async (req, res) => {
    try {
      const body = (req.body || {}) as {
        currentVersion?: string;
        assetName?: string;
        forceRedownload?: boolean;
      };
      const currentVersion = String(body.currentVersion || '1.0.0').trim() || '1.0.0';
      const requestedAssetName =
        typeof body.assetName === 'string' && body.assetName.trim() ? body.assetName.trim() : undefined;
      const result = await executeInstallerDownload({
        currentVersion,
        requestedAssetName,
        forceRedownload: Boolean(body.forceRedownload),
        signal: AbortSignal.timeout(180000),
      });
      return res.json(result);
    } catch (err) {
      const statusCode =
        err instanceof Error && typeof (err as Error & { statusCode?: number }).statusCode === 'number'
          ? (err as Error & { statusCode?: number }).statusCode!
          : 500;
      const releaseUrl = err instanceof Error ? (err as Error & { releaseUrl?: string }).releaseUrl : undefined;
      return res.status(statusCode).json({
        error: err instanceof Error ? err.message : 'Failed to download installer',
        ...(releaseUrl ? { releaseUrl } : {}),
      });
    }
  });

  app.get('/api/updates/file/:fileName', (req, res) => {
    try {
      const { updatesDir } = getStoragePaths();
      if (!fs.existsSync(updatesDir)) {
        return res.status(404).json({ error: 'Updates directory does not exist yet.' });
      }
      const requested = path.basename(String(req.params.fileName || ''));
      if (!requested || requested !== req.params.fileName || requested.endsWith('.part')) {
        return res.status(400).json({ error: 'Invalid installer file name.' });
      }
      const realUpdates = fs.realpathSync(updatesDir);
      const candidate = path.join(realUpdates, requested);
      if (!fs.existsSync(candidate)) {
        return res.status(404).json({ error: 'Installer file not found.' });
      }
      const realFile = fs.realpathSync(candidate);
      if (!realFile.startsWith(realUpdates + path.sep) || !fs.statSync(realFile).isFile()) {
        return res.status(403).json({ error: 'Access denied.' });
      }
      res.setHeader('Content-Disposition', `attachment; filename="${requested.replace(/"/g, '')}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.sendFile(realFile);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to serve installer file.',
      });
    }
  });

  app.get('/api/config/export', (_req, res) => {
    res.json(store.exportConfig());
  });

  app.post('/api/config/import', (req, res) => {
    const payload = req.body as {
      settings?: AppSettings;
      servers?: Array<Parameters<LocalStore['upsertServerConfig']>[0]>;
      groups?: ServerGroup[];
      remotes?: RemoteServer[];
      envVars?: EnvVariable[];
    };
    if (payload.settings) store.saveSettings(payload.settings);
    if (Array.isArray(payload.servers)) {
      for (const s of payload.servers) {
        if (s.name && s.command) {
          store.upsertServerConfig({
            id: s.id || crypto.randomUUID(),
            name: s.name,
            runtime: s.runtime || 'custom',
            command: s.command,
            cwd: s.cwd || '.',
            port: s.port ?? null,
            groupId: s.groupId ?? null,
            autoRestart: Boolean(s.autoRestart),
            ramLimitMb: Number(s.ramLimitMb) || 1024,
            createdAt: s.createdAt || new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
        }
      }
    }
    if (Array.isArray(payload.groups)) {
      for (const g of payload.groups) {
        if (g.name) store.upsertGroup(g);
      }
    }
    if (Array.isArray(payload.remotes)) {
      for (const r of payload.remotes) {
        if (r.name && r.host) store.upsertRemote(r);
      }
    }
    if (Array.isArray(payload.envVars)) {
      for (const ev of payload.envVars) {
        if (ev.key) store.upsertEnvVar(ev);
      }
    }
    res.json({ ok: true, servers: processManager.listServers(), groups: store.listGroups(), remotes: store.listRemotes() });
  });

  // Model Context Protocol (MCP) Gateway & Management APIs
  const mcpDeps: McpDeps = {
    store,
    processManager,
    terminalService,
    getLatestMetrics: () => latestMetrics,
    broadcastEvent,
  };

  const mcpSseSessions = new Map<string, express.Response>();

  const authorizeMcpRequest = (req: express.Request, res: express.Response): boolean => {
    const cfg = store.getMcpConfig();
    if (!cfg.enabled) {
      res.status(503).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32000, message: 'ServerHub MCP server is currently disabled.' },
      });
      return false;
    }
    if (cfg.requireAuth) {
      const ok = verifyMcpBearerToken(req.headers.authorization, cfg.token);
      if (!ok) {
        res.status(401).json({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32001, message: 'Unauthorized: valid Bearer MCP token required.' },
        });
        return false;
      }
    }
    return true;
  };

  app.post('/api/mcp', async (req, res) => {
    if (!authorizeMcpRequest(req, res)) return;
    try {
      const clientHeader = typeof req.headers['x-mcp-client'] === 'string'
        ? req.headers['x-mcp-client']
        : (typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, 48) : 'MCP Client');

      const body = req.body;
      if (Array.isArray(body)) {
        const results: Record<string, unknown>[] = [];
        for (const item of body) {
          const out = await handleMcpJsonRpc(item, mcpDeps, clientHeader);
          if (out) results.push(out);
        }
        if (results.length === 0) {
          res.status(202).end();
          return;
        }
        res.json(results);
        return;
      }

      if (!body || typeof body !== 'object') {
        res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid JSON-RPC request' } });
        return;
      }

      const result = await handleMcpJsonRpc(body, mcpDeps, clientHeader);
      if (!result) {
        res.status(202).end();
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32603, message: err instanceof Error ? err.message : 'Internal MCP error' },
      });
    }
  });

  app.get('/api/mcp/sse', (req, res) => {
    if (!authorizeMcpRequest(req, res)) return;
    const sessionId = crypto.randomUUID();
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    mcpSseSessions.set(sessionId, res);
    res.write(`event: endpoint\ndata: /api/mcp/messages?sessionId=${sessionId}\n\n`);
    const keepAlive = setInterval(() => {
      if (res.writableEnded || res.destroyed) {
        clearInterval(keepAlive);
        mcpSseSessions.delete(sessionId);
        return;
      }
      res.write(': ping\n\n');
    }, 20000);
    req.on('close', () => {
      clearInterval(keepAlive);
      mcpSseSessions.delete(sessionId);
    });
  });

  app.post('/api/mcp/messages', async (req, res) => {
    if (!authorizeMcpRequest(req, res)) return;
    try {
      const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : '';
      const sseRes = mcpSseSessions.get(sessionId);
      if (!sseRes || sseRes.writableEnded || sseRes.destroyed) {
        mcpSseSessions.delete(sessionId);
        res.status(404).json({ error: 'MCP SSE session not found or closed.' });
        return;
      }
      const result = await handleMcpJsonRpc(req.body || {}, mcpDeps, 'MCP SSE Client');
      if (result && !sseRes.writableEnded && !sseRes.destroyed) {
        sseRes.write(`event: message\ndata: ${JSON.stringify(result)}\n\n`);
      }
      res.status(202).json({ accepted: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to handle MCP SSE message.' });
    }
  });

  app.get('/api/mcp/info', (_req, res) => {
    res.json({
      config: store.getMcpConfig(),
      logs: store.listMcpLogs(100),
      ...getMcpCapabilitiesMeta(),
    });
  });

  app.put('/api/mcp/config', (req, res) => {
    const body = req.body as Partial<ReturnType<LocalStore['getMcpConfig']>>;
    const saved = store.saveMcpConfig({
      enabled: body.enabled,
      requireAuth: body.requireAuth,
      permissions: body.permissions,
    });
    res.json({ config: saved });
  });

  app.post('/api/mcp/rotate-token', (_req, res) => {
    const saved = store.rotateMcpToken();
    res.json({ config: saved });
  });

  app.post('/api/mcp/test-call', async (req, res) => {
    try {
      const { toolName, args } = req.body as { toolName?: string; args?: Record<string, unknown> };
      if (!toolName) {
        res.status(400).json({ error: 'toolName is required.' });
        return;
      }
      const output = await executeMcpToolDirect(toolName, args || {}, mcpDeps, 'ServerHub Playground');
      res.json({ ok: true, output, logs: store.listMcpLogs(100) });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Execution failed',
        logs: store.listMcpLogs(100),
      });
    }
  });

  app.delete('/api/mcp/logs', (_req, res) => {
    store.clearMcpLogs();
    res.json({ ok: true, logs: [] });
  });

  app.post('/api/mcp/diagnose', async (_req, res) => {
    const started = Date.now();
    const cfg = store.getMcpConfig();
    const meta = getMcpCapabilitiesMeta();
    const checks: Array<{ id: string; label: string; ok: boolean; detail: string }> = [];

    checks.push({
      id: 'gateway-enabled',
      label: 'MCP Gateway Enabled',
      ok: cfg.enabled,
      detail: cfg.enabled ? 'Accepting HTTP JSON-RPC & SSE requests.' : 'MCP gateway is disabled in settings.',
    });

    checks.push({
      id: 'bearer-auth',
      label: 'Bearer Auth Token',
      ok: !cfg.requireAuth || Boolean(cfg.token && cfg.token.length >= 16),
      detail: cfg.requireAuth
        ? verifyMcpBearerToken(`Bearer ${cfg.token}`, cfg.token) && !verifyMcpBearerToken('Bearer invalid', cfg.token)
          ? 'Constant-time Bearer token validation passed.'
          : 'Token verification check failed.'
        : 'Auth is disabled (open local access).',
    });

    const initResp = await handleMcpJsonRpc(
      { jsonrpc: '2.0', id: 'diag-init', method: 'initialize', params: { protocolVersion: '2025-03-26', clientInfo: { name: 'SelfDiag', version: '1.0' } } },
      mcpDeps,
      'MCP Self-Diagnose'
    );
    checks.push({
      id: 'jsonrpc-init',
      label: 'JSON-RPC Initialize & Ping',
      ok: Boolean(initResp && !initResp.error && (initResp.result as { serverInfo?: unknown })?.serverInfo),
      detail: initResp && !initResp.error ? 'Protocol handshake responded with capabilities.' : 'Handshake failed.',
    });

    const listResp = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 'diag-tools', method: 'tools/list' }, mcpDeps, 'MCP Self-Diagnose');
    const listedTools = ((listResp?.result as { tools?: unknown[] } | undefined)?.tools || []).length;
    checks.push({
      id: 'tools-registry',
      label: 'Tool Registry',
      ok: meta.tools.length > 0 && !listResp?.error,
      detail: `${listedTools} of ${meta.tools.length} tools exposed under current permissions.`,
    });

    let resourceOk = 0;
    const resourceErrors: string[] = [];
    for (const r of meta.resources) {
      const rr = await handleMcpJsonRpc(
        { jsonrpc: '2.0', id: `diag-res-${r.uri}`, method: 'resources/read', params: { uri: r.uri } },
        mcpDeps,
        'MCP Self-Diagnose'
      );
      if (rr && !rr.error) resourceOk += 1;
      else resourceErrors.push(r.uri);
    }
    checks.push({
      id: 'resources-read',
      label: 'Resources Read Check',
      ok: resourceOk === meta.resources.length,
      detail: resourceOk === meta.resources.length
        ? `All ${resourceOk} resources readable.`
        : `Failed resources: ${resourceErrors.join(', ')}`,
    });

    let promptOk = 0;
    for (const p of meta.prompts) {
      const pr = await handleMcpJsonRpc(
        { jsonrpc: '2.0', id: `diag-prm-${p.name}`, method: 'prompts/get', params: { name: p.name, arguments: {} } },
        mcpDeps,
        'MCP Self-Diagnose'
      );
      if (pr && !pr.error) promptOk += 1;
    }
    checks.push({
      id: 'prompts-get',
      label: 'Prompt Templates',
      ok: promptOk === meta.prompts.length,
      detail: `${promptOk}/${meta.prompts.length} prompts resolved cleanly.`,
    });

    const servers = processManager.listServers();
    const collisions = detectPartitionCollisions(servers);
    checks.push({
      id: 'partitions-isolation',
      label: 'Service Partition Isolation',
      ok: collisions.length === 0,
      detail: collisions.length === 0
        ? `Zero Redis/DB/Qdrant partition collisions across ${servers.length} server(s).`
        : `${collisions.length} shared partition collision(s) detected.`,
    });

    const groups = store.listGroups();
    const staleRefs = groups.reduce(
      (acc, g) => acc + g.serverIds.filter((id) => !servers.some((s) => s.id === id)).length,
      0
    );
    checks.push({
      id: 'groups-integrity',
      label: 'Group Membership Integrity',
      ok: staleRefs === 0,
      detail: staleRefs === 0
        ? `${groups.length} group(s) synced with server registry.`
        : `${staleRefs} stale server reference(s) in groups.`,
    });

    res.json({
      ok: checks.every((c) => c.ok),
      durationMs: Date.now() - started,
      sseSessions: mcpSseSessions.size,
      checks,
      logs: store.listMcpLogs(100),
    });
  });

  // Measured Runtime & RustJX / Tauri Hybrid Architecture Diagnostics
  type ToolchainProbe = { id: string; available: boolean; version: string | null };
  let cachedToolchains: ToolchainProbe[] | null = null;

  async function probeToolchains(force = false): Promise<ToolchainProbe[]> {
    if (cachedToolchains && !force) return cachedToolchains;
    const targets: Array<[string, string[]]> = [
      ['node', ['--version']],
      ['npm', ['--version']],
      ['git', ['--version']],
      ['python3', ['--version']],
      ['rustc', ['--version']],
      ['cargo', ['--version']],
    ];
    const results = await Promise.all(
      targets.map(async ([bin, args]) => {
        try {
          const { stdout } = await execFileAsync(bin, args, { timeout: 1500 });
          const line = stdout.trim().split(/\r?\n/)[0] || null;
          return { id: bin, available: true, version: line };
        } catch {
          return { id: bin, available: false, version: null };
        }
      })
    );
    cachedToolchains = results;
    return results;
  }

  app.get('/api/runtime/architecture', async (req, res) => {
    try {
      const force = req.query.refresh === '1';
      const toolchains = await probeToolchains(force);
      const mem = process.memoryUsage();
      const storageStats = store.getStorageStats();
      const rustjxReady =
        fs.existsSync(path.resolve(process.cwd(), 'rustjx/Cargo.toml')) &&
        fs.existsSync(path.resolve(process.cwd(), 'rustjx/src/main.rs'));
      const tauriReady =
        fs.existsSync(path.resolve(process.cwd(), 'src-tauri/Cargo.toml')) &&
        fs.existsSync(path.resolve(process.cwd(), 'src-tauri/src/lib.rs'));

      res.json({
        activeRuntime: 'node-express-vite',
        nodeVersion: process.version,
        startupMs,
        uptimeSeconds: Math.round(process.uptime()),
        memoryRssMb: Number((mem.rss / 1048576).toFixed(1)),
        heapUsedMb: Number((mem.heapUsed / 1048576).toFixed(1)),
        sseClients: sseClients.size,
        sqlitePath: storageStats.dbPath,
        sqliteSizeBytes: storageStats.dbSizeBytes,
        toolchains,
        scaffolds: {
          rustjx: {
            present: rustjxReady,
            engines: ['v8', 'boa'],
            staticRoutes: ['/about'],
          },
          tauri: {
            present: tauriReady,
            version: 'v2',
          },
        },
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to inspect runtime architecture.' });
    }
  });

  // Frontend middleware / static production serve (skipped in headless mode or sidecar without dist)
  const distDir = path.resolve(process.cwd(), 'dist');
  const nodeEnvKey = 'NODE_ENV';
  const runtimeNodeEnv = process.env[nodeEnvKey];
  const isProd = !isHeadless && (runtimeNodeEnv === 'production' || isSidecar) && fs.existsSync(distDir);

  if (isHeadless) {
    app.get('/', (_req, res) => {
      const settings = store.getSettings();
      const tg = settings.notifications.telegram;
      const tgReady = Boolean(
        tg?.enabled && (tg.webhookUrl?.trim() || (tg.botToken?.trim() && tg.chatId?.trim()))
      );
      res.json({
        ok: true,
        mode: 'headless',
        port: PORT,
        mcpEndpoint: '/api/mcp',
        serversCount: processManager.listServers().length,
        runningCount: processManager.listServers().filter((s) => s.status === 'running').length,
        telegramEnabled: tgReady,
        webhookEnabled: Boolean(settings.integrations.webhookUrl?.trim()),
      });
    });
  } else if (isProd) {
    app.use(
      express.static(distDir, {
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else if (isSidecar) {
    app.get('/', (_req, res) => {
      res.json({ ok: true, mode: 'sidecar', port: PORT });
    });
  } else {
    const vitePkg = 'vite';
    const { createServer: createViteServer } = await import(/* @vite-ignore */ vitePkg);
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const bindHost = resolveBindHost(isSidecar || isHeadless);
  const server = app.listen(PORT, bindHost, () => {
    startupMs = Date.now() - bootStartedAt;
    if (isHeadless) {
      const settings = store.getSettings();
      const tg = settings.notifications.telegram;
      const tgReady = Boolean(
        tg?.enabled && (tg.webhookUrl?.trim() || (tg.botToken?.trim() && tg.chatId?.trim()))
      );
      const webhookReady = Boolean(settings.integrations.webhookUrl?.trim());
      const configuredCount = processManager.listServers().length;
      const baseUrl = `http://${bindHost}:${PORT}`;
      console.log(`ServerHub HEADLESS started in ${startupMs}ms (no GUI / no Vite)`);
      console.log(`  API:        ${baseUrl}/api/health`);
      console.log(`  MCP:        ${baseUrl}/api/mcp`);
      console.log(`  Servers:    ${configuredCount} configured${startAllOnBoot ? ' (--start-all)' : ''}`);
      console.log(`  Telegram:   ${tgReady ? 'ENABLED' : 'not configured (enable in Settings or SQLite)'}`);
      console.log(`  Webhook:    ${webhookReady ? 'ENABLED' : 'not configured'}`);
      console.log(`  Monitor:    ACTIVE (alerts, incidents & logs streaming to CLI)`);
      if (quietMode) {
        console.log(`  Log Level:  QUIET (warnings, errors, incidents & notify only)`);
      }
      if (!isLoopbackHost(bindHost)) {
        console.log(`  Network:    external/LAN bind enabled via SERVERHUB_HOST/--host`);
      }
      console.log('Press Ctrl+C to gracefully stop all managed servers and exit.\n');
    } else if (isLoopbackHost(bindHost)) {
      console.log(`ServerHub listening on http://${bindHost}:${PORT} (${startupMs}ms) [localhost-only]`);
    } else {
      console.log(
        `ServerHub listening on http://${bindHost}:${PORT} (${startupMs}ms) [external/LAN bind enabled via SERVERHUB_HOST/--host]`
      );
    }
  });

  if (isHeadless) {
    process.on('unhandledRejection', (reason) => {
      console.error('[HEADLESS][UNHANDLED REJECTION]', reason);
    });
    process.on('uncaughtException', (err) => {
      console.error('[HEADLESS][UNCAUGHT EXCEPTION]', err);
    });
  }

  const cleanup = async () => {
    if (isHeadless) {
      console.log('\n[SHUTDOWN] Stopping managed servers and closing SQLite store...');
    }
    clearInterval(metricsInterval);
    terminalService.closeAll();
    await processManager.shutdownAll();
    store.close();
    server.close();
    process.exit(0);
  };

  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
}

bootstrap().catch((err) => {
  console.error('[SERVERHUB][FATAL]', err);
  process.exit(1);
});
