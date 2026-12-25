import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';
import { normalizePartitionsConfig } from '../src/shared/partitions';
import type {
  ActivityItem,
  AlertItem,
  ApiCollectionItem,
  ApiHistoryEntry,
  ApiRequestDraft,
  AppSettings,
  EnvVariable,
  HostMetricsSnapshot,
  IncidentEvent,
  ManagedServer,
  McpConfig,
  McpLogEntry,
  RemoteServer,
  ServerGroup,
  ServerPartitionsConfig,
  ServerRepoLink,
  SshConnectionLog,
  StorageStats,
  WebhookEvent,
} from '../src/shared/types';

const SERVERHUB_HOME = process.env.SERVERHUB_HOME
  ? path.resolve(process.env.SERVERHUB_HOME)
  : path.join(os.homedir(), '.serverhub');
const DATA_DIR = process.env.SERVERHUB_DATA_DIR
  ? path.resolve(process.env.SERVERHUB_DATA_DIR)
  : path.join(SERVERHUB_HOME, 'data');
const BACKUPS_DIR = process.env.SERVERHUB_BACKUPS_DIR
  ? path.resolve(process.env.SERVERHUB_BACKUPS_DIR)
  : path.join(SERVERHUB_HOME, 'backups');
const UPDATES_DIR = process.env.SERVERHUB_UPDATES_DIR
  ? path.resolve(process.env.SERVERHUB_UPDATES_DIR)
  : path.join(SERVERHUB_HOME, 'updates');
const CONFIG_SNAPSHOT_PATH = path.join(SERVERHUB_HOME, 'config.json');
const DB_PATH = path.join(DATA_DIR, 'serverhub.db');

export function getStoragePaths() {
  return {
    homeDir: SERVERHUB_HOME,
    dataDir: DATA_DIR,
    dbPath: DB_PATH,
    backupsDir: BACKUPS_DIR,
    updatesDir: UPDATES_DIR,
    configSnapshotPath: CONFIG_SNAPSHOT_PATH,
  };
}

function migrateLegacyDatabaseIfNeeded() {
  if (fs.existsSync(DB_PATH)) return;
  const legacyDb = path.resolve(process.cwd(), 'data', 'serverhub.db');
  if (path.resolve(legacyDb) === path.resolve(DB_PATH)) return;
  if (!fs.existsSync(legacyDb)) return;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.copyFileSync(legacyDb, DB_PATH);
    for (const suffix of ['-wal', '-shm']) {
      const legacySide = `${legacyDb}${suffix}`;
      if (fs.existsSync(legacySide)) {
        fs.copyFileSync(legacySide, `${DB_PATH}${suffix}`);
      }
    }
  } catch (err) {
    console.warn('[ServerHub] Failed to migrate legacy ./data/serverhub.db:', err);
  }
}

const SALVAGE_TABLES = [
  'servers',
  'groups',
  'remotes',
  'env_vars',
  'alerts',
  'activities',
  'settings',
  'mcp_logs',
  'git_repo_links',
  'incidents',
  'api_collections',
  'api_history',
  'webhooks',
] as const;

export class LocalStore {
  private db: DatabaseSync;
  private metricWriteCount = 0;

  constructor() {
    for (const dir of [SERVERHUB_HOME, DATA_DIR, BACKUPS_DIR, UPDATES_DIR]) {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }
    migrateLegacyDatabaseIfNeeded();
    this.db = this.openHealthyDatabase();
    this.configurePragmas(this.db);
    this.initSchema();
    this.ensureServersPartitionsColumn();
    this.ensureRemotesAgentColumns();
    this.writeConfigSnapshot();
  }

  private configurePragmas(db: DatabaseSync) {
    db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA wal_autocheckpoint = 200;
    `);
  }

  private openHealthyDatabase(): DatabaseSync {
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(DB_PATH);
      db.exec('PRAGMA busy_timeout = 5000;');
      const row = db.prepare('PRAGMA integrity_check(1)').get() as
        | { integrity_check?: string }
        | undefined;
      if (row && row.integrity_check === 'ok') {
        return db;
      }
      throw new Error(`SQLite integrity check failed: ${row?.integrity_check || 'unknown'}`);
    } catch (err) {
      console.warn(
        '[ServerHub Store] SQLite integrity issue detected, salvaging readable data and rebuilding database:',
        err instanceof Error ? err.message : err
      );

      const salvaged: Record<string, Array<Record<string, unknown>>> = {};
      if (db) {
        for (const table of SALVAGE_TABLES) {
          try {
            salvaged[table] = db.prepare(`SELECT * FROM ${table}`).all() as Array<
              Record<string, unknown>
            >;
          } catch {
            salvaged[table] = [];
          }
        }
        try {
          db.close();
        } catch {
          // ignore close errors on damaged handle
        }
      }

      for (const suffix of ['-wal', '-shm']) {
        const walPath = `${DB_PATH}${suffix}`;
        if (fs.existsSync(walPath)) {
          fs.rmSync(walPath, { force: true });
        }
      }
      if (fs.existsSync(DB_PATH)) {
        try {
          fs.renameSync(DB_PATH, `${DB_PATH}.corrupt.bak`);
        } catch {
          fs.rmSync(DB_PATH, { force: true });
        }
      }

      const fresh = new DatabaseSync(DB_PATH);
      this.db = fresh;
      this.configurePragmas(fresh);
      this.initSchema();

      try {
        fresh.exec('BEGIN IMMEDIATE;');
        for (const table of SALVAGE_TABLES) {
          const rows = salvaged[table] || [];
          if (rows.length === 0) continue;
          const cols = Object.keys(rows[0]);
          if (cols.length === 0) continue;
          const placeholders = cols.map(() => '?').join(', ');
          const stmt = fresh.prepare(
            `INSERT OR IGNORE INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`
          );
          for (const row of rows) {
            stmt.run(...cols.map((c) => row[c] as string | number | null));
          }
        }
        fresh.exec('COMMIT;');
      } catch (restoreErr) {
        try {
          fresh.exec('ROLLBACK;');
        } catch {
          // ignore rollback error
        }
        console.warn('[ServerHub Store] Partial salvage error:', restoreErr);
      }

      return fresh;
    }
  }

  close() {
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // ignore checkpoint failure on exit
    }
    try {
      this.db.close();
    } catch {
      // ignore close failure on exit
    }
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
        partitions_json TEXT NOT NULL DEFAULT '{}',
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
        notes TEXT NOT NULL,
        mode TEXT NOT NULL DEFAULT 'ssh',
        agent_url TEXT NOT NULL DEFAULT '',
        agent_token TEXT NOT NULL DEFAULT '',
        agent_version TEXT,
        agent_rss_bytes INTEGER,
        agent_runtime TEXT
      );

      CREATE TABLE IF NOT EXISTS ssh_connection_logs (
        id TEXT PRIMARY KEY,
        host TEXT NOT NULL,
        port INTEGER NOT NULL,
        username TEXT NOT NULL,
        key_path TEXT NOT NULL,
        status TEXT NOT NULL,
        auth_method TEXT NOT NULL,
        latency_ms INTEGER,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL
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

      CREATE TABLE IF NOT EXISTS git_repo_links (
        server_id TEXT PRIMARY KEY,
        repo_path TEXT NOT NULL,
        restart_on_pull INTEGER NOT NULL DEFAULT 0,
        last_pulled_commit TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS incidents (
        id TEXT PRIMARY KEY,
        server_id TEXT,
        server_name TEXT NOT NULL,
        severity TEXT NOT NULL,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        exit_code INTEGER,
        commit_hash TEXT,
        branch TEXT,
        cpu_percent REAL,
        ram_mb REAL,
        log_excerpt_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        resolved INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS api_collections (
        id TEXT PRIMARY KEY,
        folder TEXT NOT NULL,
        name TEXT NOT NULL,
        method TEXT NOT NULL,
        url TEXT NOT NULL,
        draft_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS api_history (
        id TEXT PRIMARY KEY,
        method TEXT NOT NULL,
        url TEXT NOT NULL,
        status INTEGER NOT NULL,
        latency_ms INTEGER NOT NULL,
        size_bytes INTEGER NOT NULL,
        snapshot_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS webhooks (
        id TEXT PRIMARY KEY,
        channel TEXT NOT NULL,
        method TEXT NOT NULL,
        path TEXT NOT NULL,
        headers_json TEXT NOT NULL,
        query_json TEXT NOT NULL,
        body TEXT NOT NULL,
        content_type TEXT NOT NULL,
        remote_ip TEXT NOT NULL,
        received_at TEXT NOT NULL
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
        appearance: {
          ...DEFAULT_SETTINGS.appearance,
          ...parsed.appearance,
          pinnedRoutes: Array.isArray(parsed.appearance?.pinnedRoutes)
            ? parsed.appearance.pinnedRoutes
            : DEFAULT_SETTINGS.appearance.pinnedRoutes,
        },
        processManagement: { ...DEFAULT_SETTINGS.processManagement, ...parsed.processManagement },
        logs: { ...DEFAULT_SETTINGS.logs, ...parsed.logs },
        metrics: { ...DEFAULT_SETTINGS.metrics, ...parsed.metrics },
        terminal: { ...DEFAULT_SETTINGS.terminal, ...parsed.terminal },
        notifications: {
          ...DEFAULT_SETTINGS.notifications,
          ...parsed.notifications,
          telegram: {
            ...DEFAULT_SETTINGS.notifications.telegram,
            ...(parsed.notifications?.telegram || {}),
            templates: {
              ...DEFAULT_SETTINGS.notifications.telegram.templates,
              ...(parsed.notifications?.telegram?.templates || {}),
            },
          },
        },
        autoHealRules: Array.isArray(parsed.autoHealRules)
          ? parsed.autoHealRules
          : DEFAULT_SETTINGS.autoHealRules,
        remoteAccess: { ...DEFAULT_SETTINGS.remoteAccess, ...parsed.remoteAccess },
        storage: { ...DEFAULT_SETTINGS.storage, ...parsed.storage, dbPath: DB_PATH },
        shortcuts: { ...DEFAULT_SETTINGS.shortcuts, ...parsed.shortcuts },
        integrations: { ...DEFAULT_SETTINGS.integrations, ...parsed.integrations },
        developerMode: { ...DEFAULT_SETTINGS.developerMode, ...parsed.developerMode },
        git: { ...DEFAULT_SETTINGS.git, ...parsed.git },
        apiClient: { ...DEFAULT_SETTINGS.apiClient, ...parsed.apiClient },
      };
    } catch {
      return structuredClone(DEFAULT_SETTINGS);
    }
  }

  saveSettings(settings: AppSettings): AppSettings {
    const merged: AppSettings = {
      general: { ...DEFAULT_SETTINGS.general, ...(settings.general || {}) },
      appearance: {
        ...DEFAULT_SETTINGS.appearance,
        ...(settings.appearance || {}),
        pinnedRoutes: Array.isArray(settings.appearance?.pinnedRoutes)
          ? settings.appearance.pinnedRoutes
          : DEFAULT_SETTINGS.appearance.pinnedRoutes,
      },
      processManagement: { ...DEFAULT_SETTINGS.processManagement, ...(settings.processManagement || {}) },
      logs: { ...DEFAULT_SETTINGS.logs, ...(settings.logs || {}) },
      metrics: { ...DEFAULT_SETTINGS.metrics, ...(settings.metrics || {}) },
      terminal: { ...DEFAULT_SETTINGS.terminal, ...(settings.terminal || {}) },
      notifications: {
        ...DEFAULT_SETTINGS.notifications,
        ...(settings.notifications || {}),
        telegram: {
          ...DEFAULT_SETTINGS.notifications.telegram,
          ...(settings.notifications?.telegram || {}),
          templates: {
            ...DEFAULT_SETTINGS.notifications.telegram.templates,
            ...(settings.notifications?.telegram?.templates || {}),
          },
        },
      },
      autoHealRules: Array.isArray(settings.autoHealRules)
        ? settings.autoHealRules
        : DEFAULT_SETTINGS.autoHealRules,
      remoteAccess: { ...DEFAULT_SETTINGS.remoteAccess, ...(settings.remoteAccess || {}) },
      storage: { ...DEFAULT_SETTINGS.storage, ...(settings.storage || {}), dbPath: DB_PATH },
      shortcuts: { ...DEFAULT_SETTINGS.shortcuts, ...(settings.shortcuts || {}) },
      integrations: { ...DEFAULT_SETTINGS.integrations, ...(settings.integrations || {}) },
      developerMode: { ...DEFAULT_SETTINGS.developerMode, ...(settings.developerMode || {}) },
      git: { ...DEFAULT_SETTINGS.git, ...(settings.git || {}) },
      apiClient: { ...DEFAULT_SETTINGS.apiClient, ...(settings.apiClient || {}) },
    };
    this.db
      .prepare('INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json')
      .run('app_settings', JSON.stringify(merged));
    this.writeConfigSnapshot();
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

  private ensureServersPartitionsColumn() {
    try {
      const cols = this.db.prepare('PRAGMA table_info(servers)').all() as Array<{ name: string }>;
      if (!cols.some((c) => c.name === 'partitions_json')) {
        this.db.exec("ALTER TABLE servers ADD COLUMN partitions_json TEXT NOT NULL DEFAULT '{}'");
      }
    } catch (err) {
      console.warn('[ServerHub Store] Failed to migrate partitions_json column:', err);
    }
  }

  private ensureRemotesAgentColumns() {
    try {
      const cols = this.db.prepare('PRAGMA table_info(remotes)').all() as Array<{ name: string }>;
      const names = new Set(cols.map((c) => c.name));
      const migrations: Array<[string, string]> = [
        ['mode', "ALTER TABLE remotes ADD COLUMN mode TEXT NOT NULL DEFAULT 'ssh'"],
        ['agent_url', "ALTER TABLE remotes ADD COLUMN agent_url TEXT NOT NULL DEFAULT ''"],
        ['agent_token', "ALTER TABLE remotes ADD COLUMN agent_token TEXT NOT NULL DEFAULT ''"],
        ['agent_version', 'ALTER TABLE remotes ADD COLUMN agent_version TEXT'],
        ['agent_rss_bytes', 'ALTER TABLE remotes ADD COLUMN agent_rss_bytes INTEGER'],
        ['agent_runtime', 'ALTER TABLE remotes ADD COLUMN agent_runtime TEXT'],
      ];
      for (const [col, sql] of migrations) {
        if (!names.has(col)) {
          this.db.exec(sql);
        }
      }
    } catch (err) {
      console.warn('[ServerHub Store] Failed to migrate remotes agent columns:', err);
    }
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
      partitions_json?: string;
      created_at: string;
      updated_at: string;
    }>;

    return rows.map((r) => {
      let partitions: ServerPartitionsConfig = {};
      try {
        partitions = normalizePartitionsConfig(JSON.parse(r.partitions_json || '{}'));
      } catch {
        partitions = {};
      }
      return {
        id: r.id,
        name: r.name,
        runtime: r.runtime,
        command: r.command,
        cwd: r.cwd,
        port: r.port,
        groupId: r.group_id,
        autoRestart: Boolean(r.auto_restart),
        ramLimitMb: r.ram_limit_mb,
        partitions,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      };
    });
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
    partitions?: ServerPartitionsConfig;
    createdAt: string;
    updatedAt: string;
  }) {
    const partitionsJson = JSON.stringify(normalizePartitionsConfig(server.partitions || {}));
    this.db
      .prepare(
        `INSERT INTO servers (id, name, runtime, command, cwd, port, group_id, auto_restart, ram_limit_mb, partitions_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           runtime = excluded.runtime,
           command = excluded.command,
           cwd = excluded.cwd,
           port = excluded.port,
           group_id = excluded.group_id,
           auto_restart = excluded.auto_restart,
           ram_limit_mb = excluded.ram_limit_mb,
           partitions_json = excluded.partitions_json,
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
        partitionsJson,
        server.createdAt,
        server.updatedAt
      );
  }

  syncServerGroupMemberships(groupId: string, serverIds: string[]) {
    const targetSet = new Set(serverIds);
    const allServers = this.listServerConfigs();
    for (const s of allServers) {
      if (targetSet.has(s.id) && s.groupId !== groupId) {
        this.db.prepare('UPDATE servers SET group_id = ?, updated_at = ? WHERE id = ?').run(groupId, new Date().toISOString(), s.id);
      } else if (!targetSet.has(s.id) && s.groupId === groupId) {
        this.db.prepare('UPDATE servers SET group_id = NULL, updated_at = ? WHERE id = ?').run(new Date().toISOString(), s.id);
      }
    }
  }

  syncGroupForServer(serverId: string, nextGroupId: string | null) {
    const groups = this.listGroups();
    for (const g of groups) {
      const has = g.serverIds.includes(serverId);
      if (nextGroupId && g.id === nextGroupId && !has) {
        this.upsertGroup({ ...g, serverIds: [...g.serverIds, serverId] });
      } else if (g.id !== nextGroupId && has) {
        this.upsertGroup({
          ...g,
          serverIds: g.serverIds.filter((id) => id !== serverId),
          dependencies: g.dependencies
            .filter((d) => d.serverId !== serverId)
            .map((d) => ({ ...d, dependsOn: d.dependsOn.filter((dep) => dep !== serverId) })),
        });
      }
    }
  }

  deleteServerConfig(id: string) {
    this.syncGroupForServer(id, null);
    this.db.prepare('DELETE FROM servers WHERE id = ?').run(id);
    this.db.prepare('DELETE FROM env_vars WHERE scope = ?').run(id);
    this.db.prepare('DELETE FROM git_repo_links WHERE server_id = ?').run(id);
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
      mode?: string;
      agent_url?: string;
      agent_token?: string;
      agent_version?: string | null;
      agent_rss_bytes?: number | null;
      agent_runtime?: string | null;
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
      mode: r.mode === 'agent' ? 'agent' : 'ssh',
      agentUrl: r.agent_url || '',
      hasAgentToken: Boolean(r.agent_token && r.agent_token.trim().length > 0),
      agentVersion: r.agent_version ?? null,
      agentRssBytes: r.agent_rss_bytes ?? null,
      agentRuntime: r.agent_runtime ?? null,
    }));
  }

  getRemoteAgentToken(id: string): string {
    const row = this.db.prepare('SELECT agent_token FROM remotes WHERE id = ?').get(id) as
      | { agent_token?: string }
      | undefined;
    return row?.agent_token || '';
  }

  upsertRemote(remote: RemoteServer) {
    const existingToken = this.getRemoteAgentToken(remote.id);
    const nextToken =
      typeof remote.agentToken === 'string' && remote.agentToken.trim().length > 0
        ? remote.agentToken.trim()
        : existingToken;

    this.db
      .prepare(
        `INSERT INTO remotes (
           id, name, host, port, username, key_path, os_label, status, latency_ms, last_checked_at,
           tags_json, notes, mode, agent_url, agent_token, agent_version, agent_rss_bytes, agent_runtime
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
           notes = excluded.notes,
           mode = excluded.mode,
           agent_url = excluded.agent_url,
           agent_token = excluded.agent_token,
           agent_version = excluded.agent_version,
           agent_rss_bytes = excluded.agent_rss_bytes,
           agent_runtime = excluded.agent_runtime`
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
        remote.notes,
        remote.mode === 'agent' ? 'agent' : 'ssh',
        remote.agentUrl || '',
        nextToken,
        remote.agentVersion ?? null,
        remote.agentRssBytes ?? null,
        remote.agentRuntime ?? null
      );
  }

  deleteRemote(id: string) {
    this.db.prepare('DELETE FROM remotes WHERE id = ?').run(id);
  }

  listSshConnectionLogs(limit = 50): SshConnectionLog[] {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const rows = this.db
      .prepare('SELECT * FROM ssh_connection_logs ORDER BY created_at DESC LIMIT ?')
      .all(safeLimit) as Array<{
      id: string;
      host: string;
      port: number;
      username: string;
      key_path: string;
      status: SshConnectionLog['status'];
      auth_method: SshConnectionLog['authMethod'];
      latency_ms: number | null;
      message: string;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      host: r.host,
      port: r.port,
      username: r.username,
      keyPath: r.key_path,
      status: r.status,
      authMethod: r.auth_method,
      latencyMs: r.latency_ms,
      message: r.message,
      createdAt: r.created_at,
    }));
  }

  addSshConnectionLog(entry: SshConnectionLog) {
    this.db
      .prepare(
        `INSERT INTO ssh_connection_logs (id, host, port, username, key_path, status, auth_method, latency_ms, message, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.id,
        entry.host,
        entry.port,
        entry.username,
        entry.keyPath,
        entry.status,
        entry.authMethod,
        entry.latencyMs,
        entry.message.slice(0, 400),
        entry.createdAt
      );
    this.db
      .prepare(
        `DELETE FROM ssh_connection_logs
         WHERE id NOT IN (SELECT id FROM ssh_connection_logs ORDER BY created_at DESC LIMIT 200)`
      )
      .run();
  }

  clearSshConnectionLogs() {
    this.db.prepare('DELETE FROM ssh_connection_logs').run();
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
    try {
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
      this.metricWriteCount += 1;
      if (this.metricWriteCount % 30 === 0) {
        this.db
          .prepare(
            'DELETE FROM metrics_history WHERE id <= COALESCE((SELECT id FROM metrics_history ORDER BY id DESC LIMIT 1 OFFSET 1800), -1)'
          )
          .run();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('malformed') || msg.includes('disk image')) {
        console.warn('[ServerHub Store] Rebuilding malformed SQLite store after metric write failure.');
        this.db = this.openHealthyDatabase();
      } else {
        console.warn('[ServerHub Store] Failed to record metric point:', msg);
      }
    }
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

  writeConfigSnapshot() {
    try {
      fs.mkdirSync(SERVERHUB_HOME, { recursive: true });
      const payload = {
        ...this.exportConfig(),
        storagePaths: getStoragePaths(),
      };
      fs.writeFileSync(CONFIG_SNAPSHOT_PATH, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    } catch {
      // Non-fatal: SQLite remains the primary store.
    }
  }

  listBackups() {
    if (!fs.existsSync(BACKUPS_DIR)) return [];
    return fs
      .readdirSync(BACKUPS_DIR)
      .filter((name) => name.endsWith('.db') || name.endsWith('.json'))
      .map((fileName) => {
        const filePath = path.join(BACKUPS_DIR, fileName);
        const stat = fs.statSync(filePath);
        return {
          fileName,
          filePath,
          kind: fileName.endsWith('.db') ? ('db' as const) : ('config' as const),
          sizeBytes: stat.size,
          createdAt: stat.mtime.toISOString(),
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  createBackup({
    reason = 'manual',
    currentVersion = '1.0.0',
    targetVersion,
  }: {
    reason?: string;
    currentVersion?: string;
    targetVersion?: string;
  } = {}) {
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });
    try {
      this.db.exec('PRAGMA wal_checkpoint(PASSIVE);');
    } catch {
      // Continue even if checkpoint is deferred.
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safeReason = String(reason || 'manual').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'manual';
    const safeVer = String(currentVersion || '1.0.0').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 24) || '1.0.0';
    const safeTarget = targetVersion ? `-to-${String(targetVersion).replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 24)}` : '';
    const baseName = `${safeReason}-${stamp}-v${safeVer}${safeTarget}`;

    const jsonBackupPath = path.join(BACKUPS_DIR, `${baseName}.json`);
    const exportPayload = {
      ...this.exportConfig(),
      backupMeta: { reason: safeReason, currentVersion: safeVer, targetVersion: targetVersion || null, createdAt: new Date().toISOString() },
    };
    fs.writeFileSync(jsonBackupPath, JSON.stringify(exportPayload, null, 2) + '\n', 'utf8');
    this.writeConfigSnapshot();

    let dbBackupPath: string | null = null;
    if (fs.existsSync(DB_PATH)) {
      dbBackupPath = path.join(BACKUPS_DIR, `${baseName}.db`);
      fs.copyFileSync(DB_PATH, dbBackupPath);
    }

    // Keep latest 20 backup files (10 db+json pairs) so disk usage stays bounded.
    const existing = this.listBackups();
    if (existing.length > 20) {
      for (const old of existing.slice(20)) {
        try {
          fs.rmSync(old.filePath, { force: true });
        } catch {
          // ignore cleanup failure
        }
      }
    }

    const sizeBytes =
      (fs.existsSync(jsonBackupPath) ? fs.statSync(jsonBackupPath).size : 0) +
      (dbBackupPath && fs.existsSync(dbBackupPath) ? fs.statSync(dbBackupPath).size : 0);

    return {
      ok: true,
      reason: safeReason,
      backupDir: BACKUPS_DIR,
      dbBackupPath,
      jsonBackupPath,
      configSnapshotPath: CONFIG_SNAPSHOT_PATH,
      createdAt: new Date().toISOString(),
      sizeBytes,
    };
  }

  getStorageStats(): StorageStats {
    const stat = fs.existsSync(DB_PATH) ? fs.statSync(DB_PATH) : { size: 0 };
    const count = (table: string) => {
      const row = this.db.prepare(`SELECT COUNT(*) as c FROM ${table}`).get() as { c: number };
      return row.c;
    };
    return {
      dbPath: DB_PATH,
      homeDir: SERVERHUB_HOME,
      dataDir: DATA_DIR,
      backupsDir: BACKUPS_DIR,
      updatesDir: UPDATES_DIR,
      configSnapshotPath: CONFIG_SNAPSHOT_PATH,
      backupsCount: this.listBackups().length,
      dbSizeBytes: stat.size,
      serversCount: count('servers'),
      groupsCount: count('groups'),
      remotesCount: count('remotes'),
      envCount: count('env_vars'),
      alertsCount: count('alerts'),
      metricsPointsCount: count('metrics_history'),
      incidentsCount: count('incidents'),
      apiCollectionsCount: count('api_collections'),
      webhooksCount: count('webhooks'),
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

  // Git Server Repo Links
  listServerRepoLinks(): ServerRepoLink[] {
    const rows = this.db.prepare('SELECT * FROM git_repo_links').all() as Array<{
      server_id: string;
      repo_path: string;
      restart_on_pull: number;
      last_pulled_commit: string | null;
      updated_at: string;
    }>;
    return rows.map((r) => ({
      serverId: r.server_id,
      repoPath: r.repo_path,
      restartOnPull: Boolean(r.restart_on_pull),
      lastPulledCommit: r.last_pulled_commit,
      updatedAt: r.updated_at,
    }));
  }

  upsertServerRepoLink(link: ServerRepoLink) {
    this.db
      .prepare(
        `INSERT INTO git_repo_links (server_id, repo_path, restart_on_pull, last_pulled_commit, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(server_id) DO UPDATE SET
           repo_path = excluded.repo_path,
           restart_on_pull = excluded.restart_on_pull,
           last_pulled_commit = excluded.last_pulled_commit,
           updated_at = excluded.updated_at`
      )
      .run(
        link.serverId,
        link.repoPath,
        link.restartOnPull ? 1 : 0,
        link.lastPulledCommit,
        link.updatedAt
      );
  }

  // Incidents Timeline
  listIncidents(limit = 100): IncidentEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM incidents ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<{
      id: string;
      server_id: string | null;
      server_name: string;
      severity: IncidentEvent['severity'];
      type: IncidentEvent['type'];
      title: string;
      summary: string;
      exit_code: number | null;
      commit_hash: string | null;
      branch: string | null;
      cpu_percent: number | null;
      ram_mb: number | null;
      log_excerpt_json: string;
      created_at: string;
      resolved: number;
    }>;
    return rows.map((r) => ({
      id: r.id,
      serverId: r.server_id,
      serverName: r.server_name,
      severity: r.severity,
      type: r.type,
      title: r.title,
      summary: r.summary,
      exitCode: r.exit_code,
      commitHash: r.commit_hash,
      branch: r.branch,
      cpuPercent: r.cpu_percent,
      ramMb: r.ram_mb,
      logExcerpt: JSON.parse(r.log_excerpt_json || '[]'),
      createdAt: r.created_at,
      resolved: Boolean(r.resolved),
    }));
  }

  addIncident(inc: IncidentEvent) {
    this.db
      .prepare(
        `INSERT INTO incidents (
          id, server_id, server_name, severity, type, title, summary,
          exit_code, commit_hash, branch, cpu_percent, ram_mb, log_excerpt_json, created_at, resolved
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        inc.id,
        inc.serverId,
        inc.serverName,
        inc.severity,
        inc.type,
        inc.title,
        inc.summary,
        inc.exitCode,
        inc.commitHash,
        inc.branch,
        inc.cpuPercent,
        inc.ramMb,
        JSON.stringify(inc.logExcerpt || []),
        inc.createdAt,
        inc.resolved ? 1 : 0
      );
    this.db
      .prepare('DELETE FROM incidents WHERE id NOT IN (SELECT id FROM incidents ORDER BY created_at DESC LIMIT 250)')
      .run();
  }

  resolveIncident(id: string) {
    this.db.prepare('UPDATE incidents SET resolved = 1 WHERE id = ?').run(id);
  }

  clearIncidents() {
    this.db.prepare('DELETE FROM incidents').run();
  }

  // API Client Collections & History
  listApiCollections(): ApiCollectionItem[] {
    const rows = this.db
      .prepare('SELECT * FROM api_collections ORDER BY folder ASC, updated_at DESC')
      .all() as Array<{
      id: string;
      folder: string;
      name: string;
      method: ApiCollectionItem['method'];
      url: string;
      draft_json: string;
      created_at: string;
      updated_at: string;
    }>;
    return rows.map((r) => {
      const parsed = JSON.parse(r.draft_json || '{}') as Partial<ApiRequestDraft>;
      return {
        id: r.id,
        folder: r.folder,
        name: r.name,
        method: r.method,
        url: r.url,
        params: Array.isArray(parsed.params) ? parsed.params : [],
        headers: Array.isArray(parsed.headers) ? parsed.headers : [],
        bodyMode: parsed.bodyMode || 'none',
        bodyText: parsed.bodyText || '',
        auth: parsed.auth || { type: 'none' },
        envScope: parsed.envScope || 'global',
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      };
    });
  }

  upsertApiCollectionItem(item: ApiCollectionItem) {
    const draft: ApiRequestDraft = {
      name: item.name,
      method: item.method,
      url: item.url,
      params: item.params,
      headers: item.headers,
      bodyMode: item.bodyMode,
      bodyText: item.bodyText,
      auth: item.auth,
      envScope: item.envScope,
    };
    this.db
      .prepare(
        `INSERT INTO api_collections (id, folder, name, method, url, draft_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           folder = excluded.folder,
           name = excluded.name,
           method = excluded.method,
           url = excluded.url,
           draft_json = excluded.draft_json,
           updated_at = excluded.updated_at`
      )
      .run(
        item.id,
        item.folder || 'General',
        item.name,
        item.method,
        item.url,
        JSON.stringify(draft),
        item.createdAt,
        item.updatedAt
      );
  }

  deleteApiCollectionItem(id: string) {
    this.db.prepare('DELETE FROM api_collections WHERE id = ?').run(id);
  }

  listApiHistory(limit = 50): ApiHistoryEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM api_history ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<{
      id: string;
      method: ApiHistoryEntry['method'];
      url: string;
      status: number;
      latency_ms: number;
      size_bytes: number;
      snapshot_json: string;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      method: r.method,
      url: r.url,
      status: r.status,
      latencyMs: r.latency_ms,
      sizeBytes: r.size_bytes,
      requestSnapshot: JSON.parse(r.snapshot_json || '{}') as ApiRequestDraft,
      createdAt: r.created_at,
    }));
  }

  addApiHistory(entry: ApiHistoryEntry) {
    this.db
      .prepare(
        `INSERT INTO api_history (id, method, url, status, latency_ms, size_bytes, snapshot_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.id,
        entry.method,
        entry.url,
        entry.status,
        entry.latencyMs,
        entry.sizeBytes,
        JSON.stringify(entry.requestSnapshot),
        entry.createdAt
      );
    this.db
      .prepare('DELETE FROM api_history WHERE id NOT IN (SELECT id FROM api_history ORDER BY created_at DESC LIMIT 100)')
      .run();
  }

  clearApiHistory() {
    this.db.prepare('DELETE FROM api_history').run();
  }

  // Webhook Inspector
  listWebhooks(limit = 100): WebhookEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM webhooks ORDER BY received_at DESC LIMIT ?')
      .all(limit) as Array<{
      id: string;
      channel: string;
      method: string;
      path: string;
      headers_json: string;
      query_json: string;
      body: string;
      content_type: string;
      remote_ip: string;
      received_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      channel: r.channel,
      method: r.method,
      path: r.path,
      headers: JSON.parse(r.headers_json || '{}'),
      query: JSON.parse(r.query_json || '{}'),
      body: r.body,
      contentType: r.content_type,
      remoteIp: r.remote_ip,
      receivedAt: r.received_at,
    }));
  }

  addWebhook(ev: WebhookEvent) {
    this.db
      .prepare(
        `INSERT INTO webhooks (id, channel, method, path, headers_json, query_json, body, content_type, remote_ip, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        ev.id,
        ev.channel,
        ev.method,
        ev.path,
        JSON.stringify(ev.headers || {}),
        JSON.stringify(ev.query || {}),
        ev.body,
        ev.contentType,
        ev.remoteIp,
        ev.receivedAt
      );
    this.db
      .prepare('DELETE FROM webhooks WHERE id NOT IN (SELECT id FROM webhooks ORDER BY received_at DESC LIMIT 200)')
      .run();
  }

  clearWebhooks() {
    this.db.prepare('DELETE FROM webhooks').run();
  }
}
