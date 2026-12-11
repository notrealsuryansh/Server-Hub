import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';
import type {
  ActivityItem,
  AlertItem,
  AppSettings,
  EnvVariable,
  HostMetricsSnapshot,
  ManagedServer,
  McpConfig,
  McpLogEntry,
  RemoteServer,
  ServerGroup,
  StorageStats,
} from '../src/shared/types';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'serverhub.db');

export class LocalStore {
  private db: DatabaseSync;

  constructor() {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    this.db = new DatabaseSync(DB_PATH);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.initSchema();
  }

  private initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS servers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        runtime TEXT NOT NULL,
        command TEXT NOT NULL,
        cwd TEXT NOT NULL,
        port INTEGER,
        group_id TEXT,
        auto_restart INTEGER NOT NULL DEFAULT 1,
        ram_limit_mb INTEGER NOT NULL DEFAULT 1024,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS groups (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        root_path TEXT NOT NULL,
        server_ids_json TEXT NOT NULL,
        dependencies_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS remotes (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        host TEXT NOT NULL,
        port INTEGER NOT NULL DEFAULT 22,
        username TEXT NOT NULL,
        key_path TEXT NOT NULL,
        os_label TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'unknown',
        latency_ms INTEGER,
        last_checked_at TEXT,
        tags_json TEXT NOT NULL,
        notes TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS env_vars (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL,
        key_name TEXT NOT NULL,
        value TEXT NOT NULL,
        is_secret INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS alerts (
        id TEXT PRIMARY KEY,
        severity TEXT NOT NULL,
        source TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL,
        acknowledged INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS activities (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        detail TEXT NOT NULL,
        timestamp TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS metrics_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp TEXT NOT NULL,
        cpu_percent REAL NOT NULL,
        ram_used_mb REAL NOT NULL,
        ram_total_mb REAL NOT NULL,
        ram_percent REAL NOT NULL,
        disk_percent REAL NOT NULL,
        network_rx_kbps REAL NOT NULL,
        network_tx_kbps REAL NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mcp_logs (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        client_name TEXT NOT NULL,
        method TEXT NOT NULL,
        tool_name TEXT,
        status TEXT NOT NULL,
        duration_ms INTEGER NOT NULL,
        summary TEXT NOT NULL
      );
    `);
  }

  getSettings(): AppSettings {
    const row = this.db.prepare('SELECT value_json FROM settings WHERE key = ?').get('app_settings') as
      | { value_json: string }
      | undefined;
    if (!row) {
      this.saveSettings(DEFAULT_SETTINGS);
      return structuredClone(DEFAULT_SETTINGS);
    }
    try {
      const parsed = JSON.parse(row.value_json) as Partial<AppSettings>;
      return {
        general: { ...DEFAULT_SETTINGS.general, ...parsed.general },
        appearance: { ...DEFAULT_SETTINGS.appearance, ...parsed.appearance },
        processManagement: { ...DEFAULT_SETTINGS.processManagement, ...parsed.processManagement },
        logs: { ...DEFAULT_SETTINGS.logs, ...parsed.logs },
        metrics: { ...DEFAULT_SETTINGS.metrics, ...parsed.metrics },
        terminal: { ...DEFAULT_SETTINGS.terminal, ...parsed.terminal },
        notifications: { ...DEFAULT_SETTINGS.notifications, ...parsed.notifications },
        remoteAccess: { ...DEFAULT_SETTINGS.remoteAccess, ...parsed.remoteAccess },
        storage: { ...DEFAULT_SETTINGS.storage, ...parsed.storage, dbPath: './data/serverhub.db' },
        shortcuts: { ...DEFAULT_SETTINGS.shortcuts, ...parsed.shortcuts },
        integrations: { ...DEFAULT_SETTINGS.integrations, ...parsed.integrations },
      };
    } catch {
      return structuredClone(DEFAULT_SETTINGS);
    }
  }

  saveSettings(settings: AppSettings): AppSettings {
    const merged: AppSettings = {
      general: { ...DEFAULT_SETTINGS.general, ...(settings.general || {}) },
      appearance: { ...DEFAULT_SETTINGS.appearance, ...(settings.appearance || {}) },
      processManagement: { ...DEFAULT_SETTINGS.processManagement, ...(settings.processManagement || {}) },
      logs: { ...DEFAULT_SETTINGS.logs, ...(settings.logs || {}) },
      metrics: { ...DEFAULT_SETTINGS.metrics, ...(settings.metrics || {}) },
      terminal: { ...DEFAULT_SETTINGS.terminal, ...(settings.terminal || {}) },
      notifications: { ...DEFAULT_SETTINGS.notifications, ...(settings.notifications || {}) },
      remoteAccess: { ...DEFAULT_SETTINGS.remoteAccess, ...(settings.remoteAccess || {}) },
      storage: { ...DEFAULT_SETTINGS.storage, ...(settings.storage || {}), dbPath: './data/serverhub.db' },
      shortcuts: { ...DEFAULT_SETTINGS.shortcuts, ...(settings.shortcuts || {}) },
      integrations: { ...DEFAULT_SETTINGS.integrations, ...(settings.integrations || {}) },
    };
    this.db
      .prepare('INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json')
      .run('app_settings', JSON.stringify(merged));
    return merged;
  }

  getLastSessionServerIds(): string[] {
    const row = this.db.prepare('SELECT value_json FROM settings WHERE key = ?').get('last_running_servers') as
      | { value_json: string }
      | undefined;
    if (!row) return [];
    try {
      const arr = JSON.parse(row.value_json);
      return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : [];
    } catch {
      return [];
    }
  }

  saveLastSessionServerIds(ids: string[]) {
    this.db
      .prepare('INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json')
      .run('last_running_servers', JSON.stringify(Array.from(new Set(ids))));
  }

  listServerConfigs(): Omit<
    ManagedServer,
    'status' | 'pid' | 'startedAt' | 'cpuPercent' | 'ramMb' | 'uptimeSeconds' | 'restartCount' | 'lastExitCode'
  >[] {
    const rows = this.db.prepare('SELECT * FROM servers ORDER BY created_at DESC').all() as Array<{
      id: string;
      name: string;
      runtime: ManagedServer['runtime'];
      command: string;
      cwd: string;
      port: number | null;
      group_id: string | null;
      auto_restart: number;
      ram_limit_mb: number;
      created_at: string;
      updated_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      runtime: r.runtime,
      command: r.command,
      cwd: r.cwd,
      port: r.port,
      groupId: r.group_id,
      autoRestart: Boolean(r.auto_restart),
      ramLimitMb: r.ram_limit_mb,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  upsertServerConfig(server: {
    id: string;
    name: string;
    runtime: ManagedServer['runtime'];
    command: string;
    cwd: string;
    port: number | null;
    groupId: string | null;
    autoRestart: boolean;
    ramLimitMb: number;
    createdAt: string;
    updatedAt: string;
  }) {
    this.db
      .prepare(
        `INSERT INTO servers (id, name, runtime, command, cwd, port, group_id, auto_restart, ram_limit_mb, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           runtime = excluded.runtime,
           command = excluded.command,
           cwd = excluded.cwd,
           port = excluded.port,
           group_id = excluded.group_id,
           auto_restart = excluded.auto_restart,
           ram_limit_mb = excluded.ram_limit_mb,
           updated_at = excluded.updated_at`
      )
      .run(
        server.id,
        server.name,
        server.runtime,
        server.command,
        server.cwd,
        server.port,
        server.groupId,
        server.autoRestart ? 1 : 0,
        server.ramLimitMb,
        server.createdAt,
        server.updatedAt
      );
  }

  deleteServerConfig(id: string) {
    this.db.prepare('DELETE FROM servers WHERE id = ?').run(id);
    this.db.prepare('DELETE FROM env_vars WHERE scope = ?').run(id);
  }

  listGroups(): ServerGroup[] {
    const rows = this.db.prepare('SELECT * FROM groups ORDER BY created_at DESC').all() as Array<{
      id: string;
      name: string;
      description: string;
      root_path: string;
      server_ids_json: string;
      dependencies_json: string;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      rootPath: r.root_path,
      serverIds: JSON.parse(r.server_ids_json || '[]'),
      dependencies: JSON.parse(r.dependencies_json || '[]'),
      createdAt: r.created_at,
    }));
  }

  upsertGroup(group: ServerGroup) {
    this.db
      .prepare(
        `INSERT INTO groups (id, name, description, root_path, server_ids_json, dependencies_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           description = excluded.description,
           root_path = excluded.root_path,
           server_ids_json = excluded.server_ids_json,
           dependencies_json = excluded.dependencies_json`
      )
      .run(
        group.id,
        group.name,
        group.description,
        group.rootPath,
        JSON.stringify(group.serverIds),
        JSON.stringify(group.dependencies),
        group.createdAt
      );
  }

  deleteGroup(id: string) {
    this.db.prepare('DELETE FROM groups WHERE id = ?').run(id);
    this.db.prepare('UPDATE servers SET group_id = NULL WHERE group_id = ?').run(id);
  }

  listRemotes(): RemoteServer[] {
    const rows = this.db.prepare('SELECT * FROM remotes ORDER BY name ASC').all() as Array<{
      id: string;
      name: string;
      host: string;
      port: number;
      username: string;
      key_path: string;
      os_label: string;
      status: RemoteServer['status'];
      latency_ms: number | null;
      last_checked_at: string | null;
      tags_json: string;
      notes: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      host: r.host,
      port: r.port,
      username: r.username,
      keyPath: r.key_path,
      osLabel: r.os_label,
      status: r.status,
      latencyMs: r.latency_ms,
      lastCheckedAt: r.last_checked_at,
      tags: JSON.parse(r.tags_json || '[]'),
      notes: r.notes,
    }));
  }

  upsertRemote(remote: RemoteServer) {
    this.db
      .prepare(
        `INSERT INTO remotes (id, name, host, port, username, key_path, os_label, status, latency_ms, last_checked_at, tags_json, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           host = excluded.host,
           port = excluded.port,
           username = excluded.username,
           key_path = excluded.key_path,
           os_label = excluded.os_label,
           status = excluded.status,
           latency_ms = excluded.latency_ms,
           last_checked_at = excluded.last_checked_at,
           tags_json = excluded.tags_json,
           notes = excluded.notes`
      )
      .run(
        remote.id,
        remote.name,
        remote.host,
        remote.port,
        remote.username,
        remote.keyPath,
        remote.osLabel,
        remote.status,
        remote.latencyMs,
        remote.lastCheckedAt,
        JSON.stringify(remote.tags),
        remote.notes
      );
  }

  deleteRemote(id: string) {
    this.db.prepare('DELETE FROM remotes WHERE id = ?').run(id);
  }

  listEnvVars(scope?: string): EnvVariable[] {
    const rows = (
      scope
        ? this.db.prepare('SELECT * FROM env_vars WHERE scope = ? ORDER BY key_name ASC').all(scope)
        : this.db.prepare('SELECT * FROM env_vars ORDER BY scope ASC, key_name ASC').all()
    ) as Array<{
      id: string;
      scope: string;
      key_name: string;
      value: string;
      is_secret: number;
      updated_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      scope: r.scope,
      key: r.key_name,
      value: r.value,
      isSecret: Boolean(r.is_secret),
      updatedAt: r.updated_at,
    }));
  }

  upsertEnvVar(item: EnvVariable) {
    this.db
      .prepare(
        `INSERT INTO env_vars (id, scope, key_name, value, is_secret, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           scope = excluded.scope,
           key_name = excluded.key_name,
           value = excluded.value,
           is_secret = excluded.is_secret,
           updated_at = excluded.updated_at`
      )
      .run(item.id, item.scope, item.key, item.value, item.isSecret ? 1 : 0, item.updatedAt);
  }

  deleteEnvVar(id: string) {
    this.db.prepare('DELETE FROM env_vars WHERE id = ?').run(id);
  }

  listAlerts(): AlertItem[] {
    const rows = this.db.prepare('SELECT * FROM alerts ORDER BY created_at DESC LIMIT 200').all() as Array<{
      id: string;
      severity: AlertItem['severity'];
      source: string;
      title: string;
      message: string;
      created_at: string;
      acknowledged: number;
    }>;
    return rows.map((r) => ({
      id: r.id,
      severity: r.severity,
      source: r.source,
      title: r.title,
      message: r.message,
      createdAt: r.created_at,
      acknowledged: Boolean(r.acknowledged),
    }));
  }

  addAlert(alert: AlertItem) {
    this.db
      .prepare(
        `INSERT INTO alerts (id, severity, source, title, message, created_at, acknowledged)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(alert.id, alert.severity, alert.source, alert.title, alert.message, alert.createdAt, alert.acknowledged ? 1 : 0);
  }

  acknowledgeAlert(id: string) {
    this.db.prepare('UPDATE alerts SET acknowledged = 1 WHERE id = ?').run(id);
  }

  acknowledgeAllAlerts() {
    this.db.prepare('UPDATE alerts SET acknowledged = 1').run();
  }

  clearAlerts() {
    this.db.prepare('DELETE FROM alerts').run();
  }

  listActivities(limit = 50): ActivityItem[] {
    return this.db
      .prepare('SELECT * FROM activities ORDER BY timestamp DESC LIMIT ?')
      .all(limit) as unknown as ActivityItem[];
  }

  addActivity(item: ActivityItem) {
    this.db
      .prepare('INSERT INTO activities (id, type, title, detail, timestamp) VALUES (?, ?, ?, ?, ?)')
      .run(item.id, item.type, item.title, item.detail, item.timestamp);
    this.db
      .prepare(
        'DELETE FROM activities WHERE id NOT IN (SELECT id FROM activities ORDER BY timestamp DESC LIMIT 200)'
      )
      .run();
  }

  recordMetricPoint(m: HostMetricsSnapshot) {
    this.db
      .prepare(
        `INSERT INTO metrics_history (timestamp, cpu_percent, ram_used_mb, ram_total_mb, ram_percent, disk_percent, network_rx_kbps, network_tx_kbps)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        m.timestamp,
        m.cpuPercent,
        m.ramUsedMb,
        m.ramTotalMb,
        m.ramPercent,
        m.diskPercent,
        m.networkRxKbps,
        m.networkTxKbps
      );
    this.db
      .prepare(
        'DELETE FROM metrics_history WHERE id NOT IN (SELECT id FROM metrics_history ORDER BY id DESC LIMIT 1800)'
      )
      .run();
  }

  getMetricsHistory(minutes = 60) {
    const cutoff = new Date(Date.now() - minutes * 60_000).toISOString();
    const rows = this.db
      .prepare('SELECT * FROM metrics_history WHERE timestamp >= ? ORDER BY id ASC')
      .all(cutoff) as Array<{
      timestamp: string;
      cpu_percent: number;
      ram_used_mb: number;
      ram_total_mb: number;
      ram_percent: number;
      disk_percent: number;
      network_rx_kbps: number;
      network_tx_kbps: number;
    }>;
    return rows.map((r) => ({
      timestamp: r.timestamp,
      cpuPercent: r.cpu_percent,
      ramUsedMb: r.ram_used_mb,
      ramTotalMb: r.ram_total_mb,
      ramPercent: r.ram_percent,
      diskPercent: r.disk_percent,
      networkRxKbps: r.network_rx_kbps,
      networkTxKbps: r.network_tx_kbps,
    }));
  }

  getStorageStats(): StorageStats {
    const stat = fs.existsSync(DB_PATH) ? fs.statSync(DB_PATH) : { size: 0 };
    const count = (table: string) => {
      const row = this.db.prepare(`SELECT COUNT(*) as c FROM ${table}`).get() as { c: number };
      return row.c;
    };
    return {
      dbPath: './data/serverhub.db',
      dbSizeBytes: stat.size,
      serversCount: count('servers'),
      groupsCount: count('groups'),
      remotesCount: count('remotes'),
      envCount: count('env_vars'),
      alertsCount: count('alerts'),
      metricsPointsCount: count('metrics_history'),
    };
  }

  vacuum() {
    this.db.exec('VACUUM;');
  }

  purgeTelemetry() {
    this.db.prepare('DELETE FROM metrics_history').run();
    this.db.prepare('DELETE FROM activities').run();
    this.db.prepare('DELETE FROM alerts WHERE acknowledged = 1').run();
    this.db.exec('VACUUM;');
  }

  exportConfig() {
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: this.getSettings(),
      servers: this.listServerConfigs(),
      groups: this.listGroups(),
      remotes: this.listRemotes(),
      envVars: this.listEnvVars(),
    };
  }

  private defaultMcpConfig(): McpConfig {
    return {
      enabled: true,
      requireAuth: true,
      token: `sh_mcp_${crypto.randomBytes(24).toString('hex')}`,
      permissions: {
        readTelemetry: true,
        manageServers: true,
        manageFiles: true,
        runShell: true,
        manageRemotesAndEnv: true,
        manageSettings: true,
      },
      updatedAt: new Date().toISOString(),
    };
  }

  getMcpConfig(): McpConfig {
    const row = this.db.prepare('SELECT value_json FROM settings WHERE key = ?').get('mcp_config') as
      | { value_json: string }
      | undefined;
    if (!row) {
      const initial = this.defaultMcpConfig();
      this.saveMcpConfig(initial);
      return initial;
    }
    try {
      const parsed = JSON.parse(row.value_json) as Partial<McpConfig>;
      const fallback = this.defaultMcpConfig();
      return {
        enabled: parsed.enabled ?? fallback.enabled,
        requireAuth: parsed.requireAuth ?? fallback.requireAuth,
        token: parsed.token || fallback.token,
        permissions: { ...fallback.permissions, ...parsed.permissions },
        updatedAt: parsed.updatedAt || fallback.updatedAt,
      };
    } catch {
      const initial = this.defaultMcpConfig();
      this.saveMcpConfig(initial);
      return initial;
    }
  }

  saveMcpConfig(next: Partial<McpConfig>): McpConfig {
    const row = this.db.prepare('SELECT value_json FROM settings WHERE key = ?').get('mcp_config') as
      | { value_json: string }
      | undefined;
    let current: McpConfig;
    if (row) {
      try {
        const parsed = JSON.parse(row.value_json) as Partial<McpConfig>;
        const fallback = this.defaultMcpConfig();
        current = {
          enabled: parsed.enabled ?? fallback.enabled,
          requireAuth: parsed.requireAuth ?? fallback.requireAuth,
          token: parsed.token || fallback.token,
          permissions: { ...fallback.permissions, ...parsed.permissions },
          updatedAt: parsed.updatedAt || fallback.updatedAt,
        };
      } catch {
        current = this.defaultMcpConfig();
      }
    } else {
      current = this.defaultMcpConfig();
    }

    const merged: McpConfig = {
      enabled: next.enabled ?? current.enabled,
      requireAuth: next.requireAuth ?? current.requireAuth,
      token: next.token || current.token,
      permissions: { ...current.permissions, ...(next.permissions || {}) },
      updatedAt: new Date().toISOString(),
    };

    this.db
      .prepare('INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json')
      .run('mcp_config', JSON.stringify(merged));
    return merged;
  }

  rotateMcpToken(): McpConfig {
    return this.saveMcpConfig({
      token: `sh_mcp_${crypto.randomBytes(24).toString('hex')}`,
    });
  }

  addMcpLog(entry: McpLogEntry) {
    this.db
      .prepare(
        `INSERT INTO mcp_logs (id, timestamp, client_name, method, tool_name, status, duration_ms, summary)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.id,
        entry.timestamp,
        entry.clientName,
        entry.method,
        entry.toolName,
        entry.status,
        entry.durationMs,
        entry.summary
      );
    this.db
      .prepare('DELETE FROM mcp_logs WHERE id NOT IN (SELECT id FROM mcp_logs ORDER BY timestamp DESC LIMIT 200)')
      .run();
  }

  listMcpLogs(limit = 100): McpLogEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM mcp_logs ORDER BY timestamp DESC LIMIT ?')
      .all(limit) as Array<{
      id: string;
      timestamp: string;
      client_name: string;
      method: string;
      tool_name: string | null;
      status: McpLogEntry['status'];
      duration_ms: number;
      summary: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      timestamp: r.timestamp,
      clientName: r.client_name,
      method: r.method,
      toolName: r.tool_name,
      status: r.status,
      durationMs: r.duration_ms,
      summary: r.summary,
    }));
  }

  clearMcpLogs() {
    this.db.prepare('DELETE FROM mcp_logs').run();
  }
}
