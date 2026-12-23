import {
  ArrowLeft,
  Compass,
  Home,
  LayoutDashboard,
  ScrollText,
  Search,
  Server,
  Settings,
} from 'lucide-react';
import type { RouteId } from '../shared/types';
import { useServerHub } from '../context/ServerHubContext';
import { Button } from '../components/ui/Primitives';

interface QuickDestination {
  id: RouteId;
  label: string;
  description: string;
  icon: typeof LayoutDashboard;
}

const QUICK_DESTINATIONS: QuickDestination[] = [
  {
    id: 'dashboard',
    label: 'Overview',
    description: 'Host health, active services & quick actions',
    icon: LayoutDashboard,
  },
  {
    id: 'servers',
    label: 'Servers',
    description: 'Manage local runtimes, ports & processes',
    icon: Server,
  },
  {
    id: 'logs',
    label: 'Logs',
    description: 'Inspect live stdout & stderr streams',
    icon: ScrollText,
  },
  {
    id: 'settings',
    label: 'Settings',
    description: 'Storage, updates, appearance & desktop prefs',
    icon: Settings,
  },
];

export function NotFoundPage({ path }: { path: string }) {
  const { setRoute, openCommandPalette } = useServerHub();

  const handleGoBack = () => {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      window.history.back();
    } else {
      setRoute('dashboard');
    }
  };

  return (
    <div className="min-h-full w-full flex flex-col items-center justify-center px-6 py-12">
      <div className="w-full max-w-xl flex flex-col items-center text-center gap-6">
        <div className="flex items-center justify-center w-16 h-16 rounded-2xl bg-surface border border-border-subtle">
          <Compass className="w-8 h-8 text-[var(--accent-text)]" />
        </div>

        <div className="space-y-2.5">
          <div className="font-mono text-[56px] leading-none font-semibold tracking-[-0.05em] text-primary tabular-nums select-none">
            404
          </div>
          <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-primary">
            Page not found
          </h1>
          <p className="text-[13px] text-secondary max-w-md leading-relaxed">
            The route{' '}
            <code className="px-1.5 py-0.5 rounded-md bg-elevated border border-border-subtle font-mono text-[11.5px] text-primary selectable-text break-all">
              {path}
            </code>{' '}
            doesn&apos;t exist in this ServerHub workspace.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2.5">
          <Button
            size="sm"
            variant="primary"
            icon={<Home className="w-4 h-4" />}
            onClick={() => setRoute('dashboard')}
          >
            Back to Dashboard
          </Button>
          <Button
            size="sm"
            variant="outline"
            icon={<ArrowLeft className="w-4 h-4" />}
            onClick={handleGoBack}
          >
            Go Back
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={<Search className="w-4 h-4" />}
            onClick={() => openCommandPalette()}
          >
            Search Routes
          </Button>
        </div>

        <div className="w-full pt-3">
          <div className="text-[11px] font-medium text-muted mb-2.5 text-left">
            Quick navigation
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-left">
            {QUICK_DESTINATIONS.map((dest) => {
              const Icon = dest.icon;
              return (
                <button
                  key={dest.id}
                  type="button"
                  onClick={() => setRoute(dest.id)}
                  className="group flex items-start gap-3 p-3 rounded-xl bg-surface border border-border-subtle hover:border-[var(--accent)]/45 hover:bg-hover transition-colors cursor-pointer"
                >
                  <span className="w-9 h-9 rounded-lg bg-elevated border border-border-subtle flex items-center justify-center text-secondary group-hover:text-[var(--accent-text)] group-hover:border-[var(--accent)]/35 shrink-0 transition-colors">
                    <Icon className="w-[18px] h-[18px]" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium text-primary leading-tight">
                      {dest.label}
                    </div>
                    <div className="text-[11px] text-secondary mt-0.5 leading-snug">
                      {dest.description}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
