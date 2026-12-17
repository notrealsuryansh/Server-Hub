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
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { FileEntry } from '../shared/types';
import { api } from '../lib/api';
import { downloadTextFile, formatBytes, formatTimestamp } from '../lib/format';
import { useServerHub } from '../context/ServerHubContext';
import { Dialog } from '../components/ui/DialogAndMenu';
import { Button, Input, ListRowsSkeleton, PanelSkeleton } from '../components/ui/Primitives';
import { useToast } from '../components/ui/Toast';

export function FilesPage() {
  const { settings } = useServerHub();
  const { pushToast } = useToast();

  const [rootPath, setRootPath] = useState('');
  const [currentDir, setCurrentDir] = useState('.');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [gitStatus, setGitStatus] = useState<{ available: boolean; branch: string | null; changes: string[] } | null>(null);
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
      } catch (err) {
        pushToast('error', 'Cannot open directory', err instanceof Error ? err.message : undefined);
      } finally {
        setLoadingDir(false);
      }
    },
    [pushToast]
  );

  useEffect(() => {
    loadDirectory('.');
  }, [loadDirectory]);

  useEffect(() => {
    if (!settings.integrations.gitIntegration) {
      setGitStatus(null);
      return;
    }
    api.getGitStatus().then(setGitStatus).catch(() => setGitStatus(null));
  }, [settings.integrations.gitIntegration]);

  const openFile = async (entry: FileEntry) => {
    if (entry.isDir) {
      loadDirectory(entry.relativePath);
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
      <div className="flex items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface px-3.5 py-2.5">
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
          {gitStatus?.available && gitStatus.branch && (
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
          )}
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
            onClick={() => loadDirectory(currentDir)}
            icon={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Refresh
          </Button>
        </div>
      </div>

      {/* Split Explorer & Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Directory List */}
        <div className="lg:col-span-5 rounded-xl border border-border-subtle bg-surface overflow-hidden flex flex-col max-h-[620px]">
          <div className="px-3.5 py-2.5 border-b border-border-subtle bg-elevated/40 flex items-center justify-between text-[12px] font-medium text-secondary">
            <span>Entries ({entries.length})</span>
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
                    <span className="text-[11px] font-mono tabular-nums text-muted shrink-0">
                      {entry.isDir ? 'dir' : formatBytes(entry.size)}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* File Preview / Editor */}
        <div className="lg:col-span-7 rounded-xl border border-border-subtle bg-surface overflow-hidden flex flex-col max-h-[620px]">
          {loadingFile ? (
            <div className="p-4 flex-1">
              <PanelSkeleton lines={9} heightClass="h-full min-h-[320px]" />
            </div>
          ) : !selectedFile ? (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center">
              <FileIcon className="w-6 h-6 text-muted mb-2.5" />
              <div className="text-[14px] font-medium text-primary">Select a file to inspect</div>
              <div className="text-[13px] text-secondary mt-1">
                Preview text files, edit configs, or open in external editor ({settings.integrations.externalEditorCommand}).
              </div>
            </div>
          ) : (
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
          )}
        </div>
      </div>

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
