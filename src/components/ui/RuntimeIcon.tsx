import {
  Bot,
  Box,
  Code2,
  Coffee,
  Cpu,
  Database,
  FileCode2,
  Flame,
  Gem,
  Globe,
  Layers,
  Terminal,
} from 'lucide-react';
import type { ServerRuntime } from '../../shared/types';

export const RUNTIME_LABELS: Record<ServerRuntime, string> = {
  node: 'Node.js',
  python: 'Python',
  bun: 'Bun',
  deno: 'Deno',
  go: 'Go',
  rust: 'Rust',
  java: 'Java',
  php: 'PHP',
  dotnet: '.NET',
  ruby: 'Ruby',
  ollama: 'Ollama',
  redis: 'Redis',
  postgres: 'PostgreSQL',
  mysql: 'MySQL',
  mongodb: 'MongoDB',
  sqlite: 'SQLite',
  qdrant: 'Qdrant',
  nginx: 'Nginx',
  powershell: 'PowerShell',
  bash: 'Bash',
  docker: 'Docker',
  custom: 'Custom EXE',
};

export const ALL_RUNTIME_OPTIONS: Array<{ value: ServerRuntime; label: string }> = (
  Object.keys(RUNTIME_LABELS) as ServerRuntime[]
).map((value) => ({ value, label: RUNTIME_LABELS[value] }));

export function RuntimeIcon({
  runtime,
  size = 'md',
}: {
  runtime: ServerRuntime | 'system';
  size?: 'sm' | 'md';
}) {
  const boxClass = size === 'sm' ? 'w-6 h-6 rounded-md' : 'w-8 h-8 rounded-lg';
  const iconClass = size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4';

  const palette: Record<ServerRuntime | 'system', { color: string; Icon: typeof Terminal }> = {
    node: { color: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20', Icon: FileCode2 },
    python: { color: 'text-sky-400 bg-sky-500/10 border-sky-500/20', Icon: Cpu },
    bun: { color: 'text-amber-300 bg-amber-500/10 border-amber-500/20', Icon: Flame },
    deno: { color: 'text-lime-300 bg-lime-500/10 border-lime-500/20', Icon: Code2 },
    go: { color: 'text-cyan-400 bg-cyan-500/10 border-cyan-500/20', Icon: Box },
    rust: { color: 'text-orange-400 bg-orange-500/10 border-orange-500/20', Icon: Cpu },
    java: { color: 'text-amber-400 bg-amber-500/10 border-amber-500/20', Icon: Coffee },
    php: { color: 'text-indigo-400 bg-indigo-500/10 border-indigo-500/20', Icon: FileCode2 },
    dotnet: { color: 'text-violet-400 bg-violet-500/10 border-violet-500/20', Icon: Layers },
    ruby: { color: 'text-rose-400 bg-rose-500/10 border-rose-500/20', Icon: Gem },
    ollama: { color: 'text-teal-300 bg-teal-500/10 border-teal-500/20', Icon: Bot },
    redis: { color: 'text-rose-400 bg-rose-500/10 border-rose-500/20', Icon: Layers },
    postgres: { color: 'text-blue-400 bg-blue-500/10 border-blue-500/20', Icon: Database },
    mysql: { color: 'text-sky-300 bg-sky-500/10 border-sky-500/20', Icon: Database },
    mongodb: { color: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20', Icon: Database },
    sqlite: { color: 'text-cyan-300 bg-cyan-500/10 border-cyan-500/20', Icon: Database },
    qdrant: { color: 'text-pink-400 bg-pink-500/10 border-pink-500/20', Icon: Layers },
    nginx: { color: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/20', Icon: Globe },
    powershell: { color: 'text-blue-300 bg-blue-500/10 border-blue-500/20', Icon: Terminal },
    bash: { color: 'text-zinc-300 bg-zinc-500/10 border-zinc-500/20', Icon: Terminal },
    docker: { color: 'text-sky-300 bg-sky-500/10 border-sky-500/20', Icon: Box },
    custom: { color: 'text-secondary bg-elevated border-border-subtle', Icon: Terminal },
    system: { color: 'text-secondary bg-elevated border-border-subtle', Icon: Terminal },
  };

  const { color, Icon } = palette[runtime] || palette.custom;

  return (
    <span className={`inline-flex items-center justify-center border shrink-0 ${boxClass} ${color}`}>
      <Icon className={iconClass} />
    </span>
  );
}
