import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeProject, storageSummary, storageLabel, readDeviceTree } from '../state/storage-status.js';
import { createProject } from '../state/project-state.js';

const handle = (entryError = null) => ({ queryPermission: async () => 'granted', async *values() { if (entryError) throw entryError; } });

test('storage identity follows the handle, independently of creation source', () => {
  for (const origin of ['empty', 'template', 'device']) {
    const project = createProject({ name: 'demo', origin, directoryHandle: handle() });
    assert.match(storageLabel(storageSummary(project, false)), /Device folder.*In sync/);
    assert.match(storageLabel(storageSummary(project, true)), /Unsaved changes/);
    assert.equal(project.origin, origin);
  }
});

test('legacy metadata is migrated without inventing a device-folder link', () => {
  assert.equal(normalizeProject({ origin: 'empty', lastDiskSavedAt: 123 }).needsRelink, true);
  assert.equal(normalizeProject({ origin: 'device' }).needsRelink, true);
  assert.equal(normalizeProject({ origin: 'template' }).needsRelink, false);
  const linked = normalizeProject({ origin: 'empty', directoryHandle: handle() });
  assert.equal(linked.folderAccess, 'unknown');
  assert.equal(storageSummary(linked, false).storageKind, 'device');
});

test('missing or unverified folders cannot be displayed as in sync', () => {
  for (const folderAccess of ['missing', 'permission', 'error', 'unknown'])
    assert.doesNotMatch(storageLabel(storageSummary({ directoryHandle: handle(), folderAccess, diskCheckedAt: 123 }, false)), /In sync/);
  assert.match(storageLabel(storageSummary({ directoryHandle: handle(), folderAccess: 'available' }, false, 1)), /Conflicts/);
});

test('a removed root is distinguished from a missing child and denied permission', async () => {
  const missing = new DOMException('missing', 'NotFoundError');
  await assert.rejects(readDeviceTree(handle(missing), () => assert.fail()), error => error.folderAccess === 'missing');
  await assert.rejects(readDeviceTree(handle(), () => { throw missing; }), error => error.folderAccess === 'error');
  await assert.rejects(readDeviceTree({ queryPermission: async () => 'denied' }, () => assert.fail()), error => error.folderAccess === 'permission');
});
