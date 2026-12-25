import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import type {
  ActivityItem,
  AlertItem,
  IncidentEvent,
  LogEntry,
  LogLevel,
  ManagedServer,
  ProcessInfo,
  ServerDependency,
} from '../src/shared/types';
import { dispatchAlertNotification } from './alertNotifier';
import { resolveSafeWorkspacePath } from './fileService';
import { getRepoHeadQuick } from './gitService';
import type { LocalStore } from './store';
import { buildPartitionEnvVars, getRequiredPartitionDirs } from '../src/shared/partitions';

// Matches CSI, OSC and other ANSI escape sequences emitted by colored CLI output.
const ANSI_ESCAPE_RE =
  /[\u001B\u009B][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[-a-zA-Z\d/#&.:=?%@~_]*)*)?\u0007)|(?:(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g;

export function orderServersByDependencies(
  members: ManagedServer[],
  dependencies: ServerDependency[],
  reverse = false
): ManagedServer[] {
  const byId = new Map(members.map((m) => [m.id, m]));
  const depMap = new Map<string, string[]>();
  for (const d of dependencies || []) {
    depMap.set(
      d.serverId,
      (d.dependsOn || []).filter((depId) => byId.has(depId) && depId !== d.serverId)
    );
  }

  const visited = new Set<string>();
  const visiting = new Set<string>();
  const ordered: ManagedServer[] = [];

  const visit = (id: string) => {
    if (visited.has(id) || visiting.has(id)) return;
    visiting.add(id);
    const deps = depMap.get(id) || [];
    for (const depId of deps) {
      visit(depId);
    }
    visiting.delete(id);
    visited.add(id);
    const srv = byId.get(id);
    if (srv) ordered.push(srv);
  };

  for (const m of members) visit(m.id);
  return reverse ? [...ordered].reverse() : ordered;
}

interface RuntimeState {
  status: ManagedServer['status'];
  pid: number | null;
  startedAt: string | null;
  cpuPercent: number;
  ramMb: number;
  restartCount: number;
  lastExitCode: number | null;
  child: ChildProcess | null;
  stopping: boolean;
  commitHash: string | null;
  branch: string | null;
  usedShellGroup?: boolean;
}

const WINDOWS_SHELL_SHIMS = new Set([
  'npm',
  'npx',
  'pnpm',
  'yarn',
  'bun',
  'bunx',
  'tsc',
  'tsx',
  'vite',
  'next',
  'nuxt',
  'astro',
  'ng',
  'turbo',
  'eslint',
  'prettier',
  'pip',
  'pip3',
  'uvicorn',
  'gunicorn',
  'poetry',
  'flask',
  'pytest',
  'bundle',
  'rails',
]);

function commandNeedsShell(commandLine: string, firstToken: string): boolean {
  if (/&&|\|\||[|;<>`]|\$\(/.test(commandLine)) return true;
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(commandLine.trim())) return true;
  if (process.platform === 'win32') {
    const base = firstToken.replace(/^.*[\\/]/, '').toLowerCase();
    if (base.endsWith('.cmd') || base.endsWith('.bat') || WINDOWS_SHELL_SHIMS.has(base)) {
      return true;
    }
  }
  return false;
}

function buildErrorHint(message: string, bin: string, port: number | null): string | null {
  if (/ENOENT/i.test(message)) {
    if (bin === 'python3') return 'Hint: "python3" was not found on PATH. Try "python" or install Python 3.';
    if (bin === 'python') return 'Hint: "python" was not found on PATH. Try "python3" or install Python 3.';
    return `Hint: "${bin}" was not found on PATH. Verify it is installed or use the full executable path.`;
  }
  if (/EADDRINUSE/i.test(message)) {
    return `Hint: Port${port ? ` ${port}` : ''} is already in use. Stop the conflicting process or assign a free port.`;
  }
  return null;
}

function terminateProcessTree(child: ChildProcess, signal: NodeJS.Signals, usedShellGroup = false) {
  const pid = child.pid;
  if (!pid) return;
  if (process.platform === 'win32') {
    const args = signal === 'SIGKILL' ? ['/pid', String(pid), '/T', '/F'] : ['/pid', String(pid), '/T'];
    try {
      const killer = spawn('taskkill', args, { stdio: 'ignore', windowsHide: true });
      killer.unref();
      if (signal === 'SIGKILL') {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
      return;
    } catch {
      // Fallback to direct kill below
    }
  } else if (usedShellGroup) {
    try {
      process.kill(-pid, signal);
      return;
    } catch {
      // Fallback to direct kill below
    }
  }
  child.kill(signal);
}

export type LogListener = (entry: LogEntry) => void;
export type StateListener = () => void;
export type IncidentListener = (incident: IncidentEvent) => void;

export function tokenizeCommand(commandLine: string): string[] {
  const args: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let escape = false;

  for (let i = 0; i < commandLine.length; i += 1) {
    const ch = commandLine[i];
    if (escape) {
      current += ch;
      escape = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escape = true;
      continue;
    }
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        args.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) {
    args.push(current);
  }
  return args;
}

function inferLogLevel(line: string, isStderr: boolean): LogLevel {
  const upper = line.toUpperCase();
  if (upper.includes('ERROR') || upper.includes('FATAL') || upper.includes('EXCEPTION') || upper.includes('ECONNREFUSED')) {
    return 'ERROR';
  }
  if (upper.includes('WARN') || upper.includes('DEPRECATED')) {
    return 'WARN';
  }
  if (upper.includes('DEBUG') || upper.includes('TRACE')) {
    return 'DEBUG';
  }
  return isStderr ? 'WARN' : 'INFO';
}

export class ProcessManager {
  private store: LocalStore;
  private runtimes = new Map<string, RuntimeState>();
  private logs: LogEntry[] = [];
  private seqCounter = 1;
  private logListeners = new Set<LogListener>();
  private stateListeners = new Set<StateListener>();
  private incidentListeners = new Set<IncidentListener>();
  private shuttingDown = false;

  constructor(store: LocalStore) {
    this.store = store;
  }

  onLog(fn: LogListener): () => void {
    this.logListeners.add(fn);
    return () => this.logListeners.delete(fn);
  }

  onStateChange(fn: StateListener): () => void {
    this.stateListeners.add(fn);
    return () => this.stateListeners.delete(fn);
  }

  onIncident(fn: IncidentListener): () => void {
    this.incidentListeners.add(fn);
    return () => this.incidentListeners.delete(fn);
  }

  private notifyState() {
    if (!this.shuttingDown) {
      const runningIds = Array.from(this.runtimes.entries())
        .filter(([, st]) => st.status === 'running')
        .map(([id]) => id);
      this.store.saveLastSessionServerIds(runningIds);
    }
    for (const fn of this.stateListeners) {
      fn();
    }
  }

  private redactMessage(message: string): string {
    let out = message.replace(ANSI_ESCAPE_RE, '');
    const settings = this.store.getSettings();
    if (!settings.logs.redactSecrets) return out;
    const secrets = this.store
      .listEnvVars()
      .filter((v) => v.isSecret && v.value && v.value.length >= 4)
      .map((v) => v.value);
    for (const secret of secrets) {
      out = out.split(secret).join('••••••••');
    }
    return out;
  }

  appendLog(
    serverId: string,
    serverName: string,
    runtime: LogEntry['runtime'],
    level: LogLevel,
    message: string,
    source: 'server' | 'system' = 'server'
  ) {
    const settings = this.store.getSettings();
    const maxLines = Math.max(200, settings.logs.maxBufferLines || 2000);
    const st = this.runtimes.get(serverId);
    const stampCommit = settings.git?.stampLogsWithCommit ?? true;
    const entry: LogEntry = {
      id: crypto.randomUUID(),
      seq: this.seqCounter++,
      timestamp: new Date().toISOString(),
      serverId,
      serverName,
      runtime,
      level,
      message: this.redactMessage(message),
      source,
      commitHash: stampCommit ? (st?.commitHash ?? null) : null,
      branch: stampCommit ? (st?.branch ?? null) : null,
    };
    this.logs.push(entry);
    if (this.logs.length > maxLines) {
      this.logs.splice(0, this.logs.length - maxLines);
    }
    for (const fn of this.logListeners) {
      fn(entry);
    }
  }

  getLogs(filter?: { serverId?: string; limit?: number }): LogEntry[] {
    let items = this.logs;
    if (filter?.serverId && filter.serverId !== 'all') {
      items = items.filter((l) => l.serverId === filter.serverId);
    }
    const limit = filter?.limit ?? 500;
    return items.slice(-limit);
  }

  clearLogs(serverId?: string) {
    if (!serverId || serverId === 'all') {
      this.logs = [];
    } else {
      this.logs = this.logs.filter((l) => l.serverId !== serverId);
    }
  }

  getManagedPidMap(): Map<number, string> {
    const map = new Map<number, string>();
    for (const [id, st] of this.runtimes.entries()) {
      if (st.pid && st.status === 'running') {
        map.set(st.pid, id);
      }
    }
    return map;
  }

  syncProcessTelemetry(processes: ProcessInfo[]) {
    const byPid = new Map<number, ProcessInfo>();
    for (const p of processes) {
      byPid.set(p.pid, p);
    }
    let changed = false;
    for (const st of this.runtimes.values()) {
      if (st.pid && st.status === 'running') {
        const p = byPid.get(st.pid);
        if (p) {
          if (p.cpuPercent !== null && st.cpuPercent !== p.cpuPercent) {
            st.cpuPercent = p.cpuPercent;
            changed = true;
          }
          if (p.ramMb !== null && st.ramMb !== p.ramMb) {
            st.ramMb = p.ramMb;
            changed = true;
          }
        }
      }
    }
    if (changed) {
      this.notifyState();
    }
  }

  listServers(): ManagedServer[] {
    const configs = this.store.listServerConfigs();
    const now = Date.now();
    return configs.map((cfg) => {
      const st = this.runtimes.get(cfg.id);
      const uptimeSeconds =
        st && st.status === 'running' && st.startedAt
          ? Math.max(0, Math.floor((now - new Date(st.startedAt).getTime()) / 1000))
          : 0;
      return {
        ...cfg,
        status: st?.status ?? 'stopped',
        pid: st?.pid ?? null,
        startedAt: st?.startedAt ?? null,
        cpuPercent: st?.cpuPercent ?? 0,
        ramMb: st?.ramMb ?? 0,
        uptimeSeconds,
        restartCount: st?.restartCount ?? 0,
        lastExitCode: st?.lastExitCode ?? null,
      };
    });
  }

  private recordActivity(type: ActivityItem['type'], title: string, detail: string) {
    this.store.addActivity({
      id: crypto.randomUUID(),
      type,
      title,
      detail,
      timestamp: new Date().toISOString(),
    });
  }

  private emitAlert(
    severity: AlertItem['severity'],
    source: string,
    title: string,
    message: string,
    kind: 'crash' | 'threshold' | 'auto-heal' | 'info' = 'crash'
  ) {
    this.store.addAlert({
      id: crypto.randomUUID(),
      severity,
      source,
      title,
      message,
      createdAt: new Date().toISOString(),
      acknowledged: false,
    });
    const settings = this.store.getSettings();
    void dispatchAlertNotification(settings, {
      kind,
      severity,
      source,
      title,
      message,
    });
  }

  private recordIncident(params: {
    serverId: string | null;
    serverName: string;
    severity: IncidentEvent['severity'];
    type: IncidentEvent['type'];
    title: string;
    summary: string;
    exitCode?: number | null;
    commitHash?: string | null;
    branch?: string | null;
    cpuPercent?: number | null;
    ramMb?: number | null;
  }) {
    const recentLogs = params.serverId
      ? this.getLogs({ serverId: params.serverId, limit: 8 }).map((l) => `[${l.level}] ${l.message}`)
      : [];
    const inc: IncidentEvent = {
      id: crypto.randomUUID(),
      serverId: params.serverId,
      serverName: params.serverName,
      severity: params.severity,
      type: params.type,
      title: params.title,
      summary: params.summary,
      exitCode: params.exitCode ?? null,
      commitHash: params.commitHash ?? null,
      branch: params.branch ?? null,
      cpuPercent: params.cpuPercent ?? null,
      ramMb: params.ramMb ?? null,
      logExcerpt: recentLogs,
      createdAt: new Date().toISOString(),
      resolved: false,
    };
    this.store.addIncident(inc);
    for (const fn of this.incidentListeners) {
      fn(inc);
    }
  }

  startServer(id: string): { ok: boolean; error?: string } {
    const cfg = this.store.listServerConfigs().find((s) => s.id === id);
    if (!cfg) {
      return { ok: false, error: 'Server configuration not found.' };
    }
    const existing = this.runtimes.get(id);
    if (existing && existing.status === 'running' && existing.child) {
      return { ok: true };
    }

    const failStart = (message: string) => {
      const prev = this.runtimes.get(id);
      this.runtimes.set(id, {
        status: 'error',
        pid: null,
        startedAt: null,
        cpuPercent: 0,
        ramMb: 0,
        restartCount: prev?.restartCount ?? 0,
        lastExitCode: 1,
        child: null,
        stopping: false,
        commitHash: prev?.commitHash ?? null,
        branch: prev?.branch ?? null,
      });
      this.appendLog(id, cfg.name, cfg.runtime, 'ERROR', message, 'system');
      this.recordActivity('error', `${cfg.name} failed to start`, message);
      this.notifyState();
      return { ok: false, error: message };
    };

    let safeCwd: string;
    try {
      safeCwd = resolveSafeWorkspacePath(cfg.cwd || '.');
      if (!fs.existsSync(safeCwd) || !fs.statSync(safeCwd).isDirectory()) {
        return failStart(`Working directory does not exist inside workspace: ${cfg.cwd}`);
      }
    } catch (err) {
      return failStart(err instanceof Error ? err.message : 'Invalid working directory.');
    }

    const trimmedCommand = cfg.command.trim();
    const tokens = tokenizeCommand(trimmedCommand);
    if (tokens.length === 0) {
      return failStart('Launch command cannot be empty.');
    }

    const [bin, ...args] = tokens;
    const useShell = commandNeedsShell(trimmedCommand, bin);
    const useShellGroup = useShell && process.platform !== 'win32';
    const globalEnvs = this.store.listEnvVars('global');
    const serverEnvs = this.store.listEnvVars(id);
    const mergedEnv: Record<string, string | undefined> = { ...process.env };
    // Never leak ServerHub's own listening port into isolated child processes
    delete mergedEnv.SERVERHUB_PORT;
    delete mergedEnv.PORT;

    for (const ev of globalEnvs) mergedEnv[ev.key] = ev.value;

    // Auto-provision isolated partition directories safely inside workspace
    const partitionDirs = getRequiredPartitionDirs(cfg);
    for (const relDir of partitionDirs) {
      try {
        const absDir = resolveSafeWorkspacePath(relDir);
        if (!fs.existsSync(absDir)) {
          fs.mkdirSync(absDir, { recursive: true });
        }
      } catch (err) {
        this.appendLog(
          id,
          cfg.name,
          cfg.runtime,
          'WARN',
          `Skipped invalid partition directory "${relDir}": ${err instanceof Error ? err.message : 'path rejected'}`,
          'system'
        );
      }
    }

    // Inject per-server isolated Redis / Database / Qdrant / custom partition env vars
    const partitionEnv = buildPartitionEnvVars(cfg);
    for (const [k, v] of Object.entries(partitionEnv)) {
      mergedEnv[k] = v;
    }

    // Server-specific port takes precedence over global PORT so servers never collide
    if (cfg.port) {
      mergedEnv.PORT = String(cfg.port);
    }

    // Explicit per-server env vars have highest precedence
    for (const ev of serverEnvs) mergedEnv[ev.key] = ev.value;

    try {
      const child = useShell
        ? spawn(trimmedCommand, {
            cwd: safeCwd,
            env: mergedEnv as NodeJS.ProcessEnv,
            shell: true,
            detached: useShellGroup,
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
          })
        : spawn(bin, args, {
            cwd: safeCwd,
            env: mergedEnv as NodeJS.ProcessEnv,
            shell: false,
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
          });

      const state: RuntimeState = {
        status: 'running',
        pid: child.pid ?? null,
        startedAt: new Date().toISOString(),
        cpuPercent: 0,
        ramMb: 0,
        restartCount: existing?.restartCount ?? 0,
        lastExitCode: null,
        child,
        stopping: false,
        commitHash: existing?.commitHash ?? null,
        branch: existing?.branch ?? null,
        usedShellGroup: useShellGroup,
      };
      this.runtimes.set(id, state);

      void getRepoHeadQuick(cfg.cwd)
        .then((head) => {
          if (head.isRepo) {
            state.commitHash = head.shortHash;
            state.branch = head.branch;
          }
        })
        .catch(() => {
          // Non-fatal metadata enrichment; ignore git lookup errors
        });

      this.appendLog(
        id,
        cfg.name,
        cfg.runtime,
        'INFO',
        `Started process (PID ${child.pid ?? 'unknown'}${useShell ? ', shell' : ''}): ${cfg.command}`,
        'system'
      );
      this.recordActivity('start', `${cfg.name} started`, `PID ${child.pid ?? '—'} · ${cfg.command}`);
      this.notifyState();

      let stdoutRemainder = '';
      let stderrRemainder = '';
      const handleChunk = (chunk: Buffer, isStderr: boolean) => {
        const prev = isStderr ? stderrRemainder : stdoutRemainder;
        const combined = prev + chunk.toString('utf8');
        const parts = combined.split(/\r?\n/);
        const tail = parts.pop() ?? '';
        if (isStderr) stderrRemainder = tail;
        else stdoutRemainder = tail;
        for (const line of parts) {
          if (!line.trim()) continue;
          this.appendLog(id, cfg.name, cfg.runtime, inferLogLevel(line, isStderr), line, 'server');
          const hint = buildErrorHint(line, bin, cfg.port ?? null);
          if (hint && /EADDRINUSE/i.test(line)) {
            this.appendLog(id, cfg.name, cfg.runtime, 'WARN', hint, 'system');
          }
        }
      };
      const flushRemainders = () => {
        if (stdoutRemainder.trim()) {
          this.appendLog(id, cfg.name, cfg.runtime, inferLogLevel(stdoutRemainder, false), stdoutRemainder, 'server');
        }
        if (stderrRemainder.trim()) {
          this.appendLog(id, cfg.name, cfg.runtime, inferLogLevel(stderrRemainder, true), stderrRemainder, 'server');
        }
        stdoutRemainder = '';
        stderrRemainder = '';
      };

      child.stdout?.on('data', (d: Buffer) => handleChunk(d, false));
      child.stderr?.on('data', (d: Buffer) => handleChunk(d, true));

      let finalized = false;
      let exitFallbackTimer: ReturnType<typeof setTimeout> | null = null;

      child.on('error', (err) => {
        if (finalized) return;
        finalized = true;
        if (exitFallbackTimer) clearTimeout(exitFallbackTimer);
        flushRemainders();
        state.status = 'error';
        state.pid = null;
        state.child = null;
        this.appendLog(id, cfg.name, cfg.runtime, 'ERROR', `Failed to launch: ${err.message}`, 'system');
        const hint = buildErrorHint(err.message, bin, cfg.port ?? null);
        if (hint) {
          this.appendLog(id, cfg.name, cfg.runtime, 'WARN', hint, 'system');
        }
        this.emitAlert('critical', cfg.name, 'Process launch failure', err.message);
        this.recordIncident({
          serverId: id,
          serverName: cfg.name,
          severity: 'critical',
          type: 'launch-error',
          title: `${cfg.name} failed to launch`,
          summary: err.message,
          exitCode: 1,
          commitHash: state.commitHash,
          branch: state.branch,
          cpuPercent: state.cpuPercent,
          ramMb: state.ramMb,
        });
        this.recordActivity('error', `${cfg.name} failed to start`, err.message);
        this.notifyState();
      });

      const finalizeExit = (code: number | null, signal: NodeJS.Signals | null) => {
        if (finalized) return;
        finalized = true;
        if (exitFallbackTimer) {
          clearTimeout(exitFallbackTimer);
          exitFallbackTimer = null;
        }
        flushRemainders();
        const wasStopping = state.stopping;
        state.pid = null;
        state.child = null;
        state.cpuPercent = 0;
        state.ramMb = 0;
        state.lastExitCode = code;

        if (wasStopping || code === 0) {
          state.status = 'stopped';
          this.appendLog(
            id,
            cfg.name,
            cfg.runtime,
            'INFO',
            `Process exited cleanly (code ${code ?? 0}${signal ? `, signal ${signal}` : ''})`,
            'system'
          );
          this.recordActivity('stop', `${cfg.name} stopped`, `Exit code ${code ?? 0}`);
          this.notifyState();
          return;
        }

        state.status = 'error';
        this.appendLog(
          id,
          cfg.name,
          cfg.runtime,
          'ERROR',
          `Process exited unexpectedly (code ${code ?? 'null'}${signal ? `, signal ${signal}` : ''})`,
          'system'
        );

        const settings = this.store.getSettings();
        if (settings.notifications.crashAlerts) {
          this.emitAlert(
            'critical',
            cfg.name,
            'Unexpected server exit',
            `${cfg.name} terminated with exit code ${code ?? 'null'}.`,
            'crash'
          );
        }
        this.recordIncident({
          serverId: id,
          serverName: cfg.name,
          severity: 'critical',
          type: 'crash',
          title: `${cfg.name} exited unexpectedly (code ${code ?? 'null'})`,
          summary: signal ? `Terminated by signal ${signal}` : `Non-zero process exit (${code ?? 'null'})`,
          exitCode: code,
          commitHash: state.commitHash,
          branch: state.branch,
          cpuPercent: state.cpuPercent,
          ramMb: state.ramMb,
        });
        this.recordActivity('error', `${cfg.name} crashed`, `Exit code ${code ?? 'null'}`);
        this.notifyState();

        // Evaluate custom auto-heal crash rules
        const now = Date.now();
        let rulesUpdated = false;
        let forceRestartByRule = false;
        const nextRules = (settings.autoHealRules || []).map((rule) => {
          if (!rule.enabled || rule.trigger !== 'crash') return rule;
          if (rule.serverId !== 'all' && rule.serverId !== id) return rule;
          const lastAt = rule.lastTriggeredAt ? Date.parse(rule.lastTriggeredAt) : 0;
          if (now - lastAt < Math.max(5, rule.cooldownSeconds || 30) * 1000) return rule;

          rulesUpdated = true;
          this.appendLog(
            id,
            cfg.name,
            cfg.runtime,
            'WARN',
            `Auto-Heal rule "${rule.name}" matched crash trigger -> ${rule.action}`,
            'system'
          );
          this.recordActivity('alert', `Auto-Heal: ${rule.name}`, `${cfg.name} · ${rule.action}`);
          if (rule.notifyTelegram && settings.notifications.telegram?.enabled) {
            void dispatchAlertNotification(settings, {
              kind: 'auto-heal',
              severity: 'warning',
              source: cfg.name,
              title: `Auto-Heal Rule Triggered: ${rule.name}`,
              message: `${cfg.name} crashed (exit ${code ?? 'null'}). Executing action: ${rule.action}.`,
            });
          }
          if (rule.action === 'restart-server') {
            forceRestartByRule = true;
          }
          return {
            ...rule,
            lastTriggeredAt: new Date(now).toISOString(),
            triggerCount: (rule.triggerCount || 0) + 1,
          };
        });
        if (rulesUpdated) {
          this.store.saveSettings({ ...settings, autoHealRules: nextRules });
        }

        if ((cfg.autoRestart || forceRestartByRule) && state.restartCount < settings.processManagement.maxRestartRetries) {
          state.restartCount += 1;
          this.appendLog(
            id,
            cfg.name,
            cfg.runtime,
            'WARN',
            `Auto-restarting (${state.restartCount}/${settings.processManagement.maxRestartRetries})...`,
            'system'
          );
          const delayMs = Math.max(200, settings.processManagement.restartDelayMs || 1200);
          setTimeout(() => {
            const latestCfg = this.store.listServerConfigs().find((s) => s.id === id);
            if (latestCfg && !this.runtimes.get(id)?.stopping) {
              this.startServer(id);
            }
          }, delayMs);
        }
      };

      // Wait briefly for stdio streams to finish draining on 'close' so final crash tracebacks are never lost.
      child.once('exit', (code, signal) => {
        if (finalized) return;
        exitFallbackTimer = setTimeout(() => finalizeExit(code, signal), 200);
      });
      child.once('close', (code, signal) => {
        finalizeExit(code, signal);
      });

      return { ok: true };
    } catch (err) {
      return failStart(err instanceof Error ? err.message : 'Failed to spawn process.');
    }
  }

  async stopServer(id: string): Promise<{ ok: boolean; error?: string }> {
    const cfg = this.store.listServerConfigs().find((s) => s.id === id);
    const st = this.runtimes.get(id);
    if (!st || !st.child || st.status !== 'running') {
      if (st) {
        st.status = 'stopped';
        st.pid = null;
      }
      return { ok: true };
    }

    st.stopping = true;
    const settings = this.store.getSettings();
    const timeoutMs = Math.max(500, settings.processManagement.gracefulShutdownMs || 5000);
    const child = st.child;

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        try {
          terminateProcessTree(child, 'SIGKILL', st.usedShellGroup);
        } catch {
          // ignore
        }
      }, timeoutMs);

      child.once('exit', () => {
        clearTimeout(timer);
        if (cfg) {
          this.appendLog(id, cfg.name, cfg.runtime, 'INFO', 'Server stopped by user.', 'system');
        }
        resolve({ ok: true });
      });

      try {
        terminateProcessTree(child, 'SIGTERM', st.usedShellGroup);
      } catch (err) {
        clearTimeout(timer);
        resolve({ ok: false, error: err instanceof Error ? err.message : 'Failed to stop process.' });
      }
    });
  }

  forceStopServer(id: string): { ok: boolean; error?: string } {
    const cfg = this.store.listServerConfigs().find((s) => s.id === id);
    const st = this.runtimes.get(id);
    if (!st || !st.child || st.status !== 'running') {
      if (st) {
        st.status = 'stopped';
        st.pid = null;
      }
      return { ok: true };
    }
    st.stopping = true;
    try {
      terminateProcessTree(st.child, 'SIGKILL', st.usedShellGroup);
      if (cfg) {
        this.appendLog(id, cfg.name, cfg.runtime, 'WARN', 'Process force-stopped (SIGKILL) by user.', 'system');
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to force-stop process.' };
    }
  }

  async checkServerHealth(id: string): Promise<{
    ok: boolean;
    healthy: boolean;
    status: string;
    latencyMs: number | null;
    detail: string;
  }> {
    const server = this.listServers().find((s) => s.id === id);
    if (!server) {
      return { ok: false, healthy: false, status: 'not_found', latencyMs: null, detail: 'Server not found.' };
    }
    if (server.status !== 'running') {
      return { ok: true, healthy: false, status: server.status, latencyMs: null, detail: 'Process is not running.' };
    }
    if (!server.port) {
      return {
        ok: true,
        healthy: Boolean(server.pid),
        status: 'running',
        latencyMs: 0,
        detail: `Process alive (PID ${server.pid ?? 'unknown'}, no port configured).`,
      };
    }

    const started = Date.now();
    return new Promise((resolve) => {
      const socket = new net.Socket();
      socket.setTimeout(2500);
      socket.once('connect', () => {
        const latencyMs = Date.now() - started;
        socket.destroy();
        resolve({
          ok: true,
          healthy: true,
          status: 'healthy',
          latencyMs,
          detail: `TCP 127.0.0.1:${server.port} accepting connections (${latencyMs} ms).`,
        });
      });
      socket.once('timeout', () => {
        socket.destroy();
        resolve({
          ok: true,
          healthy: false,
          status: 'timeout',
          latencyMs: null,
          detail: `TCP 127.0.0.1:${server.port} timed out after 2500 ms.`,
        });
      });
      socket.once('error', (err) => {
        socket.destroy();
        resolve({
          ok: true,
          healthy: false,
          status: 'unreachable',
          latencyMs: null,
          detail: `TCP 127.0.0.1:${server.port} unreachable (${err.message}).`,
        });
      });
      socket.connect(server.port!, '127.0.0.1');
    });
  }

  restorePreviousSession(): number {
    const settings = this.store.getSettings();
    if (!settings.processManagement.restoreSessionOnStart) return 0;
    const prevIds = this.store.getLastSessionServerIds();
    let count = 0;
    for (const id of prevIds) {
      const res = this.startServer(id);
      if (res.ok) count += 1;
    }
    return count;
  }

  async restartServer(id: string): Promise<{ ok: boolean; error?: string }> {
    const st = this.runtimes.get(id);
    if (st) st.restartCount = 0;
    await this.stopServer(id);
    return this.startServer(id);
  }

  async restartServersByRepoPath(repoPath: string): Promise<string[]> {
    const normalizedRepo = (repoPath || '.').replace(/\\/g, '/');
    const links = new Map(this.store.listServerRepoLinks().map((l) => [l.serverId, l]));
    const restartedIds: string[] = [];

    for (const srv of this.listServers()) {
      const link = links.get(srv.id);
      if (!link?.restartOnPull) continue;
      const srvRepo = (link.repoPath || srv.cwd || '.').replace(/\\/g, '/');
      if (srvRepo === normalizedRepo || normalizedRepo === '.') {
        if (srv.status === 'running') {
          await this.restartServer(srv.id);
          restartedIds.push(srv.id);
        }
      }
    }
    return restartedIds;
  }

  async deleteServer(id: string) {
    await this.stopServer(id);
    this.runtimes.delete(id);
    this.store.deleteServerConfig(id);
    this.notifyState();
  }

  async shutdownAll() {
    this.shuttingDown = true;
    const runningIds = Array.from(this.runtimes.entries())
      .filter(([, st]) => st.status === 'running')
      .map(([id]) => id);
    this.store.saveLastSessionServerIds(runningIds);
    await Promise.all(runningIds.map((id) => this.stopServer(id)));
  }
}
