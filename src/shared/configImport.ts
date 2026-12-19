import type { ManagedServer, ServerRuntime } from './types';

export type ImportSourceFormat =
  | 'package-json'
  | 'serverhub-json'
  | 'servers-array'
  | 'docker-compose'
  | 'procfile'
  | 'unknown';

export interface BatchServerDraft {
  key: string;
  selected: boolean;
  name: string;
  runtime: ServerRuntime;
  command: string;
  cwd: string;
  port: number | null;
  autoRestart: boolean;
  ramLimitMb: number;
  sourceLabel?: string;
}

export interface ParsedConfigResult {
  format: ImportSourceFormat;
  suggestedGroupName: string;
  servers: BatchServerDraft[];
  envVarsCount: number;
  groupsCount: number;
  remotesCount: number;
  hasFullBackup: boolean;
  warnings: string[];
}

export function inferRuntimeFromCommand(cmd: string, fallback: ServerRuntime = 'custom'): ServerRuntime {
  // Drop CLI flags (e.g. esbuild's --bundle, --platform=node) before matching so flag
  // names are not mistaken for runtime binaries.
  const lower = cmd
    .replace(/(^|\s)--?[^\s]+/g, '$1')
    .trim()
    .toLowerCase();
  if (/\b(postgres|postgresql|pg_ctl)\b/.test(lower)) return 'postgres';
  if (/\b(mysql|mysqld|mariadb)\b/.test(lower)) return 'mysql';
  if (/\b(mongodb|mongod|mongo)\b/.test(lower)) return 'mongodb';
  if (/\b(sqlite|sqlite3)\b/.test(lower)) return 'sqlite';
  if (/\b(qdrant)\b/.test(lower)) return 'qdrant';
  if (/\b(redis|redis-server)\b/.test(lower)) return 'redis';
  if (/\bnginx\b/.test(lower)) return 'nginx';
  if (/\bollama\b/.test(lower)) return 'ollama';
  if (/\b(docker|podman)\b/.test(lower)) return 'docker';
  if (/\bdeno\b/.test(lower)) return 'deno';
  if (/\b(bun|bunx)\b/.test(lower)) return 'bun';
  if (/\b(cargo|rustc)\b/.test(lower)) return 'rust';
  if (/\b(java|mvn|mvnw|gradle|gradlew)\b/.test(lower)) return 'java';
  if (/\b(php|artisan)\b/.test(lower)) return 'php';
  if (/\bdotnet\b/.test(lower)) return 'dotnet';
  if (/\b(ruby|rails|bundle|puma)\b/.test(lower)) return 'ruby';
  if (/\b(pwsh|powershell)\b/.test(lower)) return 'powershell';
  if (/\b(bash)\b/.test(lower)) return 'bash';
  if (/\b(python|python3|uvicorn|gunicorn|flask|django|poetry|pytest|pipenv)\b/.test(lower)) return 'python';
  if (/\bgo\s+(run|build|test)\b/.test(lower)) return 'go';
  if (/\b(node|npm|npx|pnpm|yarn|tsx|ts-node|vite|next|nuxt|nodemon|nest)\b/.test(lower)) return 'node';
  return fallback;
}

export function inferPortFromText(text: string): number | null {
  const patterns = [
    /(?:--port|-p)\s*[=\s]\s*(\d{2,5})/i,
    /\bPORT\s*=\s*(\d{2,5})/i,
    /:(\d{4,5})\b/,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m?.[1]) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n >= 1 && n <= 65535) return n;
    }
  }
  const lower = text.toLowerCase();
  if (/\bvite\b/.test(lower)) return 5173;
  if (/\bnext\s+dev\b/.test(lower)) return 3000;
  if (/\buvicorn\b/.test(lower)) return 8000;
  return null;
}

function isLikelyServerScript(scriptName: string, command: string): boolean {
  const nameLower = scriptName.toLowerCase();
  if (/^(dev|start|serve|preview|watch|server|api|worker|backend|frontend|web|app|studio)/.test(nameLower)) {
    return true;
  }
  if (/^(lint|format|typecheck|check|clean|test|build|tsc|eslint|prettier)/.test(nameLower)) {
    return false;
  }
  return /\b(server|dev|watch|serve|start|uvicorn|gunicorn|vite|next)\b/i.test(command);
}

function toDisplayName(raw: string): string {
  return raw
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

function normalizeServerEntry(
  raw: Record<string, unknown>,
  idx: number,
  defaultCwd: string
): BatchServerDraft | null {
  const command = String(raw.command || raw.cmd || raw.script || '').trim();
  const name = String(raw.name || raw.title || `Service ${idx + 1}`).trim();
  if (!command || !name) return null;

  const validRuntimes = new Set<ServerRuntime>([
    'node',
    'python',
    'bun',
    'deno',
    'go',
    'rust',
    'java',
    'php',
    'dotnet',
    'ruby',
    'ollama',
    'redis',
    'postgres',
    'mysql',
    'mongodb',
    'sqlite',
    'qdrant',
    'nginx',
    'powershell',
    'bash',
    'docker',
    'custom',
  ]);
  const rawRuntime = typeof raw.runtime === 'string' ? (raw.runtime as ServerRuntime) : undefined;
  const runtime = rawRuntime && validRuntimes.has(rawRuntime)
    ? rawRuntime
    : inferRuntimeFromCommand(command);

  const rawPort = raw.port !== undefined && raw.port !== null && String(raw.port) !== ''
    ? Number(raw.port)
    : inferPortFromText(command);
  const port = rawPort !== null && Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : null;

  return {
    key: `srv-${idx}-${name}`,
    selected: raw.selected !== undefined ? Boolean(raw.selected) : true,
    name,
    runtime,
    command,
    cwd: String(raw.cwd || raw.workingDir || defaultCwd || '.').trim() || '.',
    port,
    autoRestart: raw.autoRestart !== undefined ? Boolean(raw.autoRestart) : true,
    ramLimitMb: Number(raw.ramLimitMb) > 0 ? Number(raw.ramLimitMb) : 1024,
    sourceLabel: typeof raw.sourceLabel === 'string' ? raw.sourceLabel : undefined,
  };
}

function parseDockerComposeYaml(raw: string, defaultCwd: string): BatchServerDraft[] {
  const lines = raw.split(/\r?\n/);
  const services: Array<{
    name: string;
    image?: string;
    command?: string;
    port?: number | null;
    cwd?: string;
  }> = [];

  let inServices = false;
  let servicesIndent = -1;
  let currentService: (typeof services)[number] | null = null;
  let currentServiceIndent = -1;
  let inPortsList = false;

  for (const rawLine of lines) {
    if (!rawLine.trim() || rawLine.trim().startsWith('#')) continue;
    const indent = rawLine.search(/\S/);
    const trimmed = rawLine.trim();

    if (!inServices) {
      if (/^services\s*:\s*$/.test(trimmed)) {
        inServices = true;
        servicesIndent = indent;
      }
      continue;
    }

    if (indent <= servicesIndent && /^[a-zA-Z0-9_-]+\s*:/.test(trimmed)) {
      break; // left services block
    }

    if (currentService === null || indent <= currentServiceIndent) {
      const m = trimmed.match(/^([a-zA-Z0-9._-]+)\s*:\s*$/);
      if (m) {
        currentService = { name: m[1] };
        currentServiceIndent = indent;
        services.push(currentService);
        inPortsList = false;
      }
      continue;
    }

    if (inPortsList && trimmed.startsWith('-')) {
      const portMatch = trimmed.match(/(\d{2,5})(?::\d{2,5})?/);
      if (portMatch && currentService.port == null) {
        const p = Number(portMatch[1]);
        if (p >= 1 && p <= 65535) currentService.port = p;
      }
      continue;
    }
    inPortsList = false;

    const kv = trimmed.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    const [, key, valRaw] = kv;
    const val = valRaw.replace(/^["']|["']$/g, '').trim();

    if (key === 'image' && val) {
      currentService.image = val;
    } else if (key === 'command' && val) {
      currentService.command = val.replace(/^\[|\]$/g, '').replace(/["',]/g, ' ').replace(/\s+/g, ' ').trim();
    } else if (key === 'working_dir' && val) {
      currentService.cwd = val.replace(/^\/+/, '') || defaultCwd;
    } else if (key === 'ports') {
      if (val) {
        const portMatch = val.match(/(\d{2,5})(?::\d{2,5})?/);
        if (portMatch) {
          const p = Number(portMatch[1]);
          if (p >= 1 && p <= 65535) currentService.port = p;
        }
      } else {
        inPortsList = true;
      }
    }
  }

  return services.map((svc, idx) => {
    const cmd = svc.command || (svc.image ? `docker run --rm ${svc.image}` : `docker compose up ${svc.name}`);
    const runtimeHint = `${svc.image || ''} ${cmd}`;
    return {
      key: `compose-${idx}-${svc.name}`,
      selected: true,
      name: toDisplayName(svc.name),
      runtime: inferRuntimeFromCommand(runtimeHint, 'docker'),
      command: cmd,
      cwd: svc.cwd || defaultCwd || '.',
      port: svc.port ?? inferPortFromText(cmd),
      autoRestart: true,
      ramLimitMb: 1024,
      sourceLabel: svc.image ? `docker: ${svc.image}` : 'docker-compose service',
    };
  });
}

function parseProcfile(raw: string, defaultCwd: string): BatchServerDraft[] {
  const lines = raw.split(/\r?\n/);
  const drafts: BatchServerDraft[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.+)$/);
    if (!m) continue;
    const [, procName, cmd] = m;
    const command = cmd.trim();
    drafts.push({
      key: `proc-${i}-${procName}`,
      selected: true,
      name: toDisplayName(procName),
      runtime: inferRuntimeFromCommand(command),
      command,
      cwd: defaultCwd || '.',
      port: inferPortFromText(command),
      autoRestart: true,
      ramLimitMb: 1024,
      sourceLabel: `Procfile:${procName}`,
    });
  }
  return drafts;
}

export function parseImportPayload(
  raw: string,
  filename = '',
  defaultCwd = '.'
): ParsedConfigResult {
  const trimmed = raw.trim();
  const warnings: string[] = [];
  if (!trimmed) {
    return {
      format: 'unknown',
      suggestedGroupName: '',
      servers: [],
      envVarsCount: 0,
      groupsCount: 0,
      remotesCount: 0,
      hasFullBackup: false,
      warnings: [],
    };
  }

  const lowerFile = filename.toLowerCase();

  // 1. Try JSON formats first
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;

      // Array of server configs
      if (Array.isArray(parsed)) {
        const servers = parsed
          .map((item, idx) =>
            item && typeof item === 'object'
              ? normalizeServerEntry(item as Record<string, unknown>, idx, defaultCwd)
              : null
          )
          .filter((x): x is BatchServerDraft => Boolean(x));

        return {
          format: 'servers-array',
          suggestedGroupName: filename ? toDisplayName(filename.replace(/\.json$/i, '')) : 'Imported Batch',
          servers,
          envVarsCount: 0,
          groupsCount: 0,
          remotesCount: 0,
          hasFullBackup: false,
          warnings: servers.length === 0 ? ['JSON array contained no valid { name, command } server entries.'] : [],
        };
      }

      if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;

        // ServerHub backup JSON ({ servers, groups, settings, remotes, envVars })
        if (Array.isArray(obj.servers)) {
          const servers = obj.servers
            .map((item, idx) =>
              item && typeof item === 'object'
                ? normalizeServerEntry(item as Record<string, unknown>, idx, defaultCwd)
                : null
            )
            .filter((x): x is BatchServerDraft => Boolean(x));

          const groupsCount = Array.isArray(obj.groups) ? obj.groups.length : 0;
          const remotesCount = Array.isArray(obj.remotes) ? obj.remotes.length : 0;
          const envVarsCount = Array.isArray(obj.envVars) ? obj.envVars.length : 0;
          const hasFullBackup = Boolean(obj.settings || groupsCount || remotesCount || envVarsCount);

          return {
            format: 'serverhub-json',
            suggestedGroupName: '',
            servers,
            envVarsCount,
            groupsCount,
            remotesCount,
            hasFullBackup,
            warnings,
          };
        }

        // package.json ({ name, scripts: { ... } })
        if (obj.scripts && typeof obj.scripts === 'object' && !Array.isArray(obj.scripts)) {
          const scripts = obj.scripts as Record<string, unknown>;
          const pkgName = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : 'node-project';
          const pkgManager = typeof obj.packageManager === 'string' ? obj.packageManager.toLowerCase() : '';
          const depsText = JSON.stringify({
            deps: obj.dependencies || {},
            devDeps: obj.devDependencies || {},
            scripts,
          }).toLowerCase();
          const usesBun = pkgManager.startsWith('bun') || /\bbun\b/.test(depsText);

          const servers: BatchServerDraft[] = [];
          Object.entries(scripts).forEach(([scriptName, rawCmd], idx) => {
            if (typeof rawCmd !== 'string' || !rawCmd.trim()) return;
            const runner = usesBun
              ? `bun run ${scriptName}`
              : scriptName === 'start'
              ? 'npm start'
              : `npm run ${scriptName}`;
            const runtime = inferRuntimeFromCommand(`${runner} ${rawCmd}`, usesBun ? 'bun' : 'node');
            const port = inferPortFromText(rawCmd);
            servers.push({
              key: `pkg-${idx}-${scriptName}`,
              selected: isLikelyServerScript(scriptName, rawCmd),
              name: `${toDisplayName(pkgName)} (${scriptName})`,
              runtime,
              command: runner,
              cwd: defaultCwd || '.',
              port,
              autoRestart: isLikelyServerScript(scriptName, rawCmd),
              ramLimitMb: 1024,
              sourceLabel: `script: ${rawCmd}`,
            });
          });

          if (servers.length > 0 && servers.every((s) => !s.selected)) {
            servers[0].selected = true;
          }

          return {
            format: 'package-json',
            suggestedGroupName: toDisplayName(pkgName),
            servers,
            envVarsCount: 0,
            groupsCount: 0,
            remotesCount: 0,
            hasFullBackup: false,
            warnings: servers.length === 0 ? ['No scripts found inside package.json.'] : [],
          };
        }

        // Generic { services: { name: { command, port, ... } } }
        if (obj.services && typeof obj.services === 'object' && !Array.isArray(obj.services)) {
          const entries = Object.entries(obj.services as Record<string, unknown>);
          const servers = entries
            .map(([svcName, cfg], idx) => {
              if (!cfg || typeof cfg !== 'object') return null;
              return normalizeServerEntry(
                { name: toDisplayName(svcName), ...(cfg as Record<string, unknown>) },
                idx,
                defaultCwd
              );
            })
            .filter((x): x is BatchServerDraft => Boolean(x));
          return {
            format: 'servers-array',
            suggestedGroupName: 'Imported Services',
            servers,
            envVarsCount: 0,
            groupsCount: 0,
            remotesCount: 0,
            hasFullBackup: false,
            warnings,
          };
        }
      }
    } catch (err) {
      return {
        format: 'unknown',
        suggestedGroupName: '',
        servers: [],
        envVarsCount: 0,
        groupsCount: 0,
        remotesCount: 0,
        hasFullBackup: false,
        warnings: [`JSON syntax error: ${err instanceof Error ? err.message : 'Unable to parse JSON'}`],
      };
    }
  }

  // 2. Docker Compose YAML
  if (lowerFile.endsWith('.yml') || lowerFile.endsWith('.yaml') || /^services\s*:/m.test(trimmed)) {
    const servers = parseDockerComposeYaml(trimmed, defaultCwd);
    return {
      format: 'docker-compose',
      suggestedGroupName: 'Docker Compose Stack',
      servers,
      envVarsCount: 0,
      groupsCount: 0,
      remotesCount: 0,
      hasFullBackup: false,
      warnings: servers.length === 0 ? ['No services found under a services: YAML block.'] : [],
    };
  }

  // 3. Procfile
  if (lowerFile.includes('procfile') || /^[a-zA-Z0-9_-]+\s*:\s+\S+/m.test(trimmed)) {
    const servers = parseProcfile(trimmed, defaultCwd);
    if (servers.length > 0) {
      return {
        format: 'procfile',
        suggestedGroupName: 'Procfile Stack',
        servers,
        envVarsCount: 0,
        groupsCount: 0,
        remotesCount: 0,
        hasFullBackup: false,
        warnings,
      };
    }
  }

  return {
    format: 'unknown',
    suggestedGroupName: '',
    servers: [],
    envVarsCount: 0,
    groupsCount: 0,
    remotesCount: 0,
    hasFullBackup: false,
    warnings: [
      'Unrecognized format. Supported inputs: package.json, ServerHub JSON, JSON server array, docker-compose.yml, or Procfile.',
    ],
  };
}

function sortObjectKeysDeep(val: unknown): unknown {
  if (Array.isArray(val)) return val.map(sortObjectKeysDeep);
  if (val && typeof val === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(val as Record<string, unknown>).sort()) {
      sorted[key] = sortObjectKeysDeep((val as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return val;
}

export function formatJsonString(
  raw: string,
  indent = 2,
  sortKeys = false
): { formatted: string; lineCount: number; byteSize: number } {
  const parsed = JSON.parse(raw);
  const normalized = sortKeys ? sortObjectKeysDeep(parsed) : parsed;
  const formatted = JSON.stringify(normalized, null, indent);
  return {
    formatted,
    lineCount: formatted.split('\n').length,
    byteSize: formatted.length,
  };
}

export function minifyJsonString(raw: string): { formatted: string; lineCount: number; byteSize: number } {
  const parsed = JSON.parse(raw);
  const formatted = JSON.stringify(parsed);
  return {
    formatted,
    lineCount: 1,
    byteSize: formatted.length,
  };
}

export function validateJsonString(raw: string): {
  valid: boolean;
  error?: string;
  kind?: string;
  serverCount?: number;
} {
  if (!raw.trim()) {
    return { valid: false, error: 'JSON editor is empty.' };
  }
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return {
        valid: true,
        kind: `JSON Array (${parsed.length} items)`,
        serverCount: parsed.filter((x) => x && typeof x === 'object' && 'command' in x).length,
      };
    }
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.servers)) {
        return { valid: true, kind: 'ServerHub Config', serverCount: obj.servers.length };
      }
      if (obj.scripts && typeof obj.scripts === 'object') {
        const count = Object.keys(obj.scripts as Record<string, unknown>).length;
        return { valid: true, kind: `package.json (${count} scripts)`, serverCount: count };
      }
      return { valid: true, kind: `JSON Object (${Object.keys(obj).length} keys)` };
    }
    return { valid: true, kind: typeof parsed };
  } catch (err) {
    return { valid: false, error: err instanceof Error ? err.message : 'Invalid JSON' };
  }
}

export function draftsToJson(drafts: BatchServerDraft[], existingServers?: ManagedServer[]): string {
  const payload = drafts
    .filter((d) => d.name.trim() && d.command.trim())
    .map((d) => ({
      name: d.name.trim(),
      runtime: d.runtime,
      command: d.command.trim(),
      cwd: d.cwd.trim() || '.',
      port: d.port,
      autoRestart: d.autoRestart,
      ramLimitMb: d.ramLimitMb || 1024,
    }));

  if (existingServers && payload.length === 0) {
    return JSON.stringify(
      {
        servers: existingServers.map((s) => ({
          id: s.id,
          name: s.name,
          runtime: s.runtime,
          command: s.command,
          cwd: s.cwd,
          port: s.port,
          groupId: s.groupId,
          autoRestart: s.autoRestart,
          ramLimitMb: s.ramLimitMb,
        })),
      },
      null,
      2
    );
  }

  return JSON.stringify({ servers: payload }, null, 2);
}
