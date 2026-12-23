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
  'llama-cpp': 'llama.cpp',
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
  const boxClass = size === 'sm' ? 'w-7 h-7 rounded-lg' : 'w-9 h-9 rounded-xl';
  const iconClass = size === 'sm' ? 'w-4 h-4' : 'w-5 h-5';

  const palette: Record<ServerRuntime | 'system', { color: string; Icon: typeof Terminal }> = {
    node: { color: 'text-emerald-700 dark:text-emerald-400 bg-emerald-500/12 border-emerald-500/25', Icon: FileCode2 },
    python: { color: 'text-sky-700 dark:text-sky-400 bg-sky-500/12 border-sky-500/25', Icon: Cpu },
    bun: { color: 'text-amber-700 dark:text-amber-300 bg-amber-500/12 border-amber-500/25', Icon: Flame },
    deno: { color: 'text-lime-700 dark:text-lime-300 bg-lime-500/12 border-lime-500/25', Icon: Code2 },
    go: { color: 'text-cyan-700 dark:text-cyan-400 bg-cyan-500/12 border-cyan-500/25', Icon: Box },
    rust: { color: 'text-orange-700 dark:text-orange-400 bg-orange-500/12 border-orange-500/25', Icon: Cpu },
    java: { color: 'text-amber-700 dark:text-amber-400 bg-amber-500/12 border-amber-500/25', Icon: Coffee },
    php: { color: 'text-indigo-700 dark:text-indigo-400 bg-indigo-500/12 border-indigo-500/25', Icon: FileCode2 },
    dotnet: { color: 'text-violet-700 dark:text-violet-400 bg-violet-500/12 border-violet-500/25', Icon: Layers },
    ruby: { color: 'text-rose-700 dark:text-rose-400 bg-rose-500/12 border-rose-500/25', Icon: Gem },
    ollama: { color: 'text-teal-700 dark:text-teal-300 bg-teal-500/12 border-teal-500/25', Icon: Bot },
    'llama-cpp': { color: 'text-violet-700 dark:text-violet-300 bg-violet-500/12 border-violet-500/25', Icon: Cpu },
    redis: { color: 'text-rose-700 dark:text-rose-400 bg-rose-500/12 border-rose-500/25', Icon: Layers },
    postgres: { color: 'text-blue-700 dark:text-blue-400 bg-blue-500/12 border-blue-500/25', Icon: Database },
    mysql: { color: 'text-sky-700 dark:text-sky-300 bg-sky-500/12 border-sky-500/25', Icon: Database },
    mongodb: { color: 'text-emerald-700 dark:text-emerald-400 bg-emerald-500/12 border-emerald-500/25', Icon: Database },
    sqlite: { color: 'text-cyan-700 dark:text-cyan-300 bg-cyan-500/12 border-cyan-500/25', Icon: Database },
    qdrant: { color: 'text-pink-700 dark:text-pink-400 bg-pink-500/12 border-pink-500/25', Icon: Layers },
    nginx: { color: 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/12 border-emerald-500/25', Icon: Globe },
    powershell: { color: 'text-blue-700 dark:text-blue-300 bg-blue-500/12 border-blue-500/25', Icon: Terminal },
    bash: { color: 'text-slate-700 dark:text-zinc-300 bg-slate-500/12 border-slate-500/25', Icon: Terminal },
    docker: { color: 'text-sky-700 dark:text-sky-300 bg-sky-500/12 border-sky-500/25', Icon: Box },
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
