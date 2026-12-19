import fs from 'node:fs';
import path from 'node:path';
import type {
  DoctorCheckItem,
  DoctorFixAction,
  DoctorReport,
  IncidentEvent,
  ManagedServer,
} from '../src/shared/types';
import { resolveSafeWorkspacePath } from './fileService';
import { findNextFreePort, getRepoHeadQuick } from './gitService';
import type { ProcessManager } from './processManager';
import { detectInstalledRuntimes } from './runtimeDetector';
import type { LocalStore } from './store';
import { listActivePorts } from './systemMetrics';
import { detectPartitionCollisions } from '../src/shared/partitions';

export interface DoctorDeps {
  store: LocalStore;
  processManager: ProcessManager;
  broadcastEvent?: (event: string, data: unknown) => void;
}

export async function runServerDoctor(deps: DoctorDeps): Promise<DoctorReport> {
  const checks: DoctorCheckItem[] = [];
  const servers = deps.processManager.listServers();
  const runtimes = await detectInstalledRuntimes(false);
  const runtimeById = new Map(runtimes.map((r) => [r.id, r]));
  const activePorts = await listActivePorts(
    servers.map((s) => ({ id: s.id, port: s.port, pid: s.pid }))
  );
  const envVars = deps.store.listEnvVars();
  const globalKeys = new Set(envVars.filter((v) => v.scope === 'global').map((v) => v.key));
  const usedPorts = new Set<number>(
    activePorts.map((p) => p.port).concat(servers.filter((s) => s.port).map((s) => s.port as number))
  );

  // 1. Check installed runtimes availability for configured servers
  const checkedRuntimes = new Set<string>();
  for (const srv of servers) {
    if (srv.runtime === 'custom') continue;
    const rt = runtimeById.get(srv.runtime);
    if (rt && !rt.available) {
      checks.push({
        id: `rt-missing-${srv.id}`,
        category: 'runtime',
        severity: 'critical',
        serverId: srv.id,
        serverName: srv.name,
        title: `Missing ${rt.label} binary (${rt.binary})`,
        detail: `${srv.name} targets runtime "${rt.label}", but "${rt.binary}" was not detected in PATH.`,
        recommendation: `Install ${rt.label} or update the server's runtime command.`,
        fixAction: {
          id: `nav-settings-${srv.id}`,
          label: 'Inspect Runtimes',
          actionType: 'navigate',
          targetRoute: 'settings',
        },
      });
    } else if (rt && rt.available && !checkedRuntimes.has(rt.id)) {
      checkedRuntimes.add(rt.id);
      checks.push({
        id: `rt-ok-${rt.id}`,
        category: 'runtime',
        severity: 'ok',
        serverId: null,
        serverName: null,
        title: `${rt.label} runtime ready`,
        detail: rt.version ? `${rt.binary} (${rt.version})` : `${rt.binary} detected in PATH.`,
        recommendation: 'No action needed.',
        fixAction: null,
      });
    }
  }

  // 2. Check duplicate configured ports across servers & external OS port collisions
  const portOwners = new Map<number, ManagedServer[]>();
  for (const srv of servers) {
    if (!srv.port) continue;
    const list = portOwners.get(srv.port) || [];
    list.push(srv);
    portOwners.set(srv.port, list);
  }

  for (const [port, list] of portOwners.entries()) {
    if (list.length > 1) {
      const target = list[list.length - 1];
      const nextPort = findNextFreePort(usedPorts, port + 1);
      usedPorts.add(nextPort);
      checks.push({
        id: `port-dup-${port}-${target.id}`,
        category: 'ports',
        severity: 'warning',
        serverId: target.id,
        serverName: target.name,
        title: `Duplicate port :${port} configured`,
        detail: `Servers ${list.map((s) => s.name).join(', ')} are all assigned port ${port}.`,
        recommendation: `Reassign ${target.name} to an available port (${nextPort}).`,
        fixAction: {
          id: `fix-port-${target.id}`,
          label: `Assign :${nextPort}`,
          actionType: 'assign-free-port',
          targetId: target.id,
          suggestedValue: nextPort,
        },
      });
    }
  }

  for (const srv of servers) {
    if (!srv.port) continue;
    const active = activePorts.find((p) => p.port === srv.port);
    if (active && srv.status !== 'running' && (!srv.pid || active.pid !== srv.pid)) {
      const nextPort = findNextFreePort(usedPorts, srv.port + 1);
      usedPorts.add(nextPort);
      checks.push({
        id: `port-busy-${srv.id}`,
        category: 'ports',
        severity: 'critical',
        serverId: srv.id,
        serverName: srv.name,
        title: `Port :${srv.port} already in use`,
        detail: `Port ${srv.port} is bound by "${active.processName || 'another process'}" (PID ${active.pid ?? 'unknown'}) while ${srv.name} is ${srv.status}.`,
        recommendation: `Assign ${srv.name} to free port ${nextPort} or terminate the conflicting listener.`,
        fixAction: {
          id: `fix-busy-port-${srv.id}`,
          label: `Move to :${nextPort}`,
          actionType: 'assign-free-port',
          targetId: srv.id,
          suggestedValue: nextPort,
        },
      });
    }
  }

  // 2b. Check isolated service partition collisions (Redis DB/prefix, Database name/file, Qdrant collection/storage)
  const partitionCollisions = detectPartitionCollisions(servers);
  for (const col of partitionCollisions) {
    checks.push({
      id: `partition-${col.id}`,
      category: 'environment',
      severity: col.severity,
      serverId: col.serverIds[0] || null,
      serverName: col.serverNames.join(', '),
      title: `Shared ${col.service} partition detected`,
      detail: col.message,
      recommendation: 'Auto-isolate partitions from the Servers or Groups view so each server uses its own Redis DB/prefix, database, and Qdrant collection.',
      fixAction: {
        id: `nav-partitions-${col.id}`,
        label: 'Open Servers',
        actionType: 'navigate',
        targetRoute: 'servers',
      },
    });
  }

  // 3. Per-server workspace path, dependency, .env.example, crash, and git diagnostics
  for (const srv of servers) {
    let cwdAbs: string | null = null;
    try {
      cwdAbs = resolveSafeWorkspacePath(srv.cwd || '.');
      if (!fs.existsSync(cwdAbs) || !fs.statSync(cwdAbs).isDirectory()) {
        checks.push({
          id: `dir-missing-${srv.id}`,
          category: 'dependencies',
          severity: 'critical',
          serverId: srv.id,
          serverName: srv.name,
          title: `Working directory missing (${srv.cwd})`,
          detail: `Directory "${srv.cwd}" does not exist inside the workspace.`,
          recommendation: 'Create the directory or update the server working path.',
          fixAction: {
            id: `fix-dir-${srv.id}`,
            label: 'Create Directory',
            actionType: 'create-dir',
            targetId: srv.id,
            suggestedValue: srv.cwd,
          },
        });
        cwdAbs = null;
      }
    } catch (err) {
      checks.push({
        id: `dir-invalid-${srv.id}`,
        category: 'dependencies',
        severity: 'critical',
        serverId: srv.id,
        serverName: srv.name,
        title: `Invalid working directory (${srv.cwd})`,
        detail: err instanceof Error ? err.message : 'Working directory escapes workspace root.',
        recommendation: 'Update the server cwd to a relative path inside the workspace.',
        fixAction: null,
      });
      cwdAbs = null;
    }

    if (cwdAbs) {
      // Dependency checks
      if (fs.existsSync(path.join(cwdAbs, 'package.json')) && !fs.existsSync(path.join(cwdAbs, 'node_modules'))) {
        checks.push({
          id: `deps-node-${srv.id}`,
          category: 'dependencies',
          severity: 'warning',
          serverId: srv.id,
          serverName: srv.name,
          title: `Missing node_modules in ${srv.cwd}`,
          detail: `Found package.json without an installed node_modules directory.`,
          recommendation: 'Run "npm install" inside the Terminal before starting this server.',
          fixAction: {
            id: `nav-term-${srv.id}`,
            label: 'Open Terminal',
            actionType: 'navigate',
            targetRoute: 'terminal',
          },
        });
      }

      if (
        (fs.existsSync(path.join(cwdAbs, 'requirements.txt')) ||
          fs.existsSync(path.join(cwdAbs, 'pyproject.toml'))) &&
        !fs.existsSync(path.join(cwdAbs, '.venv')) &&
        !fs.existsSync(path.join(cwdAbs, 'venv'))
      ) {
        checks.push({
          id: `deps-py-${srv.id}`,
          category: 'dependencies',
          severity: 'info',
          serverId: srv.id,
          serverName: srv.name,
          title: `No local Python virtualenv in ${srv.cwd}`,
          detail: 'Found Python project manifest without a .venv or venv folder.',
          recommendation: 'Consider creating a virtual environment if dependencies are not installed globally.',
          fixAction: null,
        });
      }

      // .env.example missing key checks
      const envExamplePath = path.join(cwdAbs, '.env.example');
      if (fs.existsSync(envExamplePath)) {
        try {
          const raw = fs.readFileSync(envExamplePath, 'utf8');
          const serverKeys = new Set(envVars.filter((v) => v.scope === srv.id).map((v) => v.key));
          const missingKeys: string[] = [];
          for (const line of raw.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) continue;
            const eq = trimmed.indexOf('=');
            if (eq === -1) continue;
            const k = trimmed.slice(0, eq).trim();
            if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && !globalKeys.has(k) && !serverKeys.has(k) && !process.env[k]) {
              missingKeys.push(k);
            }
          }
          if (missingKeys.length > 0) {
            checks.push({
              id: `env-missing-${srv.id}`,
              category: 'environment',
              severity: 'warning',
              serverId: srv.id,
              serverName: srv.name,
              title: `${missingKeys.length} unset environment variable(s)`,
              detail: `.env.example declares ${missingKeys.slice(0, 6).join(', ')}${missingKeys.length > 6 ? '...' : ''} which are not set in Environments.`,
              recommendation: 'Configure these keys in the Environments view so the server launches reliably.',
              fixAction: {
                id: `nav-env-${srv.id}`,
                label: 'Open Environments',
                actionType: 'navigate',
                targetRoute: 'environments',
              },
            });
          }
        } catch {
          // ignore unreadable .env.example
        }
      }

      // Git head check
      const head = await getRepoHeadQuick(srv.cwd);
      if (head.isRepo && head.branch === 'HEAD') {
        checks.push({
          id: `git-detached-${srv.id}`,
          category: 'git',
          severity: 'info',
          serverId: srv.id,
          serverName: srv.name,
          title: `Detached HEAD in ${srv.name}`,
          detail: `Repository at ${head.repoPath} is on detached commit ${head.shortHash || 'unknown'}.`,
          recommendation: 'Switch back to a named branch in Git Manager unless intentionally testing a rolled-back commit.',
          fixAction: {
            id: `nav-git-${srv.id}`,
            label: 'Open Git Manager',
            actionType: 'navigate',
            targetRoute: 'git',
          },
        });
      }
    }

    // Error state check
    if (srv.status === 'error') {
      checks.push({
        id: `proc-err-${srv.id}`,
        category: 'process',
        severity: 'critical',
        serverId: srv.id,
        serverName: srv.name,
        title: `${srv.name} is in error state`,
        detail: `Last exit code: ${srv.lastExitCode ?? 'unknown'}. Restart count: ${srv.restartCount}.`,
        recommendation: 'Review the Incident Timeline and restart the server once resolved.',
        fixAction: {
          id: `fix-restart-${srv.id}`,
          label: 'Restart Server',
          actionType: 'restart-server',
          targetId: srv.id,
        },
      });
    }
  }

  // Healthy baseline item if zero issues
  const critical = checks.filter((c) => c.severity === 'critical').length;
  const warning = checks.filter((c) => c.severity === 'warning').length;
  const info = checks.filter((c) => c.severity === 'info').length;
  const ok = checks.filter((c) => c.severity === 'ok').length;

  if (critical === 0 && warning === 0) {
    checks.unshift({
      id: 'doctor-all-clear',
      category: 'process',
      severity: 'ok',
      serverId: null,
      serverName: null,
      title: 'Workspace configuration healthy',
      detail: `Scanned ${servers.length} configured server(s) and ${runtimes.filter((r) => r.available).length} installed runtime(s) with zero conflicts.`,
      recommendation: 'All critical runtime, port, and directory checks passed.',
      fixAction: null,
    });
  }

  const penalty = critical * 22 + warning * 10 + info * 3;
  const score = Math.max(0, Math.min(100, 100 - penalty));

  return {
    scannedAt: new Date().toISOString(),
    score,
    summary: { critical, warning, info, ok: checks.filter((c) => c.severity === 'ok').length },
    checks,
  };
}

export async function applyDoctorFix(
  fix: DoctorFixAction,
  deps: DoctorDeps
): Promise<{ ok: boolean; message: string }> {
  if (fix.actionType === 'assign-free-port' && fix.targetId && fix.suggestedValue) {
    const existing = deps.store.listServerConfigs().find((s) => s.id === fix.targetId);
    if (!existing) return { ok: false, message: 'Server not found.' };
    const nextPort = Number(fix.suggestedValue);
    deps.store.upsertServerConfig({
      ...existing,
      port: nextPort,
      updatedAt: new Date().toISOString(),
    });
    deps.broadcastEvent?.('servers', deps.processManager.listServers());
    return { ok: true, message: `Updated ${existing.name} port to :${nextPort}.` };
  }

  if (fix.actionType === 'restart-server' && fix.targetId) {
    const res = await deps.processManager.restartServer(fix.targetId);
    deps.broadcastEvent?.('servers', deps.processManager.listServers());
    return { ok: res.ok, message: res.ok ? 'Server restart initiated.' : res.error || 'Restart failed.' };
  }

  if (fix.actionType === 'create-dir' && typeof fix.suggestedValue === 'string') {
    const abs = resolveSafeWorkspacePath(fix.suggestedValue);
    fs.mkdirSync(abs, { recursive: true });
    return { ok: true, message: `Created workspace directory ${fix.suggestedValue}.` };
  }

  return { ok: false, message: 'No automatic fix handler for this item.' };
}

export async function diagnoseIncidentWithAi(
  incidentId: string,
  deps: DoctorDeps
): Promise<{ source: 'ollama' | 'deterministic'; diagnosis: string; incident: IncidentEvent }> {
  const incident = deps.store.listIncidents(200).find((i) => i.id === incidentId);
  if (!incident) throw new Error('Incident not found.');

  const settings = deps.store.getSettings();
  const excerpt = incident.logExcerpt.join('\n');
  const lower = `${incident.title}\n${incident.summary}\n${excerpt}`.toLowerCase();

  let deterministic = 'Verify the server launch command, runtime binary availability, and working directory permissions.';
  if (lower.includes('eaddrinuse')) {
    deterministic = 'Port collision (EADDRINUSE): Another process is bound to the configured port. Use Server Doctor -> Move to free port or stop the conflicting PID in Ports.';
  } else if (lower.includes('enoent') || lower.includes('not found') || lower.includes('cannot find module')) {
    deterministic = 'Missing executable or dependency (ENOENT / MODULE_NOT_FOUND): Run dependency installation (e.g. npm install) or confirm the runtime binary path.';
  } else if (lower.includes('econnrefused')) {
    deterministic = 'Upstream dependency unreachable (ECONNREFUSED): Start prerequisite database/cache services first or verify startup dependency ordering in Groups.';
  } else if (incident.commitHash) {
    deterministic = `Crash occurred on commit ${incident.commitHash} (${incident.branch || 'unknown branch'}) with exit code ${incident.exitCode ?? 'unknown'}. Inspect recent file changes or test rolling back to the previous healthy commit.`;
  }

  if (settings.integrations.ollamaUrl) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(`${settings.integrations.ollamaUrl.replace(/\/+$/, '')}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: settings.integrations.ollamaModel || 'llama3.2',
          stream: false,
          prompt: `Diagnose this server incident in 3 concise bullet points (root cause, immediate fix, prevention):\nServer: ${incident.serverName}\nTitle: ${incident.title}\nSummary: ${incident.summary}\nCommit: ${incident.commitHash || 'N/A'}\nLogs:\n${excerpt.slice(0, 3000)}`,
        }),
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = (await res.json()) as { response?: string };
        if (data.response?.trim()) {
          return { source: 'ollama', diagnosis: data.response.trim(), incident };
        }
      }
    } catch {
      // fall back cleanly
    }
  }

  return { source: 'deterministic', diagnosis: deterministic, incident };
}
