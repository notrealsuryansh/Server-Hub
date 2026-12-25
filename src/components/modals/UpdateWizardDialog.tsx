import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  ExternalLink,
  FolderOpen,
  HardDriveDownload,
  Loader2,
  RefreshCw,
  Rocket,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { formatBytes } from '../../lib/format';
import { GITHUB_RELEASES_URL, isTauriRuntime, openServerHubUpdatesDir } from '../../lib/tauriBridge';
import { useServerHub } from '../../context/ServerHubContext';
import { Dialog } from '../ui/DialogAndMenu';
import { Button, Switch } from '../ui/Primitives';
import { useToast } from '../ui/Toast';

function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 60) return `${seconds}s left`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}m ${secs}s left`;
}

function platformLabel(platform: string, arch: string | null): string {
  const osName =
    platform === 'windows'
      ? 'Windows'
      : platform === 'macos'
      ? 'macOS'
      : platform === 'linux'
      ? 'Linux'
      : 'Other';
  if (!arch) return osName;
  const archName = arch === 'arm64' ? 'ARM64' : arch === 'x64' ? 'x64' : 'Universal';
  return `${osName} · ${archName}`;
}

export function UpdateWizardDialog() {
  const {
    updateWizardOpen,
    closeUpdateWizard,
    updateStatus,
    updateProgress,
    installingUpdate,
    downloadingInstaller,
    downloadedInstaller,
    downloadProgress,
    releaseAssets,
    loadingReleaseAssets,
    selectedAssetName,
    setSelectedAssetName,
    autoLaunchWizard,
    setAutoLaunchWizard,
    wizardLaunchedInstaller,
    updateError,
    storage,
    startInAppUpdate,
    loadReleaseAssets,
    downloadInstallerWithBackup,
    cancelInstallerDownload,
    runDownloadedInstaller,
  } = useServerHub();
  const { pushToast } = useToast();
  const [copiedHash, setCopiedHash] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);

  const inDesktop = isTauriRuntime();
  const isSignedInApp = Boolean(updateStatus?.canInstallInApp);
  const busy = installingUpdate || downloadingInstaller;

  const selectableAssets = useMemo(() => {
    const list = (releaseAssets?.assets || []).filter(
      (a) => !a.name.toLowerCase().startsWith('linuxdeploy') && !a.name.toLowerCase().startsWith('appimagetool')
    );
    const installers = list.filter((a) => a.kind === 'installer');
    return installers.length > 0 ? installers : list;
  }, [releaseAssets]);

  const selectedAsset = useMemo(
    () =>
      selectableAssets.find((a) => a.name === selectedAssetName) ||
      selectableAssets.find((a) => a.recommended) ||
      selectableAssets[0] ||
      null,
    [selectableAssets, selectedAssetName]
  );

  const matchesDownloaded = Boolean(
    downloadedInstaller &&
      (!selectedAsset || downloadedInstaller.fileName === selectedAsset.name || !selectedAssetName)
  );

  const handleOpenFolder = async () => {
    const res = await openServerHubUpdatesDir();
    if (!res.ok) {
      pushToast('info', 'Installer folder', storage?.updatesDir || '~/.serverhub/updates');
    }
  };

  const handleCopySha = async () => {
    if (!downloadedInstaller?.sha256) return;
    try {
      await navigator.clipboard.writeText(downloadedInstaller.sha256);
      setCopiedHash(true);
      window.setTimeout(() => setCopiedHash(false), 1800);
    } catch {
      pushToast('info', 'SHA-256', downloadedInstaller.sha256);
    }
  };

  const handleCopyPath = async () => {
    if (!downloadedInstaller?.filePath) return;
    try {
      await navigator.clipboard.writeText(downloadedInstaller.filePath);
      setCopiedPath(true);
      window.setTimeout(() => setCopiedPath(false), 1800);
    } catch {
      pushToast('info', 'Installer path', downloadedInstaller.filePath);
    }
  };

  const handleSaveLocalFile = () => {
    if (!downloadedInstaller) return;
    const url = api.getLocalInstallerDownloadUrl(downloadedInstaller.fileName);
    const link = document.createElement('a');
    link.href = url;
    link.download = downloadedInstaller.fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    pushToast('success', 'Saving installer to device', downloadedInstaller.fileName);
  };

  // Step status derivation
  const dlPhase = downloadProgress?.phase;
  const backupActive = !isSignedInApp && dlPhase === 'backup' && downloadingInstaller;
  const backupDone =
    matchesDownloaded ||
    dlPhase === 'downloading' ||
    dlPhase === 'verifying' ||
    dlPhase === 'ready' ||
    updateProgress?.phase === 'downloading' ||
    updateProgress?.phase === 'installing' ||
    updateProgress?.phase === 'relaunching';

  const downloadActive =
    downloadingInstaller && (dlPhase === 'resolving' || dlPhase === 'downloading' || dlPhase === 'verifying') ||
    updateProgress?.phase === 'downloading';
  const downloadDone =
    matchesDownloaded ||
    dlPhase === 'ready' ||
    updateProgress?.phase === 'installing' ||
    updateProgress?.phase === 'relaunching';

  const installActive = updateProgress?.phase === 'installing';
  const installDone = wizardLaunchedInstaller || updateProgress?.phase === 'relaunching';

  const effectiveVersion = updateStatus?.latestVersion || releaseAssets?.version || null;
  const effectiveReleaseUrl = updateStatus?.releaseUrl || releaseAssets?.releaseUrl || GITHUB_RELEASES_URL;
  const effectiveNotes = updateStatus?.notes || releaseAssets?.notes || '';

  return (
    <Dialog
      open={updateWizardOpen}
      onClose={() => {
        if (!busy) closeUpdateWizard();
      }}
      title="ServerHub Update Wizard"
      description={
        effectiveVersion
          ? `Upgrade safely from v${updateStatus?.currentVersion || __APP_VERSION__} to v${effectiveVersion} without leaving the app.`
          : 'Download, verify, and apply the latest ServerHub release directly inside the app.'
      }
      maxWidth="max-w-xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 w-full">
          <div className="flex items-center gap-1.5">
            {inDesktop && (
              <Button
                size="xs"
                variant="ghost"
                icon={<FolderOpen className="w-3.5 h-3.5" />}
                onClick={handleOpenFolder}
              >
                Updates Folder
              </Button>
            )}
            <a
              href={effectiveReleaseUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-muted hover:text-primary transition-colors"
              title="Open release page on GitHub (optional)"
            >
              <ExternalLink className="w-3 h-3" />
              Release Page
            </a>
          </div>
          <div className="flex items-center gap-2">
            {downloadingInstaller ? (
              <Button
                size="sm"
                variant="ghost"
                icon={<X className="w-3.5 h-3.5" />}
                onClick={cancelInstallerDownload}
              >
                Cancel
              </Button>
            ) : (
              <Button size="sm" variant="ghost" disabled={installingUpdate} onClick={closeUpdateWizard}>
                {matchesDownloaded ? 'Close' : 'Later'}
              </Button>
            )}

            {matchesDownloaded && !downloadingInstaller ? (
              inDesktop ? (
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Rocket className="w-3.5 h-3.5" />}
                  onClick={() => void runDownloadedInstaller()}
                >
                  {wizardLaunchedInstaller ? 'Relaunch Install Wizard' : 'Launch Install Wizard'}
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="primary"
                  icon={<HardDriveDownload className="w-3.5 h-3.5" />}
                  onClick={handleSaveLocalFile}
                >
                  Save Installer to Device
                </Button>
              )
            ) : isSignedInApp ? (
              <Button
                size="sm"
                variant="primary"
                loading={installingUpdate}
                icon={<Download className="w-3.5 h-3.5" />}
                onClick={() => void startInAppUpdate()}
              >
                Backup, Download &amp; Install
              </Button>
            ) : (
              <Button
                size="sm"
                variant="primary"
                loading={downloadingInstaller}
                disabled={downloadingInstaller}
                icon={<Download className="w-3.5 h-3.5" />}
                onClick={() =>
                  void downloadInstallerWithBackup({
                    assetName: selectedAsset?.name,
                    autoLaunch: inDesktop && autoLaunchWizard,
                  })
                }
              >
                {selectedAsset?.downloaded
                  ? inDesktop
                    ? 'Verify & Launch Wizard'
                    : 'Verify Local Package'
                  : inDesktop && autoLaunchWizard
                  ? 'Download & Install'
                  : 'Download Release File'}
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div className="space-y-3.5">
        {/* Safe data preservation notice */}
        <div className="rounded-xl border border-border-subtle bg-elevated/45 px-3.5 py-2.5 flex items-start gap-2.5 text-[12px]">
          <ShieldCheck className="w-4 h-4 text-success shrink-0 mt-0.5" />
          <div className="min-w-0">
            <div className="font-medium text-primary">Your data &amp; configuration stay safe</div>
            <div className="text-secondary mt-0.5 break-all">
              Automatic snapshot saved in{' '}
              <span className="font-mono text-primary">{storage?.backupsDir || '~/.serverhub/backups'}</span> before updating.
            </div>
          </div>
        </div>

        {/* Release package selector (direct in-modal selection, no browser redirect) */}
        {!isSignedInApp && (
          <div className="rounded-xl glass-card px-3.5 py-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[11.5px] font-medium text-primary">Release Package</span>
                {releaseAssets?.hostPlatform && (
                  <span className="px-1.5 py-0.5 rounded bg-elevated border border-border-subtle text-[10.5px] font-mono text-secondary truncate">
                    Auto: {platformLabel(releaseAssets.hostPlatform, releaseAssets.hostArch || null)}
                  </span>
                )}
              </div>
              <button
                type="button"
                disabled={loadingReleaseAssets || busy}
                onClick={() => void loadReleaseAssets()}
                className="inline-flex items-center gap-1 text-[11px] text-secondary hover:text-primary disabled:opacity-50 transition-colors cursor-pointer shrink-0"
              >
                <RefreshCw className={`w-3 h-3 ${loadingReleaseAssets ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>

            {loadingReleaseAssets && selectableAssets.length === 0 ? (
              <div className="flex items-center gap-2 text-[11.5px] text-secondary py-1">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
                Loading release files from GitHub Releases…
              </div>
            ) : selectableAssets.length > 0 ? (
              <div className="space-y-2">
                <select
                  aria-label="Select release installer file"
                  value={selectedAsset?.name || ''}
                  disabled={busy}
                  onChange={(e) => setSelectedAssetName(e.target.value)}
                  className="w-full rounded-lg border border-border-subtle bg-app px-2.5 py-1.5 text-[12px] text-primary font-mono focus:outline-none focus:ring-1 focus:ring-accent disabled:opacity-60"
                >
                  {selectableAssets.map((asset) => (
                    <option key={asset.name} value={asset.name}>
                      {asset.name} ({formatBytes(asset.sizeBytes)})
                      {asset.recommended ? ' — Recommended' : ''}
                      {asset.downloaded ? ' — Downloaded' : ''}
                    </option>
                  ))}
                </select>
                {selectedAsset && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-secondary">
                    <span>
                      Target: <span className="text-primary">{platformLabel(selectedAsset.platform, selectedAsset.arch)}</span>
                      {selectedAsset.recommended ? ' · Matches this system' : ''}
                    </span>
                    <span className="font-mono tabular-nums">
                      {formatBytes(selectedAsset.sizeBytes)}
                      {selectedAsset.downloaded ? ' · Ready locally' : ''}
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-[11.5px] text-secondary">
                {releaseAssets?.error
                  ? `Could not fetch asset list: ${releaseAssets.error}`
                  : 'No published installer files found yet. You can still trigger a check when a release is published.'}
              </div>
            )}

            {inDesktop && (
              <div className="flex items-center justify-between gap-3 pt-1 border-t border-border-subtle/70">
                <span className="text-[11.5px] text-secondary">
                  Automatically launch install wizard after download completes
                </span>
                <Switch
                  checked={autoLaunchWizard}
                  disabled={busy}
                  onChange={(checked) => setAutoLaunchWizard(checked)}
                  ariaLabel="Automatically launch install wizard after download"
                />
              </div>
            )}
          </div>
        )}

        {/* Step checklist */}
        <div className="rounded-xl glass-card divide-y divide-border-subtle text-[12.5px]">
          <div className="px-3.5 py-2.5 flex items-center gap-3">
            {backupDone ? (
              <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
            ) : backupActive || (installingUpdate && !backupDone) ? (
              <Loader2 className="w-4 h-4 text-accent animate-spin shrink-0" />
            ) : (
              <Database className="w-4 h-4 text-muted shrink-0" />
            )}
            <div className="min-w-0">
              <div className="font-medium text-primary">1. Pre-update backup</div>
              <div className="text-[11px] text-secondary">
                Snapshots SQLite database and settings to <span className="font-mono">~/.serverhub/backups</span>.
              </div>
            </div>
          </div>

          <div className="px-3.5 py-2.5 flex items-center gap-3">
            {downloadDone ? (
              <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
            ) : downloadActive ? (
              <Loader2 className="w-4 h-4 text-accent animate-spin shrink-0" />
            ) : (
              <Download className="w-4 h-4 text-muted shrink-0" />
            )}
            <div className="min-w-0 flex-1">
              <div className="font-medium text-primary">
                2. {isSignedInApp ? 'Download signed update package' : 'Download release file & verify SHA-256'}
              </div>
              <div className="text-[11px] text-secondary">
                {matchesDownloaded && downloadedInstaller
                  ? `${downloadedInstaller.alreadyCached ? 'Cached' : 'Saved'} ${downloadedInstaller.fileName} (${formatBytes(downloadedInstaller.sizeBytes)})${downloadedInstaller.sha256Verified ? ' · SHA-256 verified' : ''}`
                  : isSignedInApp
                  ? 'Verifies signature from notrealsuryansh/Server-Hub.'
                  : 'Streams directly into ~/.serverhub/updates/ with checksum verification.'}
              </div>
            </div>
          </div>

          <div className="px-3.5 py-2.5 flex items-center gap-3">
            {installDone ? (
              <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
            ) : installActive ? (
              <Loader2 className="w-4 h-4 text-accent animate-spin shrink-0" />
            ) : (
              <Rocket className="w-4 h-4 text-muted shrink-0" />
            )}
            <div className="min-w-0">
              <div className="font-medium text-primary">
                3. {isSignedInApp ? 'Install & relaunch ServerHub' : inDesktop ? 'Launch install wizard' : 'Save installer & install'}
              </div>
              <div className="text-[11px] text-secondary">
                {installDone
                  ? inDesktop
                    ? 'Native install wizard opened — follow prompts to finish upgrading.'
                    : 'Update package applied.'
                  : isSignedInApp
                  ? 'Applies update seamlessly and restarts with your existing config.'
                  : inDesktop
                  ? 'Runs the OS installer automatically once verified.'
                  : 'Download the verified installer directly from this modal to your device.'}
              </div>
            </div>
          </div>
        </div>

        {/* Live streaming progress bar */}
        {(downloadingInstaller || updateProgress) && (
          <div className="space-y-1.5 rounded-xl border border-border-subtle bg-elevated/35 px-3.5 py-2.5">
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-secondary tabular-nums">
              <span className="truncate">
                {downloadingInstaller
                  ? downloadProgress?.message ||
                    (downloadProgress?.phase === 'verifying'
                      ? 'Verifying SHA-256 checksum…'
                      : downloadProgress?.phase === 'backup'
                      ? 'Creating pre-update backup…'
                      : downloadProgress?.phase === 'resolving'
                      ? 'Resolving release package…'
                      : `Downloading ${downloadProgress?.fileName || 'installer'}…`)
                  : `${updateProgress?.phase || 'working'}…`}
              </span>
              <span className="shrink-0 text-primary">
                {downloadingInstaller
                  ? downloadProgress?.percent !== null && downloadProgress?.percent !== undefined
                    ? `${downloadProgress.percent}%`
                    : ''
                  : updateProgress?.percent !== null && updateProgress?.percent !== undefined
                  ? `${updateProgress.percent}%`
                  : updateProgress
                  ? formatBytes(updateProgress.downloaded)
                  : ''}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-border-subtle overflow-hidden">
              {(downloadingInstaller ? downloadProgress?.percent : updateProgress?.percent) !== null &&
              (downloadingInstaller ? downloadProgress?.percent : updateProgress?.percent) !== undefined ? (
                <div
                  className="h-full rounded-full bg-accent transition-all duration-150"
                  style={{
                    width: `${Math.min(100, Math.max(0, (downloadingInstaller ? downloadProgress?.percent : updateProgress?.percent) || 0))}%`,
                  }}
                />
              ) : (
                <div className="splash-progress-bar h-full w-2/5 rounded-full bg-accent" />
              )}
            </div>
            {downloadingInstaller && downloadProgress?.phase === 'downloading' && (
              <div className="flex items-center justify-between text-[10.5px] font-mono text-muted tabular-nums">
                <span>
                  {formatBytes(downloadProgress.downloaded)}
                  {downloadProgress.total ? ` / ${formatBytes(downloadProgress.total)}` : ''}
                </span>
                <span>
                  {downloadProgress.speedBytesPerSec > 0 ? `${formatBytes(downloadProgress.speedBytesPerSec)}/s` : ''}
                  {downloadProgress.etaSeconds ? ` · ${formatEta(downloadProgress.etaSeconds)}` : ''}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Downloaded installer ready card */}
        {matchesDownloaded && downloadedInstaller && !downloadingInstaller && (
          <div className="rounded-xl border border-success/35 bg-success/10 px-3.5 py-2.5 text-[12px] space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-medium text-success">
                Installer ready ({formatBytes(downloadedInstaller.sizeBytes)})
                {downloadedInstaller.alreadyCached ? ' · Local cache' : ''}
                {downloadedInstaller.sha256Verified ? ' · SHA-256 verified' : ''}
              </div>
              <button
                type="button"
                onClick={() =>
                  void downloadInstallerWithBackup({
                    assetName: downloadedInstaller.fileName,
                    forceRedownload: true,
                    autoLaunch: false,
                  })
                }
                className="inline-flex items-center gap-1 text-[11px] font-medium text-secondary hover:text-primary transition-colors"
              >
                <RefreshCw className="w-3 h-3" />
                Re-download
              </button>
            </div>
            <div className="flex items-start justify-between gap-2">
              <div className="font-mono text-[11px] text-primary break-all selectable-text">
                {downloadedInstaller.filePath}
              </div>
              <button
                type="button"
                onClick={() => void handleCopyPath()}
                className="inline-flex items-center gap-1 text-[10.5px] font-mono text-secondary hover:text-primary shrink-0 transition-colors cursor-pointer"
                title="Copy local installer path"
              >
                {copiedPath ? <Check className="w-3 h-3 text-success" /> : <Copy className="w-3 h-3" />}
                {copiedPath ? 'Copied' : 'Copy Path'}
              </button>
            </div>
            <div className="flex items-center gap-2 text-[10.5px] font-mono text-secondary">
              <span className="truncate selectable-text">
                SHA-256: {downloadedInstaller.sha256.slice(0, 16)}…{downloadedInstaller.sha256.slice(-8)}
              </span>
              <button
                type="button"
                onClick={() => void handleCopySha()}
                className="inline-flex items-center gap-1 text-secondary hover:text-primary shrink-0 transition-colors cursor-pointer"
                title="Copy full SHA-256 checksum"
              >
                {copiedHash ? <Check className="w-3 h-3 text-success" /> : <Copy className="w-3 h-3" />}
                {copiedHash ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>
        )}

        {/* Error state with inline Retry */}
        {updateError && (
          <div className="rounded-xl border border-error/35 bg-error/10 px-3.5 py-2.5 flex items-start justify-between gap-3 text-[12px] text-error">
            <div className="flex items-start gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="min-w-0 break-words selectable-text">{updateError}</div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (isSignedInApp) {
                  void startInAppUpdate();
                } else {
                  void downloadInstallerWithBackup({
                    assetName: selectedAsset?.name,
                    autoLaunch: inDesktop && autoLaunchWizard,
                  });
                }
              }}
              className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-md border border-error/40 hover:bg-error/15 text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className="w-3 h-3" />
              Retry
            </button>
          </div>
        )}

        {/* Release notes */}
        {effectiveNotes && (
          <div className="space-y-1">
            <div className="text-[11px] font-medium text-muted">
              Release Notes {effectiveVersion ? `(v${effectiveVersion})` : ''}
            </div>
            <div className="max-h-28 overflow-y-auto whitespace-pre-wrap rounded-lg border border-border-subtle bg-app/70 p-3 font-mono text-[11px] text-secondary selectable-text">
              {effectiveNotes}
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
