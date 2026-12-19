import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { normalizeReleaseTag } from './release-version.mjs';

function pickFirst(files, predicates) {
  for (const predicate of predicates) {
    const match = files.find(predicate);
    if (match) return match;
  }
  return null;
}

function readOptionalSignature(assetsDir, filename) {
  const sigPath = path.join(assetsDir, `${filename}.sig`);
  if (!fs.existsSync(sigPath)) return '';
  return fs.readFileSync(sigPath, 'utf8').trim();
}

export function buildUpdaterManifest({
  files = [],
  version,
  tag,
  repo = 'notrealsuryansh/Server-Hub',
  notes = '',
  pubDate = new Date().toISOString(),
  readSignature = () => '',
} = {}) {
  const cleanVersion = normalizeReleaseTag(version || tag);
  if (!cleanVersion) {
    throw new Error('Updater manifest requires a valid version or tag');
  }
  const releaseTag = (tag && tag.trim()) || `v${cleanVersion}`;
  const baseUrl = `https://github.com/${repo}/releases/download/${encodeURIComponent(releaseTag)}`;

  const nonSigFiles = files.filter((f) => !f.endsWith('.sig') && f !== 'SHA256SUMS.txt' && f !== 'latest.json');

  const selectors = {
    'windows-x86_64': [
      (f) => f.toLowerCase().endsWith('-setup.exe'),
      (f) => f.toLowerCase().endsWith('.exe'),
      (f) => f.toLowerCase().endsWith('.msi'),
    ],
    'darwin-aarch64': [
      (f) => /aarch64|arm64/i.test(f) && f.endsWith('.app.tar.gz'),
      (f) => /aarch64|arm64/i.test(f) && f.endsWith('.dmg'),
    ],
    'darwin-x86_64': [
      (f) => /x86_64|x64|amd64/i.test(f) && f.endsWith('.app.tar.gz'),
      (f) => /x86_64|x64|amd64/i.test(f) && f.endsWith('.dmg'),
    ],
    'linux-x86_64': [
      (f) => f.endsWith('.AppImage'),
      (f) => f.endsWith('.deb'),
      (f) => f.endsWith('.rpm'),
    ],
  };

  const platforms = {};
  let signedCount = 0;

  for (const [target, predicates] of Object.entries(selectors)) {
    const file = pickFirst(nonSigFiles, predicates);
    if (!file) continue;
    const signature = readSignature(file) || '';
    if (signature) signedCount += 1;
    platforms[target] = {
      signature,
      url: `${baseUrl}/${encodeURIComponent(file)}`,
    };
  }

  return {
    manifest: {
      version: cleanVersion,
      notes: notes || `ServerHub ${releaseTag}`,
      pub_date: pubDate,
      platforms,
    },
    signedCount,
    platformCount: Object.keys(platforms).length,
  };
}

function getArgValue(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1] && !process.argv[idx + 1].startsWith('--')) {
    return process.argv[idx + 1];
  }
  return undefined;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const assetsDir = path.resolve(getArgValue('--assets-dir') || 'release-assets');
  const tag = getArgValue('--tag') || process.env.RELEASE_TAG || '';
  const version = getArgValue('--version') || process.env.APP_VERSION || tag;
  const repo = getArgValue('--repo') || process.env.GITHUB_REPOSITORY || 'notrealsuryansh/Server-Hub';
  const notes = getArgValue('--notes') || '';
  const outPath = path.resolve(getArgValue('--out') || path.join(assetsDir, 'latest.json'));

  const files = fs.readdirSync(assetsDir);
  const { manifest, signedCount, platformCount } = buildUpdaterManifest({
    files,
    version,
    tag,
    repo,
    notes,
    readSignature: (file) => readOptionalSignature(assetsDir, file),
  });

  if (platformCount === 0) {
    throw new Error(`No supported installer assets found in ${assetsDir}`);
  }

  fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(
    `Generated updater manifest ${outPath} (version: ${manifest.version}, platforms: ${platformCount}, signed: ${signedCount}/${platformCount})`
  );
}
