import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeReleaseTag, packageVersion, resolveReleaseVersion } from './release-version.mjs';

test('normalizes a leading v from release tags', () => {
  assert.equal(normalizeReleaseTag('v1.2.3'), '1.2.3');
  assert.equal(normalizeReleaseTag('  V2.0.0 '), '2.0.0');
});

test('rejects missing or invalid release tags', () => {
  assert.equal(normalizeReleaseTag(''), null);
  assert.equal(normalizeReleaseTag(null), null);
  assert.equal(normalizeReleaseTag({}), null);
});

test('uses a valid GitHub release tag', async () => {
  const version = await resolveReleaseVersion({
    packageJson: { version: '0.0.0' },
    fetchImpl: async () => ({ ok: true, json: async () => ({ tag_name: 'v3.4.5' }) }),
  });
  assert.equal(version, '3.4.5');
});

test('falls back for invalid responses and offline builds', async () => {
  const fallback = { version: '1.0.7' };
  assert.equal(await resolveReleaseVersion({ packageJson: fallback, fetchImpl: async () => ({ ok: true, json: async () => ({}) }) }), '1.0.7');
  assert.equal(await resolveReleaseVersion({ packageJson: fallback, fetchImpl: async () => ({ ok: false }) }), '1.0.7');
  assert.equal(await resolveReleaseVersion({ packageJson: fallback, fetchImpl: async () => { throw new Error('offline'); } }), '1.0.7');
});

test('uses a safe package fallback when package metadata is incomplete', () => {
  assert.equal(packageVersion({}), '0.0.0');
});
