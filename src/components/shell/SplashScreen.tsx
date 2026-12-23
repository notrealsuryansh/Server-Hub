import { useEffect, useState } from 'react';
import { nativeShowMainWindow } from '../../lib/tauriBridge';

export interface SplashScreenProps {
  ready: boolean;
  statusText?: string;
  version?: string;
}

const LOADING_PHASES = [
  'Initializing local engine…',
  'Loading host telemetry & servers…',
  'Restoring workspace configuration…',
];

function ServerHubMark() {
  return (
    <svg
      viewBox="0 0 40 40"
      className="w-9 h-9 text-[var(--accent-text)]"
      fill="none"
      aria-hidden="true"
    >
      {/* Top server blade */}
      <rect
        x="6"
        y="7"
        width="28"
        height="8"
        rx="2.5"
        stroke="currentColor"
        strokeWidth="2"
        fill="currentColor"
        fillOpacity="0.12"
      />
      <circle cx="11.5" cy="11" r="1.4" fill="currentColor" />
      <line x1="16" y1="11" x2="29" y2="11" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeOpacity="0.7" />

      {/* Middle server blade */}
      <rect
        x="6"
        y="16.5"
        width="28"
        height="8"
        rx="2.5"
        stroke="currentColor"
        strokeWidth="2"
        fill="currentColor"
        fillOpacity="0.08"
      />
      <circle cx="11.5" cy="20.5" r="1.4" fill="currentColor" />
      <line x1="16" y1="20.5" x2="25" y2="20.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeOpacity="0.6" />

      {/* Bottom server blade */}
      <rect
        x="6"
        y="26"
        width="28"
        height="7"
        rx="2.5"
        stroke="currentColor"
        strokeWidth="2"
        fill="currentColor"
        fillOpacity="0.05"
      />
      <circle cx="11.5" cy="29.5" r="1.3" fill="currentColor" fillOpacity="0.85" />
      <line x1="16" y1="29.5" x2="22" y2="29.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeOpacity="0.45" />
      <circle cx="29" cy="29.5" r="1.3" fill="currentColor" fillOpacity="0.5" />
    </svg>
  );
}

export function SplashScreen({ ready, statusText, version }: SplashScreenProps) {
  const [mounted, setMounted] = useState(true);
  const [fading, setFading] = useState(false);
  const [phaseIndex, setPhaseIndex] = useState(0);

  // Reveal the hidden desktop window only after the dark splash screen is mounted and painted.
  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      void nativeShowMainWindow();
    });
    return () => window.cancelAnimationFrame(raf);
  }, []);

  // Rotate concise loading hints gently while initial state resolves.
  useEffect(() => {
    if (ready || statusText) return;
    const interval = window.setInterval(() => {
      setPhaseIndex((prev) => (prev + 1) % LOADING_PHASES.length);
    }, 1400);
    return () => window.clearInterval(interval);
  }, [ready, statusText]);

  // Smooth fade-out once the app signals readiness.
  useEffect(() => {
    if (!ready) return;
    const startFade = window.setTimeout(() => setFading(true), 160);
    const unmount = window.setTimeout(() => setMounted(false), 680);
    return () => {
      window.clearTimeout(startFade);
      window.clearTimeout(unmount);
    };
  }, [ready]);

  if (!mounted) return null;

  const displayVersion = version || (typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '');
  const displayStatus = ready ? 'Workspace ready' : statusText || LOADING_PHASES[phaseIndex];

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading ServerHub"
      className={`fixed inset-0 z-[100] flex flex-col items-center justify-center bg-app text-primary select-none overflow-hidden transition-all duration-500 ease-out motion-reduce:transition-opacity ${
        fading ? 'opacity-0 scale-[0.99] pointer-events-none' : 'opacity-100 scale-100'
      }`}
    >
      <div className="relative z-10 flex flex-col items-center gap-6 px-6">
        {/* ServerHub Emblem */}
        <div className="flex items-center justify-center w-[72px] h-[72px] rounded-[20px] bg-surface border border-border-subtle shadow-[0_8px_24px_rgba(15,23,42,0.08)] dark:shadow-[0_14px_36px_rgba(0,0,0,0.45)]">
          <ServerHubMark />
        </div>

        {/* Wordmark & Status */}
        <div className="text-center space-y-1.5">
          <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-primary">
            ServerHub
          </h1>
          <p className="text-[12px] text-muted font-mono tracking-[-0.01em] min-h-[18px] transition-opacity duration-300">
            {displayStatus}
          </p>
        </div>

        {/* Animated Progress Bar */}
        <div className="w-56 h-[3px] rounded-full bg-[var(--bar-track)] overflow-hidden relative">
          {ready ? (
            <div className="h-full w-full rounded-full bg-[var(--accent)] transition-all duration-300 ease-out" />
          ) : (
            <div className="splash-progress-bar h-full w-2/5 rounded-full bg-[var(--accent)] motion-reduce:w-full motion-reduce:opacity-60" />
          )}
        </div>
      </div>

      {/* Subtle Version Footer */}
      {displayVersion && (
        <div className="absolute bottom-6 left-1/2 -translate-x-1/2 text-[10.5px] font-mono tracking-wider text-muted/70 tabular-nums">
          v{displayVersion}
        </div>
      )}
    </div>
  );
}
