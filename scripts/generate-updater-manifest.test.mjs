import test from 'node:test';
import assert from 'node:assert/strict';
import { buildUpdaterManifest } from './generate-updater-manifest.mjs';

test('builds Tauri v2 updater manifest preferring signed updater archives and falling back to installers', () => {
  const { manifest, signedCount, platformCount } = buildUpdaterManifest({
    version: '1.2.3',
    tag: 'v1.2.3',
    repo: 'notrealsuryansh/Server-Hub',
    pubDate: '2026-12-19T00:00:00.000Z',
    files: [
      'ServerHub_1.2.3_x64-setup.exe',
      'ServerHub_1.2.3_x64_en-US.msi',
      'ServerHub_aarch64.app.tar.gz',
      'ServerHub_1.2.3_aarch64.dmg',
      'ServerHub_x64.app.tar.gz',
      'ServerHub_1.2.3_amd64.AppImage',
      'SHA256SUMS.txt',
      'ServerHub_aarch64.app.tar.gz.sig',
    ],
    readSignature: (file) => (file === 'ServerHub_aarch64.app.tar.gz' ? 'SIG_ARM64' : ''),
  });

  assert.equal(manifest.version, '1.2.3');
  assert.equal(platformCount, 4);
  assert.equal(signedCount, 1);
  assert.equal(
    manifest.platforms['windows-x86_64'].url,
    'https://github.com/notrealsuryansh/Server-Hub/releases/download/v1.2.3/ServerHub_1.2.3_x64-setup.exe'
  );
  assert.equal(manifest.platforms['darwin-aarch64'].signature, 'SIG_ARM64');
  assert.equal(
    manifest.platforms['darwin-aarch64'].url,
    'https://github.com/notrealsuryansh/Server-Hub/releases/download/v1.2.3/ServerHub_aarch64.app.tar.gz'
  );
  assert.equal(
    manifest.platforms['darwin-x86_64'].url,
    'https://github.com/notrealsuryansh/Server-Hub/releases/download/v1.2.3/ServerHub_x64.app.tar.gz'
  );
  assert.equal(
    manifest.platforms['linux-x86_64'].url,
    'https://github.com/notrealsuryansh/Server-Hub/releases/download/v1.2.3/ServerHub_1.2.3_amd64.AppImage'
  );
});

test('falls back to dmg and deb installers when updater tarballs or AppImage are absent', () => {
  const { manifest, platformCount } = buildUpdaterManifest({
    tag: 'v1.0.0-build.5',
    repo: 'notrealsuryansh/Server-Hub',
    files: ['ServerHub_1.0.0_aarch64.dmg', 'ServerHub_1.0.0_amd64.deb'],
  });
  assert.equal(manifest.version, '1.0.0-build.5');
  assert.equal(platformCount, 2);
  assert.match(manifest.platforms['darwin-aarch64'].url, /ServerHub_1\.0\.0_aarch64\.dmg$/);
  assert.match(manifest.platforms['linux-x86_64'].url, /ServerHub_1\.0\.0_amd64\.deb$/);
});
