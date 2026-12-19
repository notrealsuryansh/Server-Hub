import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { syncProjectVersion, updateCargoPackageVersion } from './sync-version.mjs';

test('updates only the [package] version in Cargo.toml', () => {
  const sample = `[package]
name = "serverhub"
version = "1.0.0"

[dependencies]
serde = { version = "1.0.200" }
tauri = "2"
`;
  const updated = updateCargoPackageVersion(sample, '2.3.4');
  assert.match(updated, /name = "serverhub"\nversion = "2\.3\.4"/);
  assert.match(updated, /serde = \{ version = "1\.0\.200" \}/);
});

test('syncs package.json, tauri.conf.json, and Cargo.toml cleanly with WiX-safe bundleVersion', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'serverhub-ver-'));
  try {
    fs.mkdirSync(path.join(tmp, 'src-tauri'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: 'serverhub', version: '1.0.0' }, null, 2));
    fs.writeFileSync(path.join(tmp, 'src-tauri', 'tauri.conf.json'), JSON.stringify({ productName: 'ServerHub', version: '1.0.0' }, null, 2));
    fs.writeFileSync(path.join(tmp, 'src-tauri', 'Cargo.toml'), '[package]\nname = "serverhub"\nversion = "1.0.0"\n');

    const res = syncProjectVersion({
      rootDir: tmp,
      resolveCi: true,
      env: { GITHUB_REF: 'refs/heads/main', GITHUB_RUN_NUMBER: '27' },
    });

    assert.deepEqual(res, {
      releaseTag: 'v1.0.0-build.27',
      appVersion: '1.0.0-build.27',
      bundleVersion: '1.0.0',
      dryRun: false,
    });

    assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'package.json'), 'utf8')).version, '1.0.0-build.27');
    assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'src-tauri', 'tauri.conf.json'), 'utf8')).version, '1.0.0');
    assert.match(fs.readFileSync(path.join(tmp, 'src-tauri', 'Cargo.toml'), 'utf8'), /version = "1\.0\.0"/);

    const tagged = syncProjectVersion({ rootDir: tmp, tag: 'v2.1.0' });
    assert.equal(tagged.appVersion, '2.1.0');
    assert.equal(tagged.bundleVersion, '2.1.0');
    assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'src-tauri', 'tauri.conf.json'), 'utf8')).version, '2.1.0');
    assert.match(fs.readFileSync(path.join(tmp, 'src-tauri', 'Cargo.toml'), 'utf8'), /version = "2\.1\.0"/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('rejects invalid SemVer input', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'serverhub-ver-invalid-'));
  try {
    fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: 'serverhub', version: '1.0.0' }));
    assert.throws(() => syncProjectVersion({ rootDir: tmp, version: 'invalid-ver' }), /Invalid SemVer/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
