import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidSemver,
  normalizeReleaseTag,
  packageVersion,
  resolveCiReleaseInfo,
  resolveReleaseVersion,
  toBundleVersion,
} from './release-version.mjs';

test('normalizes a leading v from release tags', () => {
  assert.equal(normalizeReleaseTag('v1.2.3'), '1.2.3');
  assert.equal(normalizeReleaseTag('  V2.0.0 '), '2.0.0');
});

test('rejects missing or invalid release tags', () => {
  assert.equal(normalizeReleaseTag(''), null);
  assert.equal(normalizeReleaseTag(null), null);
  assert.equal(normalizeReleaseTag({}), null);
});

test('validates SemVer and extracts WiX-safe numeric bundleVersion', () => {
  assert.equal(isValidSemver('1.2.3'), true);
  assert.equal(isValidSemver('1.2.3-build.42'), true);
  assert.equal(isValidSemver('not-a-version'), false);
  assert.equal(toBundleVersion('v1.2.3-build.42'), '1.2.3');
  assert.equal(toBundleVersion('2.4.0'), '2.4.0');
});

test('uses a valid GitHub release tag', async () => {
  const version = await resolveReleaseVersion({
    packageJson: { version: '0.0.0' },
    env: {},
    fetchImpl: async () => ({ ok: true, json: async () => ({ tag_name: 'v3.4.5' }) }),
  });
  assert.equal(version, '3.4.5');
});

test('prefers APP_VERSION or RELEASE_TAG env override in CI builds', async () => {
  let fetched = false;
  const fetchImpl = async () => {
    fetched = true;
    return { ok: true, json: async () => ({ tag_name: 'v9.9.9' }) };
  };
  assert.equal(
    await resolveReleaseVersion({ packageJson: { version: '1.0.0' }, env: { APP_VERSION: 'v2.1.0-build.7' }, fetchImpl }),
    '2.1.0-build.7'
  );
  assert.equal(
    await resolveReleaseVersion({ packageJson: { version: '1.0.0' }, env: { RELEASE_TAG: 'v2.2.0' }, fetchImpl }),
    '2.2.0'
  );
  assert.equal(fetched, false);
});

test('falls back for invalid responses and offline builds', async () => {
  const fallback = { version: '1.0.7' };
  assert.equal(await resolveReleaseVersion({ packageJson: fallback, env: {}, fetchImpl: async () => ({ ok: true, json: async () => ({}) }) }), '1.0.7');
  assert.equal(await resolveReleaseVersion({ packageJson: fallback, env: {}, fetchImpl: async () => ({ ok: false }) }), '1.0.7');
  assert.equal(await resolveReleaseVersion({ packageJson: fallback, env: {}, fetchImpl: async () => { throw new Error('offline'); } }), '1.0.7');
});

test('resolves CI release metadata cleanly for tags, manual inputs, and branch builds', () => {
  assert.deepEqual(
    resolveCiReleaseInfo({ githubRef: 'refs/tags/v2.5.0', githubRefName: 'v2.5.0', baseVersion: '1.0.0', runNumber: '9' }),
    { releaseTag: 'v2.5.0', appVersion: '2.5.0', bundleVersion: '2.5.0' }
  );
  assert.deepEqual(
    resolveCiReleaseInfo({ githubRef: 'refs/heads/main', inputTag: 'v1.4.0-rc.1', baseVersion: '1.0.0', runNumber: '10' }),
    { releaseTag: 'v1.4.0-rc.1', appVersion: '1.4.0-rc.1', bundleVersion: '1.4.0' }
  );
  assert.deepEqual(
    resolveCiReleaseInfo({ githubRef: 'refs/heads/main', baseVersion: '1.0.0-build.4', runNumber: '12' }),
    { releaseTag: 'v1.0.0-build.12', appVersion: '1.0.0-build.12', bundleVersion: '1.0.0' }
  );
});

test('uses a safe package fallback when package metadata is incomplete', () => {
  assert.equal(packageVersion({}), '0.0.0');
});
