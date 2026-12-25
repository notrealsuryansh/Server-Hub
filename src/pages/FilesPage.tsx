import { useCallback, useEffect, useState } from 'react';
import {
  ChevronRight,
  Copy,
  Download,
  File as FileIcon,
  FilePlus2,
  Folder,
  FolderPlus,
  GitBranch,
  RefreshCw,
  Save,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { FileEntry, GitFileChange, GitStatusResult } from '../shared/types';
import { api } from '../lib/api';
import { downloadTextFile, formatBytes, formatTimestamp } from '../lib/format';
import { useServerHub } from '../context/ServerHubContext';
import { GitStatusBadges } from '../components/servers/GitStatusBadges';
import { GitBranchSwitcher } from '../components/servers/GitBranchSwitcher';
import { Dialog } from '../components/ui/DialogAndMenu';
import { Button, Input, ListRowsSkeleton, PanelSkeleton } from '../components/ui/Primitives';
import { useToast } from '../components/ui/Toast';

export function FilesPage() {
  const { settings } = useServerHub();
  const { pushToast } = useToast();

  const [rootPath, setRootPath] = useState('');
  const [currentDir, setCurrentDir] = useState('.');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [gitStatus, setGitStatus] = useState<{
    available: boolean;
    branch: string | null;
    changes: string[];
    status: GitStatusResult | null;
  } | null>(null);
  const [selectedFile, setSelectedFile] = useState<{
    relativePath: string;
    name: string;
    size: number;
    modifiedAt: string;
    content: string;
    isBinary: boolean;
  } | null>(null);
  const [draftContent, setDraftContent] = useState('');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadingDir, setLoadingDir] = useState(true);
  const [loadingFile, setLoadingFile] = useState(false);
  const [previewZoom, setPreviewZoom] = useState<number>(100);

  const [newItemDialog, setNewItemDialog] = useState<'file' | 'folder' | null>(null);
  const [newItemName, setNewItemName] = useState('');

  const loadDirectory = useCallback(
    async (dirPath: string) => {
      setLoadingDir(true);
      try {
        const res = await api.listFiles(dirPath);
        setRootPath(res.root);
        setCurrentDir(res.currentRelative);
        setEntries(res.entries);
        setSelectedFile(null);
        setEditing(false);
      } catch (err) {
        pushToast('error', 'Cannot open directory', err instanceof Error ? err.message : undefined);
      } finally {
        setLoadingDir(false);
      }
    },
    [pushToast]
  );

  const refreshGitStatus = useCallback(async () => {
    if (!settings.integrations.gitIntegration) {
      setGitStatus(null);
      return;
    }
    try {
      const res = await api.getGitStatus('.');
      setGitStatus(res);
    } catch {
      setGitStatus(null);
    }
  }, [settings.integrations.gitIntegration]);

  useEffect(() => {
    loadDirectory('.');
  }, [loadDirectory]);

  useEffect(() => {
    if (!settings.integrations.gitIntegration) {
      setGitStatus(null);
      return;
    }
    void refreshGitStatus();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshGitStatus();
      }
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [refreshGitStatus, settings.integrations.gitIntegration]);

  const getEntryGitInfo = useCallback(
    (entry: FileEntry): { file?: GitFileChange; dirStaged: number; dirModified: number; dirUntracked: number; dirConflicted: number } | null => {
      const list = gitStatus?.status?.changes;
      if (!list || list.length === 0) return null;
      const target = entry.relativePath.replace(/\\/g, '/').replace(/^\.\//, '');
      if (!entry.isDir) {
        const hit = list.find((c) => c.path.replace(/\\/g, '/') === target);
        return hit ? { file: hit, dirStaged: 0, dirModified: 0, dirUntracked: 0, dirConflicted: 0 } : null;
      }
      const prefix = `${target}/`;
      let dirStaged = 0;
      let dirModified = 0;
      let dirUntracked = 0;
      let dirConflicted = 0;
      for (const c of list) {
        const p = c.path.replace(/\\/g, '/');
        if (p.startsWith(prefix)) {
          if (c.conflicted) dirConflicted += 1;
          else {
            if (c.staged) dirStaged += 1;
            if (c.unstaged) dirModified += 1;
            if (c.untracked) dirUntracked += 1;
          }
        }
      }
      if (dirStaged === 0 && dirModified === 0 && dirUntracked === 0 && dirConflicted === 0) return null;
      return { dirStaged, dirModified, dirUntracked, dirConflicted };
    },
    [gitStatus]
  );

  const openFile = async (entry: FileEntry) => {
    if (entry.isDir) {
      loadDirectory(entry.relativePath);
      return;
    }
    if (selectedFile?.relativePath === entry.relativePath) {
      setSelectedFile(null);
      setEditing(false);
      return;
    }
    setLoadingFile(true);
    try {
      const file = await api.readFile(entry.relativePath);
      setSelectedFile(file);
      setDraftContent(file.content);
      setEditing(false);
    } catch (err) {
      pushToast('error', 'Unable to preview file', err instanceof Error ? err.message : undefined);
    } finally {
      setLoadingFile(false);
    }
  };

  const handleSaveFile = async () => {
    if (!selectedFile) return;
    setSaving(true);
    try {
      await api.writeFile(selectedFile.relativePath, draftContent);
      setSelectedFile({ ...selectedFile, content: draftContent, size: draftContent.length });
      setEditing(false);
      pushToast('success', 'File saved', selectedFile.relativePath);
      loadDirectory(currentDir);
      void refreshGitStatus();
    } catch (err) {
      pushToast('error', 'Failed to save file', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleCreateItem = async () => {
    const clean = newItemName.trim().replace(/^\/+/, '');
    if (!clean) return;
    const target = currentDir === '.' ? clean : `${currentDir}/${clean}`;
    try {
      if (newItemDialog === 'folder') {
        await api.mkdir(target);
        pushToast('success', 'Folder created', target);
      } else {
        await api.writeFile(target, '');
        pushToast('success', 'File created', target);
      }
      setNewItemDialog(null);
      setNewItemName('');
      loadDirectory(currentDir);
      void refreshGitStatus();
    } catch (err) {
      pushToast('error', 'Creation failed', err instanceof Error ? err.message : undefined);
    }
  };

  const segments = currentDir === '.' ? [] : currentDir.split('/').filter(Boolean);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="page-title">Files</h1>
          <p className="text-[14px] text-secondary mt-1">
            Browse workspace files, inspect source code, and edit configuration files safely.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            icon={<FolderPlus className="w-3.5 h-3.5" />}
            onClick={() => {
              setNewItemName('');
              setNewItemDialog('folder');
            }}
          >
            New Folder
          </Button>
          <Button
            size="sm"
            variant="primary"
            icon={<FilePlus2 className="w-3.5 h-3.5" />}
            onClick={() => {
              setNewItemName('');
              setNewItemDialog('file');
            }}
          >
            New File
          </Button>
        </div>
      </div>

      {/* Breadcrumbs */}
      <div className="flex items-center justify-between gap-3 rounded-xl glass-card px-3.5 py-2.5">
        <div className="flex items-center gap-1.5 font-mono text-[12px] overflow-x-auto">
          <button
            type="button"
            onClick={() => loadDirectory('.')}
            className="apple-btn apple-btn-ghost px-1.5 py-0.5 rounded-md text-[var(--accent-text)] shrink-0 cursor-pointer"
          >
            workspace
          </button>
          {segments.map((seg, idx) => {
            const pathUpTo = segments.slice(0, idx + 1).join('/');
            return (
              <span key={pathUpTo} className="inline-flex items-center gap-1.5 shrink-0">
                <ChevronRight className="w-3.5 h-3.5 text-muted" />
                <button
                  type="button"
                  onClick={() => loadDirectory(pathUpTo)}
                  className="apple-btn apple-btn-ghost px-1.5 py-0.5 rounded-md text-primary hover:text-accent cursor-pointer"
                >
                  {seg}
                </button>
              </span>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {gitStatus?.available && gitStatus.status ? (
            <>
              <GitBranchSwitcher
                repoPath={gitStatus.status.repoPath || '.'}
                currentBranch={gitStatus.status.branch}
                ahead={gitStatus.status.ahead}
                behind={gitStatus.status.behind}
                align="right"
                onSwitched={() => {
                  void refreshGitStatus();
                  void loadDirectory(currentDir);
                }}
              />
              <GitStatusBadges status={gitStatus.status} showBranch={false} />
            </>
          ) : gitStatus?.available && gitStatus.branch ? (
            <span
              title={`${gitStatus.changes.length} uncommitted change(s)`}
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-border-subtle bg-elevated/60 font-mono text-[11px] text-secondary"
            >
              <GitBranch className="w-3 h-3 text-accent" />
              <span>{gitStatus.branch}</span>
              {gitStatus.changes.length > 0 && (
                <span className="text-warning">{gitStatus.changes.length}</span>
              )}
            </span>
          ) : null}
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              navigator.clipboard?.writeText(rootPath ? `${rootPath}/${currentDir}` : currentDir);
              pushToast('info', 'Path copied');
            }}
            icon={<Copy className="w-3.5 h-3.5" />}
          >
            Copy Path
          </Button>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              void loadDirectory(currentDir);
              void refreshGitStatus();
            }}
            icon={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Refresh
          </Button>
        </div>
      </div>

      {/* File Explorer (full width until a file is clicked) */}
      {(() => {
        const previewOpen = Boolean(selectedFile || loadingFile);
        return (
      <div className={previewOpen ? 'grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch' : ''}>
        {/* Directory List */}
        <div
          className={`${
            previewOpen ? 'lg:col-span-5 max-h-[620px]' : 'max-h-[70vh]'
          } rounded-xl glass-card overflow-hidden flex flex-col`}
        >
          <div className="px-3.5 py-2.5 border-b border-border-subtle bg-elevated/40 flex items-center justify-between text-[12px] font-medium text-secondary">
            <span>
              Entries ({entries.length})
              {!previewOpen && <span className="text-muted font-normal"> · Click a file to open</span>}
            </span>
            {currentDir !== '.' && (
              <button
                type="button"
                onClick={() => {
                  const parent = segments.slice(0, -1).join('.') || '.';
                  loadDirectory(segments.length > 1 ? segments.slice(0, -1).join('/') : '.');
                  void parent;
                }}
                className="apple-btn apple-btn-outline px-2 py-0.5 rounded-md text-[11px] text-[var(--accent-text)] cursor-pointer"
              >
                Up one level
              </button>
            )}
          </div>
          <div className="divide-y divide-border-subtle overflow-y-auto flex-1">
            {loadingDir && entries.length === 0 ? (
              <div className="px-3.5 py-2">
                <ListRowsSkeleton rows={7} compact />
              </div>
            ) : entries.length === 0 ? (
              <div className="p-8 text-center text-[13px] text-muted">Empty directory.</div>
            ) : (
              entries.map((entry) => {
                const isSelected = selectedFile?.relativePath === entry.relativePath;
                const info = getEntryGitInfo(entry);
                return (
                  <button
                    key={entry.relativePath}
                    type="button"
                    onClick={() => openFile(entry)}
                    className={`w-full px-3.5 py-2 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                      isSelected ? 'bg-accent/10' : 'hover:bg-hover/65'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      {entry.isDir ? (
                        <Folder className="w-4 h-4 text-accent shrink-0" />
                      ) : (
                        <FileIcon className="w-4 h-4 text-secondary shrink-0" />
                      )}
                      <span className="text-[13px] font-mono text-primary truncate">
                        {entry.name}
                      </span>
                    </span>
                    <span className="flex items-center gap-1.5 shrink-0 font-mono text-[10px]">
                      {info?.file ? (
                        <>
                          {info.file.conflicted && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-700 dark:text-rose-300">
                              C
                            </span>
                          )}
                          {info.file.staged && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/12 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300">
                              S
                            </span>
                          )}
                          {info.file.unstaged && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/12 border border-amber-500/25 text-amber-700 dark:text-amber-300">
                              M
                            </span>
                          )}
                          {info.file.untracked && (
                            <span className="px-1.5 py-0.5 rounded bg-sky-500/12 border border-sky-500/25 text-sky-700 dark:text-sky-300">
                              U
                            </span>
                          )}
                        </>
                      ) : info ? (
                        <>
                          {info.dirConflicted > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-700 dark:text-rose-300 tabular-nums">
                              {info.dirConflicted}C
                            </span>
                          )}
                          {info.dirStaged > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/12 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 tabular-nums">
                              {info.dirStaged}S
                            </span>
                          )}
                          {info.dirModified > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/12 border border-amber-500/25 text-amber-700 dark:text-amber-300 tabular-nums">
                              {info.dirModified}M
                            </span>
                          )}
                          {info.dirUntracked > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-sky-500/12 border border-sky-500/25 text-sky-700 dark:text-sky-300 tabular-nums">
                              {info.dirUntracked}U
                            </span>
                          )}
                        </>
                      ) : null}
                      <span className="text-[11px] tabular-nums text-muted ml-1">
                        {entry.isDir ? 'dir' : formatBytes(entry.size)}
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* File Preview / Editor (only mounts when a file is clicked) */}
        {previewOpen && (
        <div className="lg:col-span-7 rounded-xl glass-card overflow-hidden flex flex-col max-h-[620px]">
          {loadingFile ? (
            <div className="p-4 flex-1">
              <PanelSkeleton lines={9} heightClass="h-full min-h-[320px]" />
            </div>
          ) : selectedFile ? (
            <>
              <div className="px-4 py-2.5 border-b border-border-subtle bg-elevated/40 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[13px] font-mono font-medium text-primary truncate">
                    {selectedFile.relativePath}
                  </div>
                  <div className="text-[11px] font-mono text-muted">
                    {formatBytes(selectedFile.size)} · Modified{' '}
                    {formatTimestamp(selectedFile.modifiedAt, settings.logs.timestampFormat)}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {!selectedFile.isBinary && (
                    <div className="apple-segment-group">
                      <button
                        type="button"
                        aria-label="Zoom out file preview"
                        title="Zoom out"
                        disabled={previewZoom <= 75}
                        onClick={() => setPreviewZoom((z) => Math.max(75, z - 15))}
                        className="apple-btn apple-btn-ghost p-1 rounded-lg disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
                      >
                        <ZoomOut className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Reset file preview zoom"
                        title="Reset zoom"
                        onClick={() => setPreviewZoom(100)}
                        className="apple-btn apple-btn-ghost px-1.5 py-0.5 rounded-md font-mono tabular-nums text-[11px] cursor-pointer"
                      >
                        {previewZoom}%
                      </button>
                      <button
                        type="button"
                        aria-label="Zoom in file preview"
                        title="Zoom in"
                        disabled={previewZoom >= 160}
                        onClick={() => setPreviewZoom((z) => Math.min(160, z + 15))}
                        className="apple-btn apple-btn-ghost p-1 rounded-lg disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
                      >
                        <ZoomIn className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                  <Button
                    size="xs"
                    variant="ghost"
                    icon={<Copy className="w-3.5 h-3.5" />}
                    onClick={() => {
                      navigator.clipboard?.writeText(
                        `${settings.integrations.externalEditorCommand} ${selectedFile.relativePath}`
                      );
                      pushToast('info', 'Editor launch command copied');
                    }}
                  >
                    Open Command
                  </Button>
                  {!selectedFile.isBinary && (
                    <Button
                      size="xs"
                      variant="ghost"
                      icon={<Download className="w-3.5 h-3.5" />}
                      onClick={() => downloadTextFile(selectedFile.name, selectedFile.content)}
                    >
                      Download
                    </Button>
                  )}
                  {!selectedFile.isBinary &&
                    (editing ? (
                      <Button
                        size="xs"
                        variant="primary"
                        loading={saving}
                        icon={<Save className="w-3.5 h-3.5" />}
                        onClick={handleSaveFile}
                      >
                        Save
                      </Button>
                    ) : (
                      <Button size="xs" variant="secondary" onClick={() => setEditing(true)}>
                        Edit
                      </Button>
                    ))}
                  <button
                    type="button"
                    aria-label="Close file preview"
                    title="Close file"
                    onClick={() => {
                      setSelectedFile(null);
                      setEditing(false);
                    }}
                    className="apple-btn apple-btn-ghost p-1.5 rounded-lg text-muted hover:text-primary cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {selectedFile.isBinary ? (
                <div className="p-10 text-center text-[13px] text-muted">
                  Binary file preview is not supported ({formatBytes(selectedFile.size)}).
                </div>
              ) : editing ? (
                <textarea
                  aria-label={`Edit ${selectedFile.relativePath}`}
                  value={draftContent}
                  onChange={(e) => setDraftContent(e.target.value)}
                  style={{
                    fontSize: `${(13 * previewZoom) / 100}px`,
                    lineHeight: `${(24 * previewZoom) / 100}px`,
                  }}
                  className="flex-1 w-full p-4 bg-app font-mono text-primary focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2 resize-none apple-surface-zoom"
                />
              ) : (
                <pre
                  style={{
                    fontSize: `${(13 * previewZoom) / 100}px`,
                    lineHeight: `${(24 * previewZoom) / 100}px`,
                  }}
                  className="flex-1 overflow-auto p-4 bg-app font-mono text-primary whitespace-pre apple-surface-zoom"
                >
                  {selectedFile.content || '(Empty file)'}
                </pre>
              )}
            </>
          ) : null}
        </div>
        )}
      </div>
        );
      })()}

      <Dialog
        open={Boolean(newItemDialog)}
        onClose={() => setNewItemDialog(null)}
        title={newItemDialog === 'folder' ? 'Create Folder' : 'Create File'}
        description={`Location: workspace/${currentDir === '.' ? '' : currentDir}`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setNewItemDialog(null)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={handleCreateItem} disabled={!newItemName.trim()}>
              Create
            </Button>
          </>
        }
      >
        <Input
          label={newItemDialog === 'folder' ? 'Folder Name' : 'File Name'}
          mono
          placeholder={newItemDialog === 'folder' ? 'scripts' : 'notes.txt'}
          value={newItemName}
          onChange={(e) => setNewItemName(e.target.value)}
        />
      </Dialog>
    </div>
  );
}
