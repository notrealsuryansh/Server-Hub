import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  isValidSemver,
  normalizeReleaseTag,
  packageVersion,
  resolveCiReleaseInfo,
  toBundleVersion,
} from './release-version.mjs';

export function updateCargoPackageVersion(cargoToml, newVersion) {
  const lines = cargoToml.split(/\r?\n/);
  const eol = cargoToml.includes('\r\n') ? '\r\n' : '\n';
  let inPackage = false;
  let updated = false;

  const out = lines.map((line) => {
    const trimmed = line.trim();
    if (/^\[.+\]$/.test(trimmed)) {
      inPackage = trimmed === '[package]';
      return line;
    }
    if (inPackage && !updated && /^version\s*=\s*"[^"]*"/.test(trimmed)) {
      updated = true;
      return line.replace(/version\s*=\s*"[^"]*"/, `version = "${newVersion}"`);
    }
    return line;
  });

  if (!updated) {
    throw new Error('Could not find [package] version field in Cargo.toml');
  }
  return out.join(eol);
}

export function syncProjectVersion({
  rootDir = process.cwd(),
  version,
  tag,
  resolveCi = false,
  env = process.env,
  dryRun = false,
} = {}) {
  const pkgPath = path.join(rootDir, 'package.json');
  const tauriConfPath = path.join(rootDir, 'src-tauri', 'tauri.conf.json');
  const cargoTomlPath = path.join(rootDir, 'src-tauri', 'Cargo.toml');

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const baseVersion = packageVersion(pkg);

  let releaseTag;
  let appVersion;
  let bundleVersion;

  if (resolveCi) {
    const resolved = resolveCiReleaseInfo({
      githubRef: env.GITHUB_REF || '',
      githubRefName: env.GITHUB_REF_NAME || '',
      inputTag: env.INPUT_RELEASE_TAG || env.RELEASE_TAG || '',
      baseVersion,
      runNumber: env.GITHUB_RUN_NUMBER || '',
    });
    releaseTag = resolved.releaseTag;
    appVersion = resolved.appVersion;
    bundleVersion = resolved.bundleVersion;
  } else {
    const rawTarget = version || tag || baseVersion;
    const normalized = normalizeReleaseTag(rawTarget);
    if (!normalized || !isValidSemver(normalized)) {
      throw new Error(`Invalid SemVer version: "${rawTarget}"`);
    }
    appVersion = normalized;
    bundleVersion = toBundleVersion(normalized);
    releaseTag = tag ? tag.trim() : `v${normalized}`;
  }

  if (!isValidSemver(appVersion) || !isValidSemver(bundleVersion)) {
    throw new Error(`Resolved version is not valid SemVer: app="${appVersion}", bundle="${bundleVersion}"`);
  }

  const pkgNext = JSON.stringify({ ...pkg, version: appVersion }, null, 2) + '\n';

  let tauriConfNext = null;
  if (fs.existsSync(tauriConfPath)) {
    const tauriConf = JSON.parse(fs.readFileSync(tauriConfPath, 'utf8'));
    // Tauri WiX MSI bundling rejects prerelease identifiers; use numeric MAJOR.MINOR.PATCH.
    tauriConfNext = JSON.stringify({ ...tauriConf, version: bundleVersion }, null, 2) + '\n';
  }

  let cargoNext = null;
  if (fs.existsSync(cargoTomlPath)) {
    const cargoToml = fs.readFileSync(cargoTomlPath, 'utf8');
    cargoNext = updateCargoPackageVersion(cargoToml, bundleVersion);
  }

  if (!dryRun) {
    fs.writeFileSync(pkgPath, pkgNext, 'utf8');
    if (tauriConfNext !== null) fs.writeFileSync(tauriConfPath, tauriConfNext, 'utf8');
    if (cargoNext !== null) fs.writeFileSync(cargoTomlPath, cargoNext, 'utf8');
  }

  return { releaseTag, appVersion, bundleVersion, dryRun };
}

function getArgValue(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1] && !process.argv[idx + 1].startsWith('--')) {
    return process.argv[idx + 1];
  }
  return undefined;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const version = getArgValue('--version');
  const tag = getArgValue('--tag');
  const githubOutput = getArgValue('--github-output');
  const resolveCi = process.argv.includes('--resolve-ci');
  const dryRun = process.argv.includes('--dry-run');

  const result = syncProjectVersion({ version, tag, resolveCi, dryRun });
  if (githubOutput) {
    fs.appendFileSync(
      githubOutput,
      `release_tag=${result.releaseTag}\napp_version=${result.appVersion}\nbundle_version=${result.bundleVersion}\n`,
      'utf8'
    );
  }
  console.log(
    `${dryRun ? '[dry-run] ' : ''}Synced ServerHub version -> app=${result.appVersion}, bundle=${result.bundleVersion} (tag: ${result.releaseTag})`
  );
}
