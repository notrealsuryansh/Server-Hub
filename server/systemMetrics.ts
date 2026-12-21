import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { promisify } from 'node:util';
import type { HostMetricsSnapshot, PortInfo, ProcessInfo } from '../src/shared/types';

const execFileAsync = promisify(execFile);
const IS_WINDOWS = process.platform === 'win32';
const WINDOWS_POWERSHELL = 'powershell.exe';

interface CpuTimes {
  idle: number;
  total: number;
}

interface RawPort {
  protocol: 'TCP' | 'UDP';
  address: string;
  port: number;
  state: string;
  pid: number | null;
  processName: string;
}

interface WindowsProcessRow {
  pid?: number;
  ppid?: number;
  name?: string;
  ramMb?: number;
  command?: string;
  cpuPercent?: number;
}

interface WindowsPortRow {
  protocol?: string;
  address?: string;
  port?: number;
  state?: string;
  pid?: number;
  processName?: string;
}

let prevCpuTimes: CpuTimes | null = null;
let prevNetSample: { rxBytes: number; txBytes: number; at: number } | null = null;
let cachedPythonVersion: string | null | undefined;

// Windows telemetry spawns PowerShell. Cache slow-moving or expensive probes so the
// 2-second metrics loop stays light on CPU.
const WIN_PROCESS_CACHE_MS = 5000;
const WIN_NET_CACHE_MS = 4000;
const WIN_DISK_CACHE_MS = 60000;
let winProcCache: { at: number; items: ProcessInfo[] } | null = null;
let winNetCache: { at: number; rate: { rxKbps: number; txKbps: number } } | null = null;
let winDiskCache: { at: number; value: { usedGb: number; totalGb: number; percent: number } } | null = null;

const WIN_PORTS_SCRIPT = [
  "$ErrorActionPreference='SilentlyContinue'",
  '$names=@{}',
  'Get-Process | ForEach-Object { $names[$_.Id]=$_.ProcessName }',
  "Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -gt 0 } | ForEach-Object { [pscustomobject]@{ protocol='TCP'; address=[string]$_.LocalAddress; port=[int]$_.LocalPort; state='LISTEN'; pid=[int]$_.OwningProcess; processName=[string]$names[[int]$_.OwningProcess] } | ConvertTo-Json -Compress }",
  "Get-NetUDPEndpoint | Where-Object { $_.LocalPort -gt 0 } | ForEach-Object { [pscustomobject]@{ protocol='UDP'; address=[string]$_.LocalAddress; port=[int]$_.LocalPort; state='UNBOUND'; pid=[int]$_.OwningProcess; processName=[string]$names[[int]$_.OwningProcess] } | ConvertTo-Json -Compress }",
].join('; ');

const WIN_PROCESS_SCRIPT = [
  "$ErrorActionPreference='SilentlyContinue'",
  '$cores=[Environment]::ProcessorCount',
  '$perf=@{}',
  'Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | ForEach-Object { $perf[[int]$_.IDProcess]=[double]$_.PercentProcessorTime }',
  'Get-CimInstance Win32_Process | ForEach-Object { $p=[int]$_.ProcessId; $cpu=0.0; if ($perf.ContainsKey($p)) { $cpu=[math]::Round(($perf[$p]/[math]::Max(1,$cores)),1) }; [pscustomobject]@{ pid=$p; ppid=[int]$_.ParentProcessId; name=[string]$_.Name; ramMb=[math]::Round(([double]$_.WorkingSetSize/1MB),1); command=[string]$_.CommandLine; cpuPercent=$cpu } | ConvertTo-Json -Compress }',
].join('; ');

const WIN_NET_SCRIPT = [
  "$ErrorActionPreference='SilentlyContinue'",
  '$rows=Get-NetAdapterStatistics',
  'if ($rows) { $rx=($rows | Measure-Object -Property ReceivedBytes -Sum).Sum; $tx=($rows | Measure-Object -Property SentBytes -Sum).Sum; [pscustomobject]@{ rx=[double]$rx; tx=[double]$tx } | ConvertTo-Json -Compress }',
].join('; ');

async function runPowerShell(script: string, timeoutMs: number): Promise<string> {
  const { stdout } = await execFileAsync(
    WINDOWS_POWERSHELL,
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true }
  );
  return stdout;
}

function parseJsonLines<T>(stdout: string): T[] {
  const rows: T[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as T;
      if (parsed && typeof parsed === 'object') rows.push(parsed);
    } catch {
      // Ignore malformed lines so a partially failed probe does not drop the whole sample.
    }
  }
  return rows;
}

function getOsUser(): string {
  try {
    return os.userInfo().username || process.env.USERNAME || process.env.USER || 'unknown';
  } catch {
    return process.env.USERNAME || process.env.USER || 'unknown';
  }
}

function readCpuTimes(): CpuTimes {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.irq + cpu.times.idle;
  }
  return { idle, total };
}

async function detectPythonVersion(): Promise<string | null> {
  if (cachedPythonVersion !== undefined) return cachedPythonVersion;
  const candidates: Array<[string, string[]]> = IS_WINDOWS
    ? [['py', ['-3', '--version']], ['python', ['--version']], ['python3', ['--version']]]
    : [['python3', ['--version']], ['python', ['--version']]];
  cachedPythonVersion = null;
  for (const [bin, args] of candidates) {
    try {
      const { stdout, stderr } = await execFileAsync(bin, args, { timeout: 1500, windowsHide: true });
      const out = (stdout || stderr).trim();
      if (out) {
        cachedPythonVersion = out.replace(/^Python\s+/i, '') || null;
        break;
      }
    } catch {
      // Try the next interpreter name.
    }
  }
  return cachedPythonVersion;
}

function readLinuxMemory(): { totalMb: number; usedMb: number; percent: number } {
  const totalBytes = os.totalmem();
  try {
    const meminfo = fs.readFileSync('/proc/meminfo', 'utf8');
    const totalMatch = meminfo.match(/MemTotal:\s+(\d+)\s+kB/);
    const availMatch = meminfo.match(/MemAvailable:\s+(\d+)\s+kB/);
    if (totalMatch && availMatch) {
      const totalKb = Number(totalMatch[1]);
      const availKb = Number(availMatch[1]);
      const usedKb = Math.max(0, totalKb - availKb);
      const totalMb = Math.round(totalKb / 1024);
      const usedMb = Math.round(usedKb / 1024);
      const percent = totalKb > 0 ? Number(((usedKb / totalKb) * 100).toFixed(1)) : 0;
      return { totalMb, usedMb, percent };
    }
  } catch {
    // Fallback to os.freemem
  }
  const freeBytes = os.freemem();
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const totalMb = Math.round(totalBytes / 1024 / 1024);
  const usedMb = Math.round(usedBytes / 1024 / 1024);
  const percent = totalBytes > 0 ? Number(((usedBytes / totalBytes) * 100).toFixed(1)) : 0;
  return { totalMb, usedMb, percent };
}

async function readDiskUsage(): Promise<{ usedGb: number; totalGb: number; percent: number }> {
  if (IS_WINDOWS) {
    const now = Date.now();
    if (winDiskCache && now - winDiskCache.at < WIN_DISK_CACHE_MS) return winDiskCache.value;
    try {
      const root = `${process.env.SystemDrive || 'C:'}\\`;
      const stats = fs.statfsSync(root);
      const totalBytes = Number(stats.blocks) * Number(stats.bsize);
      const freeBytes = Number(stats.bavail) * Number(stats.bsize);
      if (totalBytes > 0) {
        const usedBytes = Math.max(0, totalBytes - freeBytes);
        const value = {
          usedGb: Number((usedBytes / 1024 / 1024 / 1024).toFixed(1)),
          totalGb: Number((totalBytes / 1024 / 1024 / 1024).toFixed(1)),
          percent: Number(((usedBytes / totalBytes) * 100).toFixed(1)),
        };
        winDiskCache = { at: now, value };
        return value;
      }
    } catch {
      // fall through to zeros
    }
    return { usedGb: 0, totalGb: 0, percent: 0 };
  }
  try {
    const { stdout } = await execFileAsync('df', ['-kP', '/'], { timeout: 1500 });
    const lines = stdout.trim().split('\n');
    const parts = lines[lines.length - 1]?.trim().split(/\s+/);
    if (parts && parts.length >= 5) {
      const totalKb = Number(parts[1]);
      const usedKb = Number(parts[2]);
      const totalGb = Number((totalKb / 1024 / 1024).toFixed(1));
      const usedGb = Number((usedKb / 1024 / 1024).toFixed(1));
      const percent = totalKb > 0 ? Number(((usedKb / totalKb) * 100).toFixed(1)) : 0;
      return { usedGb, totalGb, percent };
    }
  } catch {
    // ignore
  }
  return { usedGb: 0, totalGb: 0, percent: 0 };
}

function computeNetworkRate(rxBytes: number, txBytes: number): { rxKbps: number; txKbps: number } {
  const now = Date.now();
  if (prevNetSample) {
    const dtSec = Math.max(0.2, (now - prevNetSample.at) / 1000);
    const rxKbps = Number(Math.max(0, (rxBytes - prevNetSample.rxBytes) / 1024 / dtSec).toFixed(1));
    const txKbps = Number(Math.max(0, (txBytes - prevNetSample.txBytes) / 1024 / dtSec).toFixed(1));
    prevNetSample = { rxBytes, txBytes, at: now };
    return { rxKbps, txKbps };
  }
  prevNetSample = { rxBytes, txBytes, at: now };
  return { rxKbps: 0, txKbps: 0 };
}

async function readNetworkRate(): Promise<{ rxKbps: number; txKbps: number }> {
  if (IS_WINDOWS) {
    const now = Date.now();
    if (winNetCache && now - winNetCache.at < WIN_NET_CACHE_MS) return winNetCache.rate;
    try {
      const stdout = await runPowerShell(WIN_NET_SCRIPT, 5000);
      const trimmed = stdout.trim();
      if (!trimmed) return { rxKbps: 0, txKbps: 0 };
      const parsed = JSON.parse(trimmed) as { rx?: number; tx?: number };
      const rate = computeNetworkRate(Number(parsed.rx) || 0, Number(parsed.tx) || 0);
      winNetCache = { at: now, rate };
      return rate;
    } catch {
      return { rxKbps: 0, txKbps: 0 };
    }
  }
  try {
    const raw = fs.readFileSync('/proc/net/dev', 'utf8');
    const lines = raw.split('\n').slice(2);
    let rxBytes = 0;
    let txBytes = 0;
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('lo:')) continue;
      const parts = trimmed.split(/[:\s]+/);
      if (parts.length >= 10) {
        rxBytes += Number(parts[1]) || 0;
        txBytes += Number(parts[9]) || 0;
      }
    }
    return computeNetworkRate(rxBytes, txBytes);
  } catch {
    return { rxKbps: 0, txKbps: 0 };
  }
}

export async function collectHostMetrics(): Promise<HostMetricsSnapshot> {
  const currentCpu = readCpuTimes();
  let cpuPercent = 0;
  if (prevCpuTimes) {
    const idleDiff = currentCpu.idle - prevCpuTimes.idle;
    const totalDiff = currentCpu.total - prevCpuTimes.total;
    if (totalDiff > 0) {
      cpuPercent = Number(Math.min(100, Math.max(0, ((totalDiff - idleDiff) / totalDiff) * 100)).toFixed(1));
    }
  }
  prevCpuTimes = currentCpu;

  const mem = readLinuxMemory();
  const [disk, net, pythonVersion] = await Promise.all([
    readDiskUsage(),
    readNetworkRate(),
    detectPythonVersion(),
  ]);
  // Windows has no load-average equivalent; report null instead of pretending it is 0.
  const load = IS_WINDOWS ? null : os.loadavg();

  return {
    timestamp: new Date().toISOString(),
    cpuPercent,
    cpuCores: os.cpus().length,
    ramUsedMb: mem.usedMb,
    ramTotalMb: mem.totalMb,
    ramPercent: mem.percent,
    diskUsedGb: disk.usedGb,
    diskTotalGb: disk.totalGb,
    diskPercent: disk.percent,
    loadAvg: load
      ? [Number(load[0].toFixed(2)), Number(load[1].toFixed(2)), Number(load[2].toFixed(2))]
      : null,
    uptimeSeconds: Math.floor(os.uptime()),
    networkRxKbps: net.rxKbps,
    networkTxKbps: net.txKbps,
    platform: os.platform(),
    arch: os.arch(),
    hostname: os.hostname(),
    osRelease: os.release(),
    nodeVersion: process.version,
    pythonVersion,
  };
}

async function listPosixOsProcesses(managedPidMap: Map<number, string>): Promise<ProcessInfo[]> {
  try {
    const { stdout } = await execFileAsync(
      'ps',
      ['-eo', 'pid=,ppid=,user=,pcpu=,rss=,stat=,comm=,args='],
      { timeout: 2500, maxBuffer: 4 * 1024 * 1024 }
    );
    const currentPid = process.pid;
    const results: ProcessInfo[] = [];

    for (const line of stdout.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const match = trimmed.match(/^(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/);
      if (!match) continue;
      const pid = Number(match[1]);
      const ppid = Number(match[2]);
      const user = match[3];
      const rawCpu = Number(match[4]);
      const cpuPercent = Number.isFinite(rawCpu) && rawCpu >= 0 ? rawCpu : null;
      const rawRssKb = Number(match[5]);
      const ramMb = Number.isFinite(rawRssKb) && rawRssKb >= 0 ? Number((rawRssKb / 1024).toFixed(1)) : null;
      const state = match[6];
      const name = match[7];
      const command = match[8] || name;

      const isProtected = pid <= 1 || pid === currentPid || pid === process.ppid || name === 'ps';
      results.push({
        pid,
        ppid,
        name,
        user,
        cpuPercent,
        ramMb,
        state,
        command,
        isProtected,
        managedServerId: managedPidMap.get(pid) ?? null,
      });
    }
    return results;
  } catch {
    return [];
  }
}

async function listWindowsOsProcesses(managedPidMap: Map<number, string>): Promise<ProcessInfo[]> {
  const now = Date.now();
  if (!winProcCache || now - winProcCache.at >= WIN_PROCESS_CACHE_MS) {
    try {
      const stdout = await runPowerShell(WIN_PROCESS_SCRIPT, 8000);
      const rows = parseJsonLines<WindowsProcessRow>(stdout);
      const items: ProcessInfo[] = [];
      const user = getOsUser();

      for (const row of rows) {
        const pid = Number(row.pid);
        // PID 0 is the System Idle Process; its perf counter is idle time, not CPU usage.
        if (!Number.isFinite(pid) || pid <= 0) continue;
        const name = String(row.name || `PID ${pid}`).trim() || `PID ${pid}`;
        const cpuPercent = Number(Math.min(100, Math.max(0, Number(row.cpuPercent) || 0)).toFixed(1));

        const lowerName = name.toLowerCase();
        const isProtected =
          pid <= 1 || pid === process.pid || pid === process.ppid || lowerName === 'powershell.exe';
        items.push({
          pid,
          ppid: Number(row.ppid) || 0,
          name,
          user,
          cpuPercent,
          ramMb: Number(row.ramMb) || 0,
          state: 'Running',
          command: String(row.command || '') || name,
          isProtected,
          managedServerId: managedPidMap.get(pid) ?? null,
        });
      }

      winProcCache = { at: now, items };
    } catch {
      if (!winProcCache) return [];
    }
  }

  const cached = winProcCache;
  if (!cached) return [];
  return cached.items.map((p) => ({
    ...p,
    managedServerId: managedPidMap.get(p.pid) ?? null,
  }));
}

export async function listOsProcesses(managedPidMap: Map<number, string>): Promise<ProcessInfo[]> {
  if (IS_WINDOWS) return listWindowsOsProcesses(managedPidMap);
  return listPosixOsProcesses(managedPidMap);
}

export function killOsProcess(pid: number, signal: 'SIGTERM' | 'SIGKILL' = 'SIGTERM'): { ok: boolean; error?: string } {
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid || pid === process.ppid) {
    return { ok: false, error: 'Protected system or ServerHub controller process cannot be terminated.' };
  }
  try {
    process.kill(pid, signal);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to signal process' };
  }
}

function buildPortInfo(
  rawPorts: RawPort[],
  configuredPorts: Array<{ id: string; port: number | null; pid: number | null }>
): PortInfo[] {
  const seen = new Set<string>();
  const ports: PortInfo[] = [];

  for (const raw of rawPorts) {
    if (!Number.isFinite(raw.port) || raw.port <= 0) continue;
    const address = raw.address || '*';
    const key = `${raw.protocol}:${address}:${raw.port}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const matchingServers = configuredPorts.filter((s) => s.port === raw.port);
    const conflictServerIds = matchingServers.map((s) => s.id);
    const hasConflict =
      matchingServers.length > 1 ||
      matchingServers.some((s) => s.pid !== null && raw.pid !== null && s.pid !== raw.pid);

    ports.push({
      port: raw.port,
      protocol: raw.protocol,
      address,
      state: raw.state,
      pid: raw.pid,
      processName: raw.processName || 'system',
      conflictServerIds,
      hasConflict,
    });
  }
  return ports;
}

async function listPosixActivePorts(): Promise<RawPort[]> {
  const { stdout } = await execFileAsync('ss', ['-tulnp'], { timeout: 2000 });
  const rawPorts: RawPort[] = [];

  for (const line of stdout.split('\n').slice(1)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const cols = trimmed.split(/\s+/);
    if (cols.length < 5) continue;
    const netid = cols[0].toUpperCase();
    const protocol: 'TCP' | 'UDP' = netid.startsWith('UDP') ? 'UDP' : 'TCP';
    const state = cols[1];
    const localAddr = cols[4];

    const lastColon = localAddr.lastIndexOf(':');
    if (lastColon === -1) continue;
    const address = localAddr.slice(0, lastColon).replace(/^\[|\]$/g, '') || '*';
    const port = Number(localAddr.slice(lastColon + 1));
    if (!Number.isFinite(port)) continue;

    const processCol = cols.slice(6).join(' ');
    const pidMatch = processCol.match(/pid=(\d+)/);
    const nameMatch = processCol.match(/"([^"]+)"/);
    rawPorts.push({
      protocol,
      address,
      port,
      state,
      pid: pidMatch ? Number(pidMatch[1]) : null,
      processName: nameMatch ? nameMatch[1] : 'system',
    });
  }
  return rawPorts;
}

async function listWindowsActivePorts(): Promise<RawPort[]> {
  const stdout = await runPowerShell(WIN_PORTS_SCRIPT, 8000);
  return parseJsonLines<WindowsPortRow>(stdout)
    .map((row) => {
      const numericPid = Number(row.pid);
      return {
        protocol: row.protocol === 'UDP' ? ('UDP' as const) : ('TCP' as const),
        address: String(row.address || '*'),
        port: Number(row.port),
        state: String(row.state || 'LISTEN'),
        pid: Number.isFinite(numericPid) && numericPid > 0 ? numericPid : null,
        processName: String(row.processName || 'system') || 'system',
      };
    })
    .filter((p) => Number.isFinite(p.port) && p.port > 0);
}

export async function listActivePorts(
  configuredPorts: Array<{ id: string; port: number | null; pid: number | null }>
): Promise<PortInfo[]> {
  try {
    const rawPorts = IS_WINDOWS ? await listWindowsActivePorts() : await listPosixActivePorts();
    return buildPortInfo(rawPorts, configuredPorts);
  } catch {
    return [];
  }
}
