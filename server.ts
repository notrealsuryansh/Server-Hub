import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { createServer as createViteServer } from 'vite';
import { DEFAULT_SETTINGS } from './src/shared/defaults';
import type {
  AppSettings,
  EnvVariable,
  HostMetricsSnapshot,
  ManagedServer,
  RemoteServer,
  ServerGroup,
} from './src/shared/types';
import {
  createWorkspaceDirectory,
  listWorkspaceDirectory,
  readWorkspaceFile,
  resolveSafeWorkspacePath,
  WORKSPACE_ROOT,
  writeWorkspaceFile,
} from './server/fileService';
import { batchSaveServers, discoverWorkspaceConfigs } from './server/importDiscovery';
import { analyzeLogsWithOllama, checkOllamaStatus } from './server/ollamaService';
import { orderServersByDependencies, ProcessManager } from './server/processManager';
import { probeRemoteTcp, validateRemoteHost } from './server/remoteService';
import { detectInstalledRuntimes } from './server/runtimeDetector';
import { LocalStore } from './server/store';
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

const execFileAsync = promisify(execFile);

async function bootstrap() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  const store = new LocalStore();
  const processManager = new ProcessManager(store);
  const terminalService = new TerminalService();

  // Optional session recovery if previously running servers existed
  setTimeout(() => {
    processManager.restorePreviousSession();
  }, 500);

  let latestMetrics: HostMetricsSnapshot = await collectHostMetrics();
  // Warm up second CPU sample immediately after 200ms so initial UI render has live delta
  setTimeout(async () => {
    latestMetrics = await collectHostMetrics();
    store.recordMetricPoint(latestMetrics);
  }, 250);

  let lastThresholdAlertAt = 0;

  const sseClients = new Set<express.Response>();
  function broadcastEvent(event: string, data: unknown) {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) {
      res.write(payload);
    }
  }

  processManager.onLog((entry) => broadcastEvent('log', entry));
  processManager.onStateChange(() => broadcastEvent('servers', processManager.listServers()));

  // Background host metrics & threshold monitor
  const metricsInterval = setInterval(async () => {
    try {
      latestMetrics = await collectHostMetrics();
      store.recordMetricPoint(latestMetrics);

      const managedPidMap = processManager.getManagedPidMap();
      if (managedPidMap.size > 0) {
        const procs = await listOsProcesses(managedPidMap);
        processManager.syncProcessTelemetry(procs);
      }

      const settings = store.getSettings();
      if (settings.notifications.thresholdAlerts) {
        const now = Date.now();
        const cooldownMs = (settings.notifications.cooldownSeconds || 60) * 1000;
        if (now - lastThresholdAlertAt >= cooldownMs) {
          if (latestMetrics.cpuPercent >= settings.metrics.cpuWarningThreshold) {
            lastThresholdAlertAt = now;
            store.addAlert({
              id: crypto.randomUUID(),
              severity: 'warning',
              source: 'Host System',
              title: 'High host CPU utilization',
              message: `CPU usage reached ${latestMetrics.cpuPercent}% (threshold ${settings.metrics.cpuWarningThreshold}%).`,
              createdAt: new Date().toISOString(),
              acknowledged: false,
            });
            broadcastEvent('alerts', store.listAlerts());
          } else if (latestMetrics.ramPercent >= settings.metrics.ramWarningThreshold) {
            lastThresholdAlertAt = now;
            store.addAlert({
              id: crypto.randomUUID(),
              severity: 'warning',
              source: 'Host System',
              title: 'High host memory utilization',
              message: `Memory usage reached ${latestMetrics.ramPercent}% (threshold ${settings.metrics.ramWarningThreshold}%).`,
              createdAt: new Date().toISOString(),
              acknowledged: false,
            });
            broadcastEvent('alerts', store.listAlerts());
          }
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
    const body = req.body as Partial<ManagedServer>;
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

    const port = body.port !== null && body.port !== undefined && String(body.port) !== '' ? Number(body.port) : null;
    if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535)) {
      res.status(400).json({ error: 'Port must be between 1 and 65535.' });
      return;
    }

    const now = new Date().toISOString();
    const id = body.id && typeof body.id === 'string' ? body.id : crypto.randomUUID();
    const settings = store.getSettings();

    store.upsertServerConfig({
      id,
      name,
      runtime: body.runtime || 'custom',
      command,
      cwd,
      port,
      groupId: body.groupId || null,
      autoRestart: body.autoRestart ?? settings.processManagement.defaultAutoRestart,
      ramLimitMb: Number(body.ramLimitMb) || 1024,
      createdAt: body.createdAt || now,
      updatedAt: now,
    });

    store.addActivity({
      id: crypto.randomUUID(),
      type: 'config',
      title: `Configured ${name}`,
      detail: `${command} (${cwd})`,
      timestamp: now,
    });

    const servers = processManager.listServers();
    broadcastEvent('servers', servers);
    res.status(201).json({ server: servers.find((s) => s.id === id), servers });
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
      };
      const result = batchSaveServers(
        {
          servers: body.servers || [],
          groupId: body.groupId,
          groupName: body.groupName,
          groupDescription: body.groupDescription,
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
    const updated = {
      ...existing,
      name: body.name !== undefined ? String(body.name).trim() || existing.name : existing.name,
      runtime: body.runtime ?? existing.runtime,
      command: body.command !== undefined ? String(body.command).trim() || existing.command : existing.command,
      cwd: body.cwd !== undefined ? String(body.cwd).trim() || '.' : existing.cwd,
      port: body.port !== undefined ? (body.port === null ? null : Number(body.port)) : existing.port,
      groupId: body.groupId !== undefined ? body.groupId : existing.groupId,
      autoRestart: body.autoRestart !== undefined ? Boolean(body.autoRestart) : existing.autoRestart,
      ramLimitMb: body.ramLimitMb !== undefined ? Number(body.ramLimitMb) || existing.ramLimitMb : existing.ramLimitMb,
      updatedAt: new Date().toISOString(),
    };
    store.upsertServerConfig(updated);
    const servers = processManager.listServers();
    broadcastEvent('servers', servers);
    res.json({ server: servers.find((s) => s.id === id), servers });
  });

  app.delete('/api/servers/:id', async (req, res) => {
    await processManager.deleteServer(req.params.id);
    const servers = processManager.listServers();
    broadcastEvent('servers', servers);
    res.json({ ok: true, servers });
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
    const result = await processManager.stopServer(req.params.id);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, servers: processManager.listServers() });
  });

  app.post('/api/servers/:id/restart', async (req, res) => {
    const result = await processManager.restartServer(req.params.id);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, servers: processManager.listServers() });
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
    const result = await processManager.checkServerHealth(req.params.id);
    if (!result.ok) {
      res.status(404).json({ error: result.detail });
      return;
    }
    res.json(result);
  });

  app.get('/api/runtimes', async (req, res) => {
    const force = req.query.refresh === '1';
    const runtimes = await detectInstalledRuntimes(force);
    res.json({ runtimes });
  });

  app.get('/api/ai/ollama/status', async (_req, res) => {
    const settings = store.getSettings();
    const status = await checkOllamaStatus(settings.integrations.ollamaUrl);
    res.json(status);
  });

  app.post('/api/ai/ollama/analyze', async (req, res) => {
    const settings = store.getSettings();
    const { serverId = 'all', mode = 'errors', model } = req.body as {
      serverId?: string;
      mode?: 'errors' | 'stacktrace' | 'summary';
      model?: string;
    };
    const logs = processManager.getLogs({ serverId, limit: 200 });
    const result = await analyzeLogsWithOllama({
      ollamaUrl: settings.integrations.ollamaUrl,
      model: model || settings.integrations.ollamaModel,
      mode,
      logs,
    });
    res.json(result);
  });

  app.get('/api/git/status', async (_req, res) => {
    try {
      const { stdout } = await execFileAsync('git', ['status', '--short', '--branch'], {
        cwd: WORKSPACE_ROOT,
        timeout: 2000,
      });
      const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
      const branchLine = lines[0]?.startsWith('## ') ? lines[0].slice(3) : 'unknown';
      res.json({ available: true, branch: branchLine, changes: lines.slice(1) });
    } catch {
      res.json({ available: false, branch: null, changes: [] });
    }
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
    const group: ServerGroup = {
      id: body.id || crypto.randomUUID(),
      name,
      description: String(body.description || '').trim(),
      rootPath: String(body.rootPath || '.').trim() || '.',
      serverIds: Array.isArray(body.serverIds) ? body.serverIds : [],
      dependencies: Array.isArray(body.dependencies) ? body.dependencies : [],
      createdAt: body.createdAt || new Date().toISOString(),
    };
    store.upsertGroup(group);
    res.status(201).json({ group, groups: store.listGroups() });
  });

  app.delete('/api/groups/:id', (req, res) => {
    store.deleteGroup(req.params.id);
    res.json({ ok: true, groups: store.listGroups() });
  });

  app.post('/api/groups/:id/action', async (req, res) => {
    const group = store.listGroups().find((g) => g.id === req.params.id);
    if (!group) {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }
    const action = req.body?.action as 'start' | 'stop' | 'restart';
    const rawMembers = processManager
      .listServers()
      .filter((s) => s.groupId === group.id || group.serverIds.includes(s.id));

    const settings = store.getSettings();
    const members = settings.processManagement.respectDependencies
      ? orderServersByDependencies(rawMembers, group.dependencies, action === 'stop')
      : rawMembers;

    for (const s of members) {
      if (action === 'start') processManager.startServer(s.id);
      else if (action === 'stop') await processManager.stopServer(s.id);
      else if (action === 'restart') await processManager.restartServer(s.id);
    }
    res.json({ ok: true, servers: processManager.listServers() });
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

  // Processes & Ports
  app.get('/api/processes', async (_req, res) => {
    const processes = await listOsProcesses(processManager.getManagedPidMap());
    res.json({ processes });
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
    const session = terminalService.createSession(title);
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
    const unsub = terminalService.subscribe(id, (chunk) => {
      res.write(`event: data\ndata: ${JSON.stringify(chunk)}\n\n`);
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

  app.delete('/api/terminal/sessions/:id', (req, res) => {
    terminalService.closeSession(req.params.id);
    res.json({ ok: true });
  });

  // Remote Servers
  app.get('/api/remotes', (_req, res) => {
    res.json({ remotes: store.listRemotes() });
  });

  app.post('/api/remotes', async (req, res) => {
    const body = req.body as Partial<RemoteServer>;
    const name = String(body.name || '').trim();
    const host = String(body.host || '').trim();
    const port = Number(body.port) || 22;
    const valid = validateRemoteHost(host, port);
    if (!name || !valid.ok) {
      res.status(400).json({ error: !name ? 'Remote name is required.' : valid.error });
      return;
    }

    const probe = await probeRemoteTcp(host, port, store.getSettings().remoteAccess.timeoutMs);
    const remote: RemoteServer = {
      id: body.id || crypto.randomUUID(),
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
    };
    store.upsertRemote(remote);
    res.status(201).json({ remote, remotes: store.listRemotes() });
  });

  app.post('/api/remotes/:id/probe', async (req, res) => {
    const remote = store.listRemotes().find((r) => r.id === req.params.id);
    if (!remote) {
      res.status(404).json({ error: 'Remote server not found.' });
      return;
    }
    const probe = await probeRemoteTcp(remote.host, remote.port, store.getSettings().remoteAccess.timeoutMs);
    const updated: RemoteServer = {
      ...remote,
      status: probe.status,
      latencyMs: probe.latencyMs,
      lastCheckedAt: new Date().toISOString(),
    };
    store.upsertRemote(updated);
    res.json({ remote: updated, error: probe.error, remotes: store.listRemotes() });
  });

  app.delete('/api/remotes/:id', (req, res) => {
    store.deleteRemote(req.params.id);
    res.json({ ok: true, remotes: store.listRemotes() });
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
      res.write(': ping\n\n');
    }, 20000);
    req.on('close', () => {
      clearInterval(keepAlive);
      mcpSseSessions.delete(sessionId);
    });
  });

  app.post('/api/mcp/messages', async (req, res) => {
    if (!authorizeMcpRequest(req, res)) return;
    const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : '';
    const sseRes = mcpSseSessions.get(sessionId);
    if (!sseRes) {
      res.status(404).json({ error: 'MCP SSE session not found or closed.' });
      return;
    }
    const result = await handleMcpJsonRpc(req.body || {}, mcpDeps, 'MCP SSE Client');
    if (result) {
      sseRes.write(`event: message\ndata: ${JSON.stringify(result)}\n\n`);
    }
    res.status(202).json({ accepted: true });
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

  // Frontend middleware / static production serve
  const distDir = path.resolve(process.cwd(), 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (isProd) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const PORT = Number(process.env.PORT) || 3000;
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`ServerHub listening on http://0.0.0.0:${PORT}`);
  });

  const cleanup = async () => {
    clearInterval(metricsInterval);
    terminalService.closeAll();
    await processManager.shutdownAll();
    server.close();
    process.exit(0);
  };

  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
}

bootstrap();
