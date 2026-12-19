import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import crypto from 'node:crypto';
import { WORKSPACE_ROOT } from './fileService';

interface TerminalSession {
  id: string;
  title: string;
  process: ChildProcessWithoutNullStreams;
  buffer: string[];
  listeners: Set<(chunk: string) => void>;
  createdAt: string;
}

export class TerminalService {
  private sessions = new Map<string, TerminalSession>();

  createSession(title?: string): { id: string; title: string; createdAt: string } {
    const id = crypto.randomUUID();
    const isWin = process.platform === 'win32';
    const shellBin = isWin ? process.env.COMSPEC || 'cmd.exe' : '/bin/bash';
    const shellArgs = isWin ? ['/Q'] : ['--noprofile', '--norc'];
    const proc = spawn(shellBin, shellArgs, {
      cwd: WORKSPACE_ROOT,
      shell: false,
      env: {
        ...process.env,
        TERM: 'xterm-256color',
        PS1: '',
      },
    });

    const session: TerminalSession = {
      id,
      title: title || `Shell ${this.sessions.size + 1}`,
      process: proc,
      buffer: [`[ServerHub Shell initialized in ${WORKSPACE_ROOT}]\n`],
      listeners: new Set(),
      createdAt: new Date().toISOString(),
    };

    const pushChunk = (data: Buffer) => {
      const text = data.toString('utf8');
      session.buffer.push(text);
      if (session.buffer.length > 1200) {
        session.buffer.splice(0, session.buffer.length - 1200);
      }
      for (const fn of session.listeners) {
        fn(text);
      }
    };

    proc.stdout.on('data', pushChunk);
    proc.stderr.on('data', pushChunk);
    proc.on('error', (err) => {
      const msg = `\n[Shell spawn error: ${err.message}]\n`;
      session.buffer.push(msg);
      for (const fn of session.listeners) fn(msg);
    });
    proc.on('exit', (code) => {
      const msg = `\n[Process exited with code ${code ?? 0}]\n`;
      session.buffer.push(msg);
      for (const fn of session.listeners) fn(msg);
    });

    this.sessions.set(id, session);
    return { id, title: session.title, createdAt: session.createdAt };
  }

  listSessions() {
    return Array.from(this.sessions.values()).map((s) => ({
      id: s.id,
      title: s.title,
      createdAt: s.createdAt,
      history: s.buffer.join(''),
    }));
  }

  getHistory(id: string): string | null {
    const s = this.sessions.get(id);
    return s ? s.buffer.join('') : null;
  }

  writeCommand(id: string, command: string): boolean {
    const s = this.sessions.get(id);
    if (!s || s.process.killed) return false;
    const echo = `$ ${command}\n`;
    s.buffer.push(echo);
    for (const fn of s.listeners) fn(echo);
    s.process.stdin.write(`${command}\n`);
    return true;
  }

  interruptSession(id: string): boolean {
    const s = this.sessions.get(id);
    if (!s) return false;
    try {
      s.process.kill('SIGINT');
      return true;
    } catch {
      return false;
    }
  }

  clearBuffer(id: string): boolean {
    const s = this.sessions.get(id);
    if (!s) return false;
    s.buffer = [];
    return true;
  }

  subscribe(id: string, fn: (chunk: string) => void): (() => void) | null {
    const s = this.sessions.get(id);
    if (!s) return null;
    s.listeners.add(fn);
    return () => s.listeners.delete(fn);
  }

  closeSession(id: string) {
    const s = this.sessions.get(id);
    if (!s) return;
    try {
      s.process.kill('SIGTERM');
    } catch {
      // ignore
    }
    this.sessions.delete(id);
  }

  closeAll() {
    for (const id of Array.from(this.sessions.keys())) {
      this.closeSession(id);
    }
  }
}
