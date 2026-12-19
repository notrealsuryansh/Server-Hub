const RELEASE_URL = 'https://api.github.com/repos/notrealsuryansh/Server-Hub/releases/latest';
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function normalizeReleaseTag(tagName) {
  if (typeof tagName !== 'string') return null;
  const tag = tagName.trim().replace(/^v/i, '');
  return tag || null;
}

export function isValidSemver(value) {
  return typeof value === 'string' && SEMVER_RE.test(value.trim());
}

export function packageVersion(packageJson) {
  return typeof packageJson?.version === 'string' && packageJson.version.trim()
    ? packageJson.version.trim()
    : '0.0.0';
}

export function toBundleVersion(version) {
  const clean = normalizeReleaseTag(version) || '0.0.0';
  const match = clean.match(/^(\d+\.\d+\.\d+)/);
  return match ? match[1] : '0.0.0';
}

export function resolveCiReleaseInfo({
  githubRef = '',
  githubRefName = '',
  inputTag = '',
  baseVersion = '1.0.0',
  runNumber = '',
} = {}) {
  const safeBase = normalizeReleaseTag(baseVersion) || '1.0.0';
  let releaseTag = '';

  if (typeof githubRef === 'string' && githubRef.startsWith('refs/tags/v') && githubRefName.trim()) {
    releaseTag = githubRefName.trim();
  } else if (typeof inputTag === 'string' && inputTag.trim()) {
    releaseTag = inputTag.trim();
  } else if (runNumber !== undefined && runNumber !== null && String(runNumber).trim()) {
    releaseTag = `v${toBundleVersion(safeBase)}-build.${String(runNumber).trim()}`;
  } else {
    releaseTag = `v${safeBase}`;
  }

  const normalized = normalizeReleaseTag(releaseTag);
  const appVersion = normalized && isValidSemver(normalized) ? normalized : (isValidSemver(safeBase) ? safeBase : '1.0.0');
  const bundleVersion = toBundleVersion(appVersion);

  return { releaseTag, appVersion, bundleVersion };
}

export async function resolveReleaseVersion({
  fetchImpl = fetch,
  packageJson,
  url = RELEASE_URL,
  env = process.env,
} = {}) {
  const envVersion = normalizeReleaseTag(env?.APP_VERSION) || normalizeReleaseTag(env?.RELEASE_TAG);
  if (envVersion) {
    return envVersion;
  }

  const fallback = packageVersion(packageJson);
  try {
    const response = await fetchImpl(url, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return fallback;
    const release = await response.json();
    return normalizeReleaseTag(release?.tag_name) || fallback;
  } catch {
    return fallback;
  }
}

export { RELEASE_URL };
