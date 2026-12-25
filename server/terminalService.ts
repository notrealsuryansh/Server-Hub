import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WORKSPACE_ROOT } from './fileService';

export type TerminalEvent =
  | { type: 'data'; chunk: string }
  | {
      type: 'meta';
      cwd: string;
      shell: string;
      running: boolean;
      exited: boolean;
      exitCode: number | null;
    }
  | { type: 'clear' };

export interface TerminalSessionSummary {
  id: string;
  title: string;
  createdAt: string;
  history: string;
  cwd: string;
  shell: string;
  running: boolean;
  exited: boolean;
  exitCode: number | null;
  commands: string[];
}

interface TerminalSession {
  id: string;
  title: string;
  shell: string;
  isWin: boolean;
  cwd: string;
  running: boolean;
  exited: boolean;
  exitCode: number | null;
  process: ChildProcessWithoutNullStreams;
  buffer: string[];
  bufferBytes: number;
  commands: string[];
  listeners: Set<(event: TerminalEvent) => void>;
  createdAt: string;
  pendingSentinel: string | null;
  lineRemainder: string;
  activeSince: number | null;
}

const MAX_BUFFER_BYTES = 450_000;
const MAX_BUFFER_CHUNKS = 3000;
const MAX_COMMANDS_HISTORY = 200;

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

function getShellConfig(): { bin: string; args: string[]; label: string; isWin: boolean } {
  const isWin = process.platform === 'win32';
  if (isWin) {
    const comspec = process.env.COMSPEC || 'cmd.exe';
    return {
      bin: comspec,
      args: ['/Q', '/D'],
      label: path.basename(comspec),
      isWin: true,
    };
  }
  const preferred = process.env.SHELL;
  const candidate = preferred && /bash|zsh|sh$/.test(preferred) && fs.existsSync(preferred) ? preferred : '/bin/bash';
  const isBash = path.basename(candidate) === 'bash';
  const isZsh = path.basename(candidate) === 'zsh';
  return {
    bin: candidate,
    args: isBash ? ['--noprofile', '--norc'] : isZsh ? ['-f'] : [],
    label: path.basename(candidate),
    isWin: false,
  };
}

function signalProcessGroup(proc: ChildProcessWithoutNullStreams, signal: NodeJS.Signals) {
  if (!proc.pid) return;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    } else {
      process.kill(-proc.pid, signal);
    }
  } catch {
    try {
      proc.kill(signal);
    } catch {
      // ignore
    }
  }
}

function interruptChildProcesses(proc: ChildProcessWithoutNullStreams): boolean {
  if (!proc.pid) return false;
  if (process.platform === 'win32') {
    try {
      const out = spawnSync(
        'powershell',
        [
          '-NoProfile',
          '-Command',
          `Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq ${proc.pid} } | ForEach-Object { taskkill /PID $_.ProcessId /T /F | Out-Null }`,
        ],
        { stdio: 'ignore', windowsHide: true }
      );
      return out.status === 0;
    } catch {
      return false;
    }
  }

  // POSIX: interrupt only child processes of the shell so the interactive shell stays alive
  try {
    const res = spawnSync('pkill', ['-INT', '-P', String(proc.pid)], { stdio: 'ignore' });
    if (res.status === 0) return true;
  } catch {
    // fallback to /proc scanning on Linux
  }
  try {
    const pids = fs.readdirSync('/proc').filter((p) => /^\d+$/.test(p));
    let killed = false;
    for (const p of pids) {
      try {
        const stat = fs.readFileSync(`/proc/${p}/stat`, 'utf8');
        const closeParen = stat.lastIndexOf(')');
        if (closeParen === -1) continue;
        const fields = stat.slice(closeParen + 2).split(' ');
        const ppid = Number(fields[1]);
        if (ppid === proc.pid) {
          process.kill(Number(p), 'SIGINT');
          killed = true;
        }
      } catch {
        // process exited while scanning
      }
    }
    return killed;
  } catch {
    return false;
  }
}

export class TerminalService {
  private sessions = new Map<string, TerminalSession>();

  private spawnIntoSession(
    id: string,
    title: string,
    initialCwd: string,
    existingCommands: string[] = [],
    existingListeners: Set<(event: TerminalEvent) => void> = new Set(),
    bannerPrefix?: string
  ): TerminalSession {
    const shellCfg = getShellConfig();
    const safeCwd = fs.existsSync(initialCwd) ? initialCwd : WORKSPACE_ROOT;

    const proc = spawn(shellCfg.bin, shellCfg.args, {
      cwd: safeCwd,
      shell: false,
      detached: !shellCfg.isWin,
      env: {
        ...process.env,
        TERM: 'xterm-256color',
        COLORTERM: 'truecolor',
        FORCE_COLOR: '1',
        CLICOLOR: '1',
        PS1: '',
        PS2: '',
      },
    });

    if (shellCfg.isWin) {
      try {
        proc.stdin.write('@echo off\r\n');
      } catch {
        // ignore
      }
    }

    const banner = bannerPrefix
      ? `${bannerPrefix}\n`
      : `\x1b[2mServerHub shell ready · ${safeCwd}\x1b[0m\n`;

    const session: TerminalSession = {
      id,
      title,
      shell: shellCfg.label,
      isWin: shellCfg.isWin,
      cwd: safeCwd,
      running: false,
      exited: false,
      exitCode: null,
      process: proc,
      buffer: [banner],
      bufferBytes: Buffer.byteLength(banner, 'utf8'),
      commands: existingCommands,
      listeners: existingListeners,
      createdAt: new Date().toISOString(),
      pendingSentinel: null,
      lineRemainder: '',
      activeSince: null,
    };

    const emit = (ev: TerminalEvent) => {
      for (const fn of session.listeners) {
        try {
          fn(ev);
        } catch {
          // ignore broken listener
        }
      }
    };

    const emitMeta = () => {
      emit({
        type: 'meta',
        cwd: session.cwd,
        shell: session.shell,
        running: session.running,
        exited: session.exited,
        exitCode: session.exitCode,
      });
    };

    const appendOutput = (text: string) => {
      if (!text) return;
      session.buffer.push(text);
      session.bufferBytes += Buffer.byteLength(text, 'utf8');
      while (
        session.buffer.length > MAX_BUFFER_CHUNKS ||
        (session.bufferBytes > MAX_BUFFER_BYTES && session.buffer.length > 1)
      ) {
        const dropped = session.buffer.shift();
        if (dropped) session.bufferBytes -= Buffer.byteLength(dropped, 'utf8');
      }
      emit({ type: 'data', chunk: text });
    };

    const handleStdoutChunk = (data: Buffer) => {
      const normalized = normalizeNewlines(data.toString('utf8'));
      const sentinel = session.pendingSentinel;
      if (!sentinel) {
        appendOutput(normalized);
        return;
      }

      const combined = session.lineRemainder + normalized;
      const lines = combined.split('\n');
      session.lineRemainder = lines.pop() ?? '';

      const outParts: string[] = [];
      let foundSentinel = false;
      for (const line of lines) {
        const idx = line.indexOf(sentinel);
        if (idx !== -1) {
          if (idx > 0) outParts.push(line.slice(0, idx) + '\n');
          const payload = line.slice(idx + sentinel.length);
          const colonIdx = payload.indexOf(':');
          if (colonIdx !== -1) {
            const parsedCode = Number(payload.slice(0, colonIdx).trim());
            const parsedCwd = payload.slice(colonIdx + 1).trim();
            if (!Number.isNaN(parsedCode)) session.exitCode = parsedCode;
            if (parsedCwd && fs.existsSync(parsedCwd)) {
              session.cwd = parsedCwd;
            }
          }
          session.pendingSentinel = null;
          session.running = false;
          session.activeSince = null;
          foundSentinel = true;
        } else {
          outParts.push(line + '\n');
        }
      }

      if (outParts.length > 0) {
        appendOutput(outParts.join(''));
      }

      // If remainder does not look like a partial sentinel prefix, flush it promptly for interactive output
      if (!foundSentinel && session.lineRemainder) {
        const couldBeSentinel =
          sentinel.startsWith(session.lineRemainder) || session.lineRemainder.includes(sentinel);
        if (!couldBeSentinel) {
          appendOutput(session.lineRemainder);
          session.lineRemainder = '';
        }
      } else if (foundSentinel && session.lineRemainder) {
        appendOutput(session.lineRemainder);
        session.lineRemainder = '';
      }

      if (foundSentinel) emitMeta();
    };

    proc.stdout.on('data', handleStdoutChunk);
    proc.stderr.on('data', (data: Buffer) => {
      appendOutput(normalizeNewlines(data.toString('utf8')));
    });

    proc.on('error', (err) => {
      appendOutput(`\x1b[31m[Shell spawn error: ${err.message}]\x1b[0m\n`);
      session.exited = true;
      session.running = false;
      session.pendingSentinel = null;
      emitMeta();
    });

    proc.on('exit', (code) => {
      // Only update state if this process is still the active process for the session
      if (session.process !== proc) return;
      if (session.lineRemainder) {
        appendOutput(session.lineRemainder);
        session.lineRemainder = '';
      }
      session.exited = true;
      session.running = false;
      session.exitCode = code ?? 0;
      session.pendingSentinel = null;
      appendOutput(`\n\x1b[2m[Process exited with code ${code ?? 0}]\x1b[0m\n`);
      emitMeta();
    });

    this.sessions.set(id, session);
    return session;
  }

  private nextTitle(): string {
    let idx = 1;
    const used = new Set(Array.from(this.sessions.values()).map((s) => s.title));
    while (used.has(`Shell ${idx}`)) idx += 1;
    return `Shell ${idx}`;
  }

  createSession(title?: string, requestedCwd?: string): TerminalSessionSummary {
    const id = crypto.randomUUID();
    let targetCwd = WORKSPACE_ROOT;
    if (requestedCwd && requestedCwd.trim()) {
      const candidate = path.isAbsolute(requestedCwd.trim())
        ? requestedCwd.trim()
        : path.resolve(WORKSPACE_ROOT, requestedCwd.trim());
      if (fs.existsSync(candidate)) {
        try {
          if (fs.statSync(candidate).isDirectory()) targetCwd = candidate;
        } catch {
          targetCwd = WORKSPACE_ROOT;
        }
      }
    }
    const session = this.spawnIntoSession(id, title?.trim() || this.nextTitle(), targetCwd);
    return this.toSummary(session);
  }

  private toSummary(s: TerminalSession): TerminalSessionSummary {
    return {
      id: s.id,
      title: s.title,
      createdAt: s.createdAt,
      history: s.buffer.join(''),
      cwd: s.cwd,
      shell: s.shell,
      running: s.running,
      exited: s.exited,
      exitCode: s.exitCode,
      commands: s.commands,
    };
  }

  listSessions(): TerminalSessionSummary[] {
    return Array.from(this.sessions.values()).map((s) => this.toSummary(s));
  }

  getHistory(id: string): string | null {
    const s = this.sessions.get(id);
    return s ? s.buffer.join('') : null;
  }

  getMeta(id: string) {
    const s = this.sessions.get(id);
    if (!s) return null;
    return {
      cwd: s.cwd,
      shell: s.shell,
      running: s.running,
      exited: s.exited,
      exitCode: s.exitCode,
    };
  }

  private emit(s: TerminalSession, event: TerminalEvent) {
    for (const fn of s.listeners) {
      try {
        fn(event);
      } catch {
        // ignore
      }
    }
  }

  private formatPrompt(s: TerminalSession): string {
    const home = os.homedir();
    const display = home && s.cwd.startsWith(home) ? `~${s.cwd.slice(home.length) || '/'}` : s.cwd;
    return `\x1b[36m${display}\x1b[0m \x1b[1;32m$\x1b[0m`;
  }

  writeCommand(id: string, command: string): boolean {
    const s = this.sessions.get(id);
    if (!s || s.exited || s.process.exitCode !== null || s.process.killed) return false;

    const trimmed = command.trim();
    if (trimmed === 'clear' || trimmed === 'cls') {
      this.clearBuffer(id);
      return true;
    }

    if (trimmed) {
      if (s.commands[s.commands.length - 1] !== command) {
        s.commands.push(command);
        if (s.commands.length > MAX_COMMANDS_HISTORY) {
          s.commands.splice(0, s.commands.length - MAX_COMMANDS_HISTORY);
        }
      }
    }

    const echo = trimmed ? `${this.formatPrompt(s)} ${command}\n` : `${this.formatPrompt(s)}\n`;
    s.buffer.push(echo);
    s.bufferBytes += Buffer.byteLength(echo, 'utf8');
    this.emit(s, { type: 'data', chunk: echo });

    if (!trimmed) {
      return true;
    }

    const sentinel = `__SH_DONE_${crypto.randomBytes(6).toString('hex')}__`;
    s.pendingSentinel = sentinel;
    s.lineRemainder = '';
    s.running = true;
    s.activeSince = Date.now();
    this.emit(s, {
      type: 'meta',
      cwd: s.cwd,
      shell: s.shell,
      running: true,
      exited: s.exited,
      exitCode: s.exitCode,
    });

    try {
      if (s.isWin) {
        s.process.stdin.write(`${command}\r\necho ${sentinel}%ERRORLEVEL%:%CD%\r\n`);
      } else {
        s.process.stdin.write(`${command}\n__sh_rc=$?; printf '\\n%s%d:%s\\n' '${sentinel}' "$__sh_rc" "$PWD"\n`);
      }
    } catch (err) {
      const msg = `\x1b[31m[Failed to write to shell: ${err instanceof Error ? err.message : String(err)}]\x1b[0m\n`;
      s.buffer.push(msg);
      s.bufferBytes += Buffer.byteLength(msg, 'utf8');
      s.running = false;
      s.pendingSentinel = null;
      this.emit(s, { type: 'data', chunk: msg });
      this.emit(s, {
        type: 'meta',
        cwd: s.cwd,
        shell: s.shell,
        running: false,
        exited: s.exited,
        exitCode: s.exitCode,
      });
      return false;
    }
    return true;
  }

  interruptSession(id: string): boolean {
    const s = this.sessions.get(id);
    if (!s || s.exited) return false;
    const hitChild = interruptChildProcesses(s.process);
    const notice = `\x1b[33m^C\x1b[0m\n`;
    s.buffer.push(notice);
    s.bufferBytes += Buffer.byteLength(notice, 'utf8');
    this.emit(s, { type: 'data', chunk: notice });
    if (!hitChild) {
      s.running = false;
      s.pendingSentinel = null;
      this.emit(s, {
        type: 'meta',
        cwd: s.cwd,
        shell: s.shell,
        running: false,
        exited: s.exited,
        exitCode: s.exitCode,
      });
    }
    return true;
  }

  clearBuffer(id: string): boolean {
    const s = this.sessions.get(id);
    if (!s) return false;
    s.buffer = [];
    s.bufferBytes = 0;
    s.lineRemainder = '';
    this.emit(s, { type: 'clear' });
    return true;
  }

  restartSession(id: string): TerminalSessionSummary | null {
    const prev = this.sessions.get(id);
    if (!prev) return null;
    const oldProc = prev.process;
    const prevCwd = prev.cwd;
    const prevTitle = prev.title;
    const prevCommands = [...prev.commands];
    const prevListeners = new Set(prev.listeners);

    // Replace process safely without firing stale exit into the new session
    prev.process = null as unknown as ChildProcessWithoutNullStreams;
    signalProcessGroup(oldProc, 'SIGTERM');

    const fresh = this.spawnIntoSession(
      id,
      prevTitle,
      prevCwd,
      prevCommands,
      prevListeners,
      `\x1b[2mServerHub shell restarted · ${prevCwd}\x1b[0m`
    );
    this.emit(fresh, { type: 'clear' });
    this.emit(fresh, { type: 'data', chunk: fresh.buffer.join('') });
    this.emit(fresh, {
      type: 'meta',
      cwd: fresh.cwd,
      shell: fresh.shell,
      running: false,
      exited: false,
      exitCode: null,
    });
    return this.toSummary(fresh);
  }

  completeInput(id: string, input: string): { replacement: string | null; candidates: string[] } {
    const s = this.sessions.get(id);
    if (!s) return { replacement: null, candidates: [] };

    const match = input.match(/^(.*?)([^\s'"]*)$/);
    const prefix = match ? match[1] : '';
    const token = match ? match[2] : input;
    if (!token && !prefix) return { replacement: null, candidates: [] };

    const slashIdx = Math.max(token.lastIndexOf('/'), token.lastIndexOf('\\'));
    const dirPart = slashIdx >= 0 ? token.slice(0, slashIdx + 1) : '';
    const basePart = slashIdx >= 0 ? token.slice(slashIdx + 1) : token;

    const expandedDir = dirPart.startsWith('~')
      ? path.join(os.homedir(), dirPart.slice(1))
      : path.resolve(s.cwd, dirPart || '.');

    try {
      if (!fs.existsSync(expandedDir) || !fs.statSync(expandedDir).isDirectory()) {
        return { replacement: null, candidates: [] };
      }
      const entries = fs.readdirSync(expandedDir, { withFileTypes: true });
      const matches = entries
        .filter((e) => {
          if (basePart && !e.name.startsWith(basePart)) return false;
          if (!basePart && e.name.startsWith('.')) return false;
          return true;
        })
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, 40)
        .map((e) => `${e.name}${e.isDirectory() ? '/' : ''}`);

      if (matches.length === 0) return { replacement: null, candidates: [] };
      if (matches.length === 1) {
        return {
          replacement: `${prefix}${dirPart}${matches[0]}`,
          candidates: matches,
        };
      }

      // Compute longest common prefix among candidates
      let lcp = matches[0];
      for (let i = 1; i < matches.length; i++) {
        let j = 0;
        while (j < lcp.length && j < matches[i].length && lcp[j] === matches[i][j]) j++;
        lcp = lcp.slice(0, j);
      }
      const completedToken = `${dirPart}${lcp}`;
      return {
        replacement: completedToken.length > token.length ? `${prefix}${completedToken}` : null,
        candidates: matches,
      };
    } catch {
      return { replacement: null, candidates: [] };
    }
  }

  subscribe(id: string, fn: (chunk: string) => void): (() => void) | null {
    return this.subscribeEvents(id, (ev) => {
      if (ev.type === 'data') fn(ev.chunk);
    });
  }

  subscribeEvents(id: string, fn: (ev: TerminalEvent) => void): (() => void) | null {
    const s = this.sessions.get(id);
    if (!s) return null;
    s.listeners.add(fn);
    return () => s.listeners.delete(fn);
  }

  closeSession(id: string) {
    const s = this.sessions.get(id);
    if (!s) return;
    const proc = s.process;
    s.process = null as unknown as ChildProcessWithoutNullStreams;
    this.sessions.delete(id);
    signalProcessGroup(proc, 'SIGTERM');
    if (process.platform !== 'win32') {
      const timer = setTimeout(() => {
        if (proc.exitCode === null) signalProcessGroup(proc, 'SIGKILL');
      }, 600);
      timer.unref?.();
    }
  }

  closeAll() {
    for (const id of Array.from(this.sessions.keys())) {
      this.closeSession(id);
    }
  }
}
