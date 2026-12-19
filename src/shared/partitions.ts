import type {
  CustomPartitionEntry,
  DatabasePartitionEngine,
  ManagedServer,
  PartitionCollision,
  ServerPartitionsConfig,
} from './types';

export const DEFAULT_SERVICE_PORTS: Record<'redis' | 'qdrant' | 'qdrantGrpc' | DatabasePartitionEngine, number> = {
  redis: 6379,
  qdrant: 6333,
  qdrantGrpc: 6334,
  sqlite: 0,
  postgres: 5432,
  mysql: 3306,
  mongodb: 27017,
};

export function slugifyPartitionKey(name: string, fallback = 'server'): string {
  const cleaned = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return cleaned || fallback;
}

export function slugifyPartitionDir(name: string, fallback = 'server'): string {
  return slugifyPartitionKey(name, fallback).replace(/_/g, '-');
}

export function pickNextFreePort(usedPorts: Set<number>, preferred = 4000): number {
  let candidate = Math.max(1024, Math.min(65000, Math.round(preferred)));
  while (usedPorts.has(candidate) && candidate < 65500) {
    candidate += 1;
  }
  return candidate;
}

export function hasAnyPartitionEnabled(partitions?: ServerPartitionsConfig | null): boolean {
  if (!partitions) return false;
  return Boolean(
    partitions.isolatedDataDir ||
      partitions.redis?.enabled ||
      partitions.database?.enabled ||
      partitions.qdrant?.enabled ||
      (Array.isArray(partitions.custom) && partitions.custom.length > 0)
  );
}

export function normalizePartitionsConfig(raw: unknown): ServerPartitionsConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const out: ServerPartitionsConfig = {};

  if (obj.isolatedDataDir !== undefined) {
    out.isolatedDataDir = Boolean(obj.isolatedDataDir);
  }
  if (typeof obj.dataDir === 'string' && obj.dataDir.trim()) {
    out.dataDir = obj.dataDir.trim();
  }

  if (obj.redis && typeof obj.redis === 'object' && !Array.isArray(obj.redis)) {
    const r = obj.redis as Record<string, unknown>;
    const port = Number(r.port);
    const dbIndex = Number(r.dbIndex);
    out.redis = {
      enabled: Boolean(r.enabled),
      host: String(r.host || '127.0.0.1').trim() || '127.0.0.1',
      port: Number.isInteger(port) && port >= 1 && port <= 65535 ? port : DEFAULT_SERVICE_PORTS.redis,
      dbIndex: Number.isInteger(dbIndex) && dbIndex >= 0 && dbIndex <= 15 ? dbIndex : 0,
      keyPrefix: String(r.keyPrefix || '').trim(),
      password: typeof r.password === 'string' ? r.password : '',
      managed: Boolean(r.managed),
      storagePath: typeof r.storagePath === 'string' ? r.storagePath.trim() : undefined,
    };
  }

  if (obj.database && typeof obj.database === 'object' && !Array.isArray(obj.database)) {
    const d = obj.database as Record<string, unknown>;
    const rawEngine = String(d.engine || 'sqlite').toLowerCase();
    const engine: DatabasePartitionEngine =
      rawEngine === 'postgres' || rawEngine === 'mysql' || rawEngine === 'mongodb' || rawEngine === 'sqlite'
        ? rawEngine
        : 'sqlite';
    const port = Number(d.port);
    out.database = {
      enabled: Boolean(d.enabled),
      engine,
      host: String(d.host || '127.0.0.1').trim() || '127.0.0.1',
      port:
        engine === 'sqlite'
          ? 0
          : Number.isInteger(port) && port >= 1 && port <= 65535
            ? port
            : DEFAULT_SERVICE_PORTS[engine],
      databaseName: String(d.databaseName || '').trim(),
      schema: String(d.schema || '').trim(),
      username: typeof d.username === 'string' ? d.username : '',
      password: typeof d.password === 'string' ? d.password : '',
      filePath: typeof d.filePath === 'string' ? d.filePath.trim() : undefined,
      managed: Boolean(d.managed),
    };
  }

  if (obj.qdrant && typeof obj.qdrant === 'object' && !Array.isArray(obj.qdrant)) {
    const q = obj.qdrant as Record<string, unknown>;
    const port = Number(q.port);
    const grpcPort = Number(q.grpcPort);
    out.qdrant = {
      enabled: Boolean(q.enabled),
      host: String(q.host || '127.0.0.1').trim() || '127.0.0.1',
      port: Number.isInteger(port) && port >= 1 && port <= 65535 ? port : DEFAULT_SERVICE_PORTS.qdrant,
      grpcPort:
        Number.isInteger(grpcPort) && grpcPort >= 1 && grpcPort <= 65535
          ? grpcPort
          : DEFAULT_SERVICE_PORTS.qdrantGrpc,
      collectionPrefix: String(q.collectionPrefix || '').trim(),
      apiKey: typeof q.apiKey === 'string' ? q.apiKey : '',
      storagePath: typeof q.storagePath === 'string' ? q.storagePath.trim() : undefined,
      managed: Boolean(q.managed),
    };
  }

  if (Array.isArray(obj.custom)) {
    out.custom = obj.custom
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
      .map((entry, idx): CustomPartitionEntry => {
        const port = Number(entry.port);
        const prefix = String(entry.envPrefix || entry.label || `SVC_${idx + 1}`)
          .toUpperCase()
          .replace(/[^A-Z0-9_]+/g, '_')
          .replace(/^_+|_+$/g, '');
        return {
          id: typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : `custom-${idx + 1}`,
          label: String(entry.label || prefix || `Service ${idx + 1}`).trim(),
          envPrefix: prefix || `SVC_${idx + 1}`,
          host: String(entry.host || '127.0.0.1').trim() || '127.0.0.1',
          port: Number.isInteger(port) && port >= 0 && port <= 65535 ? port : 0,
          namespace: String(entry.namespace || '').trim(),
          storagePath: typeof entry.storagePath === 'string' ? entry.storagePath.trim() : undefined,
        };
      });
  }

  return out;
}

export function allocateServerPartitions(
  serverName: string,
  existingServers: Array<Pick<ManagedServer, 'id' | 'name' | 'port' | 'partitions'>>,
  options: {
    serverId?: string;
    redis?: boolean;
    database?: boolean;
    databaseEngine?: DatabasePartitionEngine;
    qdrant?: boolean;
    baseDir?: string;
    existing?: ServerPartitionsConfig;
    dedicatedPorts?: boolean;
  } = {}
): ServerPartitionsConfig {
  const others = existingServers.filter((s) => !options.serverId || s.id !== options.serverId);
  const existing = options.existing || {};

  const usedSlugs = new Set<string>();
  const usedRedisDbs = new Set<number>();
  const usedRedisPrefixes = new Set<string>();
  const usedDbNames = new Set<string>();
  const usedQdrantPrefixes = new Set<string>();
  const usedPorts = new Set<number>([3000]);

  for (const s of others) {
    if (s.port) usedPorts.add(s.port);
    const p = s.partitions;
    if (!p) continue;
    if (p.dataDir) {
      const seg = p.dataDir.split('/').filter(Boolean).pop();
      if (seg) usedSlugs.add(seg.toLowerCase());
    }
    if (p.redis?.enabled) {
      usedRedisDbs.add(p.redis.dbIndex);
      if (p.redis.keyPrefix) usedRedisPrefixes.add(p.redis.keyPrefix.toLowerCase());
      if (p.redis.managed && p.redis.port) usedPorts.add(p.redis.port);
    }
    if (p.database?.enabled) {
      if (p.database.databaseName) usedDbNames.add(p.database.databaseName.toLowerCase());
      if (p.database.managed && p.database.port) usedPorts.add(p.database.port);
    }
    if (p.qdrant?.enabled) {
      if (p.qdrant.collectionPrefix) usedQdrantPrefixes.add(p.qdrant.collectionPrefix.toLowerCase());
      if (p.qdrant.managed && p.qdrant.port) usedPorts.add(p.qdrant.port);
      if (p.qdrant.managed && p.qdrant.grpcPort) usedPorts.add(p.qdrant.grpcPort);
    }
  }

  const baseSlug = slugifyPartitionKey(serverName, 'server');
  let dirSlug = baseSlug.replace(/_/g, '-');
  let suffix = 2;
  while (usedSlugs.has(dirSlug)) {
    dirSlug = `${baseSlug.replace(/_/g, '-')}-${suffix}`;
    suffix += 1;
  }
  const keySlug = dirSlug.replace(/-/g, '_');
  const baseDir = (options.baseDir || 'data/partitions').replace(/\/+$/, '');
  const dataDir = existing.dataDir || `${baseDir}/${dirSlug}`;

  const enableRedis = options.redis ?? Boolean(existing.redis?.enabled);
  const enableDatabase = options.database ?? Boolean(existing.database?.enabled);
  const enableQdrant = options.qdrant ?? Boolean(existing.qdrant?.enabled);
  const engine: DatabasePartitionEngine = options.databaseEngine || existing.database?.engine || 'sqlite';

  let redisDbIndex = existing.redis?.dbIndex;
  if (redisDbIndex === undefined || usedRedisDbs.has(redisDbIndex)) {
    let found = 0;
    while (usedRedisDbs.has(found) && found < 16) found += 1;
    redisDbIndex = found < 16 ? found : 0;
  }
  let redisPrefix = existing.redis?.keyPrefix || `srv:${dirSlug}:`;
  if (usedRedisPrefixes.has(redisPrefix.toLowerCase())) {
    redisPrefix = `srv:${dirSlug}_p${suffix}:`;
  }

  let dbName = existing.database?.databaseName || `srv_${keySlug}`;
  let dbCounter = 2;
  while (usedDbNames.has(dbName.toLowerCase())) {
    dbName = `srv_${keySlug}_${dbCounter}`;
    dbCounter += 1;
  }

  let qdrantPrefix = existing.qdrant?.collectionPrefix || `srv_${keySlug}_`;
  let qCounter = 2;
  while (usedQdrantPrefixes.has(qdrantPrefix.toLowerCase())) {
    qdrantPrefix = `srv_${keySlug}_${qCounter}_`;
    qCounter += 1;
  }

  const redisPort = options.dedicatedPorts
    ? pickNextFreePort(usedPorts, 6380)
    : existing.redis?.port || DEFAULT_SERVICE_PORTS.redis;
  if (options.dedicatedPorts && enableRedis) usedPorts.add(redisPort);

  const qdrantPort = options.dedicatedPorts
    ? pickNextFreePort(usedPorts, 6333)
    : existing.qdrant?.port || DEFAULT_SERVICE_PORTS.qdrant;
  if (options.dedicatedPorts && enableQdrant) usedPorts.add(qdrantPort);
  const qdrantGrpcPort = options.dedicatedPorts
    ? pickNextFreePort(usedPorts, qdrantPort + 1)
    : existing.qdrant?.grpcPort || DEFAULT_SERVICE_PORTS.qdrantGrpc;

  const dbDefaultPort = DEFAULT_SERVICE_PORTS[engine];
  const dbPort =
    engine === 'sqlite'
      ? 0
      : existing.database?.port && existing.database.port > 0
        ? existing.database.port
        : options.dedicatedPorts
          ? pickNextFreePort(usedPorts, dbDefaultPort)
          : dbDefaultPort;

  const out: ServerPartitionsConfig = {
    isolatedDataDir: true,
    dataDir,
    custom: existing.custom || [],
  };

  if (enableRedis || existing.redis) {
    out.redis = {
      enabled: enableRedis,
      host: existing.redis?.host || '127.0.0.1',
      port: redisPort,
      dbIndex: redisDbIndex,
      keyPrefix: redisPrefix,
      password: existing.redis?.password || '',
      managed: options.dedicatedPorts ? true : Boolean(existing.redis?.managed),
      storagePath: existing.redis?.storagePath || `${dataDir}/redis`,
    };
  }

  if (enableDatabase || existing.database) {
    out.database = {
      enabled: enableDatabase,
      engine,
      host: existing.database?.host || '127.0.0.1',
      port: dbPort,
      databaseName: dbName,
      schema: existing.database?.schema || dbName,
      username: existing.database?.username || '',
      password: existing.database?.password || '',
      filePath: existing.database?.filePath || `${dataDir}/db/app.sqlite`,
      managed: options.dedicatedPorts ? true : Boolean(existing.database?.managed),
    };
  }

  if (enableQdrant || existing.qdrant) {
    out.qdrant = {
      enabled: enableQdrant,
      host: existing.qdrant?.host || '127.0.0.1',
      port: qdrantPort,
      grpcPort: qdrantGrpcPort,
      collectionPrefix: qdrantPrefix,
      apiKey: existing.qdrant?.apiKey || '',
      storagePath: existing.qdrant?.storagePath || `${dataDir}/qdrant`,
      managed: options.dedicatedPorts ? true : Boolean(existing.qdrant?.managed),
    };
  }

  return out;
}

export function buildPartitionEnvVars(
  server: Pick<ManagedServer, 'id' | 'name' | 'port' | 'partitions'>,
  options: { maskSecrets?: boolean } = {}
): Record<string, string> {
  const p = server.partitions;
  if (!p || !hasAnyPartitionEnabled(p)) return {};

  const mask = (v?: string) => (options.maskSecrets && v ? '••••••••' : v || '');
  const env: Record<string, string> = {};
  const slug = slugifyPartitionDir(server.name, server.id.slice(0, 8));
  const dataDir = p.dataDir || `data/partitions/${slug}`;

  env.SERVERHUB_SERVER_ID = server.id;
  env.SERVERHUB_SERVER_SLUG = slug;
  if (p.isolatedDataDir !== false) {
    env.SERVERHUB_DATA_DIR = dataDir;
  }

  if (p.redis?.enabled) {
    const r = p.redis;
    const auth = r.password ? `:${encodeURIComponent(mask(r.password))}@` : '';
    env.REDIS_HOST = r.host || '127.0.0.1';
    env.REDIS_PORT = String(r.port || 6379);
    env.REDIS_DB = String(r.dbIndex ?? 0);
    env.REDIS_PREFIX = r.keyPrefix || `srv:${slug}:`;
    env.REDIS_KEY_PREFIX = env.REDIS_PREFIX;
    env.REDIS_URL = `redis://${auth}${env.REDIS_HOST}:${env.REDIS_PORT}/${env.REDIS_DB}`;
    if (r.password) env.REDIS_PASSWORD = mask(r.password);
    env.REDIS_STORAGE_PATH = r.storagePath || `${dataDir}/redis`;
  }

  if (p.database?.enabled) {
    const d = p.database;
    const dbName = d.databaseName || `srv_${slug.replace(/-/g, '_')}`;
    const schema = d.schema || dbName;
    env.DB_ENGINE = d.engine;
    env.DB_NAME = dbName;
    env.DB_SCHEMA = schema;

    if (d.engine === 'sqlite') {
      const filePath = d.filePath || `${dataDir}/db/app.sqlite`;
      env.SQLITE_PATH = filePath;
      env.DATABASE_URL = `sqlite:///${filePath.replace(/\\/g, '/')}`;
    } else {
      const host = d.host || '127.0.0.1';
      const port = d.port || DEFAULT_SERVICE_PORTS[d.engine];
      env.DB_HOST = host;
      env.DB_PORT = String(port);
      const user = d.username ? encodeURIComponent(d.username) : '';
      const pass = d.password ? `:${encodeURIComponent(mask(d.password))}` : '';
      const cred = user || pass ? `${user}${pass}@` : '';

      if (d.engine === 'postgres') {
        env.DATABASE_URL = `postgresql://${cred}${host}:${port}/${dbName}?schema=${encodeURIComponent(schema)}`;
      } else if (d.engine === 'mysql') {
        env.DATABASE_URL = `mysql://${cred}${host}:${port}/${dbName}`;
      } else if (d.engine === 'mongodb') {
        const uri = `mongodb://${cred}${host}:${port}/${dbName}`;
        env.MONGODB_URI = uri;
        env.DATABASE_URL = uri;
      }
      if (d.username) env.DB_USER = d.username;
      if (d.password) env.DB_PASSWORD = mask(d.password);
    }
  }

  if (p.qdrant?.enabled) {
    const q = p.qdrant;
    const host = q.host || '127.0.0.1';
    const port = q.port || 6333;
    const grpcPort = q.grpcPort || 6334;
    const prefix = q.collectionPrefix || `srv_${slug.replace(/-/g, '_')}_`;
    env.QDRANT_HOST = host;
    env.QDRANT_PORT = String(port);
    env.QDRANT_GRPC_PORT = String(grpcPort);
    env.QDRANT_URL = `http://${host}:${port}`;
    env.QDRANT_GRPC_URL = `http://${host}:${grpcPort}`;
    env.QDRANT_COLLECTION_PREFIX = prefix;
    env.QDRANT_COLLECTION = `${prefix}default`;
    env.QDRANT_STORAGE_PATH = q.storagePath || `${dataDir}/qdrant`;
    if (q.apiKey) env.QDRANT_API_KEY = mask(q.apiKey);
  }

  if (Array.isArray(p.custom)) {
    for (const c of p.custom) {
      const prefix = c.envPrefix.toUpperCase().replace(/[^A-Z0-9_]+/g, '_');
      if (!prefix) continue;
      if (c.host) env[`${prefix}_HOST`] = c.host;
      if (c.port) env[`${prefix}_PORT`] = String(c.port);
      if (c.namespace) env[`${prefix}_NAMESPACE`] = c.namespace;
      if (c.storagePath) env[`${prefix}_STORAGE_PATH`] = c.storagePath;
    }
  }

  return env;
}

export function detectPartitionCollisions(
  servers: Array<Pick<ManagedServer, 'id' | 'name' | 'partitions'>>
): PartitionCollision[] {
  const collisions: PartitionCollision[] = [];

  const registerBucket = (
    map: Map<string, Array<{ id: string; name: string }>>,
    key: string,
    srv: { id: string; name: string }
  ) => {
    const norm = key.trim().toLowerCase();
    if (!norm) return;
    const list = map.get(norm) || [];
    list.push(srv);
    map.set(norm, list);
  };

  const dataDirs = new Map<string, Array<{ id: string; name: string }>>();
  const redisTargets = new Map<string, Array<{ id: string; name: string }>>();
  const dbTargets = new Map<string, Array<{ id: string; name: string }>>();
  const qdrantTargets = new Map<string, Array<{ id: string; name: string }>>();
  const qdrantStorage = new Map<string, Array<{ id: string; name: string }>>();

  for (const s of servers) {
    const p = s.partitions;
    if (!p) continue;
    const ref = { id: s.id, name: s.name };

    if (p.dataDir && p.isolatedDataDir !== false) {
      registerBucket(dataDirs, p.dataDir, ref);
    }

    if (p.redis?.enabled) {
      const key = `${p.redis.host}:${p.redis.port}/db${p.redis.dbIndex}|prefix=${p.redis.keyPrefix || ''}`;
      registerBucket(redisTargets, key, ref);
    }

    if (p.database?.enabled) {
      if (p.database.engine === 'sqlite') {
        const key = `sqlite:${p.database.filePath || ''}`;
        registerBucket(dbTargets, key, ref);
      } else {
        const key = `${p.database.engine}:${p.database.host}:${p.database.port}/${p.database.databaseName}:${p.database.schema}`;
        registerBucket(dbTargets, key, ref);
      }
    }

    if (p.qdrant?.enabled) {
      registerBucket(qdrantTargets, `${p.qdrant.host}:${p.qdrant.port}|${p.qdrant.collectionPrefix || ''}`, ref);
      if (p.qdrant.storagePath) {
        registerBucket(qdrantStorage, p.qdrant.storagePath, ref);
      }
    }
  }

  const pushDuplicates = (
    map: Map<string, Array<{ id: string; name: string }>>,
    service: PartitionCollision['service'],
    label: string,
    severity: PartitionCollision['severity']
  ) => {
    for (const [key, list] of map.entries()) {
      if (list.length > 1) {
        collisions.push({
          id: `col-${service}-${key}`,
          service,
          severity,
          serverIds: list.map((x) => x.id),
          serverNames: list.map((x) => x.name),
          key,
          message: `${label} partition "${key}" is shared by ${list.map((x) => x.name).join(', ')}.`,
        });
      }
    }
  };

  pushDuplicates(dataDirs, 'dataDir', 'Data directory', 'warning');
  pushDuplicates(redisTargets, 'redis', 'Redis', 'critical');
  pushDuplicates(dbTargets, 'database', 'Database', 'critical');
  pushDuplicates(qdrantTargets, 'qdrant', 'Qdrant collection', 'critical');
  pushDuplicates(qdrantStorage, 'qdrant', 'Qdrant storage', 'warning');

  return collisions;
}

export function getRequiredPartitionDirs(
  server: Pick<ManagedServer, 'id' | 'name' | 'partitions'>
): string[] {
  const p = server.partitions;
  if (!p || !hasAnyPartitionEnabled(p)) return [];
  const slug = slugifyPartitionDir(server.name, server.id.slice(0, 8));
  const dataDir = p.dataDir || `data/partitions/${slug}`;
  const dirs = new Set<string>([dataDir]);

  if (p.redis?.enabled) {
    dirs.add(p.redis.storagePath || `${dataDir}/redis`);
  }
  if (p.database?.enabled && p.database.engine === 'sqlite') {
    const filePath = p.database.filePath || `${dataDir}/db/app.sqlite`;
    const parts = filePath.replace(/\\/g, '/').split('/');
    if (parts.length > 1) {
      parts.pop();
      dirs.add(parts.join('/'));
    } else {
      dirs.add(`${dataDir}/db`);
    }
  }
  if (p.qdrant?.enabled) {
    dirs.add(p.qdrant.storagePath || `${dataDir}/qdrant`);
  }
  if (Array.isArray(p.custom)) {
    for (const c of p.custom) {
      if (c.storagePath) dirs.add(c.storagePath);
    }
  }
  return Array.from(dirs).filter(Boolean);
}

export function buildCompanionServiceDrafts(
  parent: Pick<ManagedServer, 'id' | 'name' | 'cwd' | 'groupId' | 'partitions'>,
  existingServers: Array<Pick<ManagedServer, 'id' | 'name' | 'port' | 'partitions'>>
): Array<Partial<ManagedServer>> {
  const drafts: Array<Partial<ManagedServer>> = [];
  const p = parent.partitions;
  if (!p) return drafts;

  const usedPorts = new Set<number>([3000]);
  for (const s of existingServers) {
    if (s.port) usedPorts.add(s.port);
  }
  const existingNames = new Set(existingServers.map((s) => s.name.toLowerCase()));
  const slug = slugifyPartitionDir(parent.name, 'server');
  const dataDir = p.dataDir || `data/partitions/${slug}`;

  if (p.redis?.enabled) {
    const name = `${parent.name} Redis`;
    if (!existingNames.has(name.toLowerCase())) {
      const port = p.redis.port && !usedPorts.has(p.redis.port)
        ? p.redis.port
        : pickNextFreePort(usedPorts, 6380);
      usedPorts.add(port);
      const storage = p.redis.storagePath || `${dataDir}/redis`;
      drafts.push({
        name,
        runtime: 'redis',
        command: `redis-server --port ${port} --dir ${storage} --appendonly yes`,
        cwd: '.',
        port,
        groupId: parent.groupId,
        autoRestart: true,
        ramLimitMb: 256,
        partitions: {
          isolatedDataDir: true,
          dataDir: storage,
        },
      });
    }
  }

  if (p.qdrant?.enabled) {
    const name = `${parent.name} Qdrant`;
    if (!existingNames.has(name.toLowerCase())) {
      const port = p.qdrant.port && !usedPorts.has(p.qdrant.port)
        ? p.qdrant.port
        : pickNextFreePort(usedPorts, 6333);
      usedPorts.add(port);
      const storage = p.qdrant.storagePath || `${dataDir}/qdrant`;
      drafts.push({
        name,
        runtime: 'qdrant',
        command: `qdrant --config-path ${storage}/config.yaml`,
        cwd: '.',
        port,
        groupId: parent.groupId,
        autoRestart: true,
        ramLimitMb: 512,
        partitions: {
          isolatedDataDir: true,
          dataDir: storage,
        },
      });
    }
  }

  if (p.database?.enabled && p.database.engine === 'mongodb') {
    const name = `${parent.name} MongoDB`;
    if (!existingNames.has(name.toLowerCase())) {
      const port = p.database.port && !usedPorts.has(p.database.port)
        ? p.database.port
        : pickNextFreePort(usedPorts, 27017);
      usedPorts.add(port);
      const storage = `${dataDir}/mongodb`;
      drafts.push({
        name,
        runtime: 'mongodb',
        command: `mongod --port ${port} --dbpath ${storage}`,
        cwd: '.',
        port,
        groupId: parent.groupId,
        autoRestart: true,
        ramLimitMb: 512,
        partitions: {
          isolatedDataDir: true,
          dataDir: storage,
        },
      });
    }
  }

  return drafts;
}
