import React, { useMemo, useState } from 'react';
import { Download, Eye, EyeOff, KeyRound, Plus, Trash2, Upload } from 'lucide-react';
import { downloadTextFile } from '../lib/format';
import { useServerHub } from '../context/ServerHubContext';
import { DataTable, type Column } from '../components/ui/DataTable';
import { Dialog } from '../components/ui/DialogAndMenu';
import { Button, EmptyState, FilterBar, Input, SearchField, Select, Switch } from '../components/ui/Primitives';
import { useToast } from '../components/ui/Toast';
import type { EnvVariable } from '../shared/types';

export function EnvironmentsPage() {
  const { envVars, servers, saveEnvVar, importEnvVars, deleteEnvVar } = useServerHub();
  const { pushToast } = useToast();

  const [scope, setScope] = useState('global');
  const [search, setSearch] = useState('');
  const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set());
  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  const [keyName, setKeyName] = useState('');
  const [val, setVal] = useState('');
  const [isSecret, setIsSecret] = useState(false);
  const [rawEnv, setRawEnv] = useState('');
  const [error, setError] = useState('');

  const scopedVars = useMemo(() => {
    const q = search.trim().toLowerCase();
    return envVars.filter((v) => {
      if (v.scope !== scope) return false;
      if (!q) return true;
      return v.key.toLowerCase().includes(q);
    });
  }, [envVars, scope, search]);

  const toggleReveal = (id: string) => {
    setRevealedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await saveEnvVar({ scope, key: keyName.trim(), value: val, isSecret });
      pushToast('success', 'Environment variable saved', keyName.trim());
      setAddOpen(false);
      setKeyName('');
      setVal('');
      setIsSecret(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save variable');
    }
  };

  const handleImport = async () => {
    const count = await importEnvVars(scope, rawEnv);
    pushToast('success', `Imported ${count} variable${count === 1 ? '' : 's'}`);
    setRawEnv('');
    setImportOpen(false);
  };

  const handleExport = () => {
    const content = scopedVars.map((v) => `${v.key}=${v.value}`).join('\n');
    downloadTextFile(`${scope === 'global' ? 'global' : 'server'}.env`, content);
  };

  const columns: Column<EnvVariable>[] = [
    {
      key: 'key',
      header: 'Key',
      sortable: true,
      sortValue: (v) => v.key,
      render: (v) => <span className="font-mono font-medium text-primary">{v.key}</span>,
    },
    {
      key: 'value',
      header: 'Value',
      render: (v) => {
        const revealed = !v.isSecret || revealedIds.has(v.id);
        return (
          <span className="font-mono text-[12px] text-secondary break-all">
            {revealed ? v.value : '••••••••••••••••'}
          </span>
        );
      },
    },
    {
      key: 'secret',
      header: 'Visibility',
      render: (v) => (
        <span className="text-[12px] text-muted">{v.isSecret ? 'Masked Secret' : 'Plaintext'}</span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (v) => (
        <div className="inline-flex items-center justify-end gap-1">
          {v.isSecret && (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => toggleReveal(v.id)}
              title={revealedIds.has(v.id) ? 'Mask value' : 'Reveal value'}
            >
              {revealedIds.has(v.id) ? (
                <EyeOff className="w-3.5 h-3.5" />
              ) : (
                <Eye className="w-3.5 h-3.5" />
              )}
            </Button>
          )}
          <Button size="xs" variant="ghost" onClick={() => deleteEnvVar(v.id)} title="Delete variable">
            <Trash2 className="w-3.5 h-3.5 text-error" />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="page-title">Environments</h1>
          <p className="text-[14px] text-secondary mt-1">
            Manage global and per-server environment variables injected when launching processes.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            icon={<Upload className="w-3.5 h-3.5" />}
            onClick={() => setImportOpen(true)}
          >
            Import .env
          </Button>
          <Button
            size="sm"
            variant="outline"
            icon={<Download className="w-3.5 h-3.5" />}
            disabled={scopedVars.length === 0}
            onClick={handleExport}
          >
            Export .env
          </Button>
          <Button
            size="sm"
            variant="primary"
            icon={<Plus className="w-3.5 h-3.5" />}
            onClick={() => {
              setError('');
              setAddOpen(true);
            }}
          >
            Add Variable
          </Button>
        </div>
      </div>

      <FilterBar>
        <Select
          ariaLabel="Environment profile scope"
          value={scope}
          onChange={setScope}
          className="w-60"
          options={[
            { value: 'global', label: 'Global Profile (All Servers)' },
            ...servers.map((s) => ({ value: s.id, label: `Server: ${s.name}` })),
          ]}
        />
        <SearchField
          value={search}
          onChange={setSearch}
          placeholder="Filter variable keys..."
          mono
          className="w-64"
        />
      </FilterBar>

      <DataTable
        data={scopedVars}
        columns={columns}
        rowKey={(v) => v.id}
        emptyState={
          <EmptyState
            icon={<KeyRound className="w-5 h-5" />}
            title="No variables in this profile"
            description="Add environment keys or paste an existing .env file to inject configuration cleanly into managed server processes."
            primaryAction={
              <Button variant="primary" icon={<Plus className="w-4 h-4" />} onClick={() => setAddOpen(true)}>
                Add Variable
              </Button>
            }
            secondaryAction={
              <Button variant="outline" icon={<Upload className="w-4 h-4" />} onClick={() => setImportOpen(true)}>
                Import .env
              </Button>
            }
          />
        }
      />

      <Dialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add Environment Variable"
        description={`Target scope: ${scope === 'global' ? 'Global Profile' : servers.find((s) => s.id === scope)?.name || scope}`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={handleSave} disabled={!keyName.trim()}>
              Save Variable
            </Button>
          </>
        }
      >
        <form onSubmit={handleSave} className="space-y-4">
          {error && (
            <div className="rounded-lg border border-error/40 bg-error/10 px-3 py-2 text-[13px] text-error">
              {error}
            </div>
          )}
          <Input
            label="Variable Key"
            mono
            placeholder="DATABASE_URL"
            value={keyName}
            onChange={(e) => setKeyName(e.target.value)}
            required
          />
          <Input
            label="Value"
            mono
            type={isSecret ? 'password' : 'text'}
            placeholder="postgres://localhost:5432/app"
            value={val}
            onChange={(e) => setVal(e.target.value)}
          />
          <div className="flex items-center justify-between pt-2 border-t border-border-subtle">
            <div>
              <div className="text-[13px] font-medium text-primary">Mask as secret</div>
              <div className="text-[12px] text-secondary">
                Hides the value by default and redacts it from server logs.
              </div>
            </div>
            <Switch checked={isSecret} onChange={setIsSecret} ariaLabel="Mask as secret" />
          </div>
        </form>
      </Dialog>

      <Dialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import .env Variables"
        description="Paste KEY=VALUE lines below. Secret-looking keys are masked automatically."
        footer={
          <>
            <Button variant="ghost" onClick={() => setImportOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={handleImport} disabled={!rawEnv.trim()}>
              Import Variables
            </Button>
          </>
        }
      >
        <textarea
          rows={8}
          aria-label="Paste .env variables"
          value={rawEnv}
          onChange={(e) => setRawEnv(e.target.value)}
          placeholder={'PORT=8080\nNODE_ENV=development\nAPI_SECRET=replace_me'}
          className="w-full rounded-lg bg-elevated border border-border-subtle p-3 font-mono text-[12px] text-primary placeholder:text-muted focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2 focus:border-accent"
        />
      </Dialog>
    </div>
  );
}
