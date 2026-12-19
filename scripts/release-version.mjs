const RELEASE_URL = 'https://api.github.com/repos/notrealsuryansh/TUI/releases/latest';

export function normalizeReleaseTag(tagName) {
  if (typeof tagName !== 'string') return null;
  const tag = tagName.trim().replace(/^v/i, '');
  return tag || null;
}

export function packageVersion(packageJson) {
  return typeof packageJson?.version === 'string' && packageJson.version.trim()
    ? packageJson.version.trim()
    : '0.0.0';
}

export async function resolveReleaseVersion({ fetchImpl = fetch, packageJson, url = RELEASE_URL } = {}) {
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
