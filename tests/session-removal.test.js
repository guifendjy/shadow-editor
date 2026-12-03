import test from 'node:test';
import assert from 'node:assert/strict';
import persistence from '../state/persistence.js';
import { projectStore } from '../state/project-store.js';

for (const accept of [false, true]) test(`session removal confirmation ${accept ? 'accepts' : 'cancels'}`, async t => {
  const original = { ...projectStore }, oldWindow = globalThis.window;
  t.after(() => { Object.assign(projectStore, original); globalThis.window = oldWindow; });
  let removed = false;
  globalThis.window = { confirm(message) { assert.match(message, /will be lost/); assert.match(message, /device will not be deleted/); return accept; } };
  projectStore.load = async () => ({ project: { name: 'Example' }, diskPending: true, revision: 3 });
  projectStore.remove = async (id, revision) => { assert.equal(id, 'one'); assert.equal(revision, 3); removed = true; };
  projectStore.list = async () => [{ id: 'two' }];
  const state = { ...persistence, runtime: {}, savedProjects: [{ id: 'one' }, { id: 'two' }] };
  await state.removeSavedProject('one');
  assert.equal(removed, accept);
  assert.equal(state.savedProjects.length, accept ? 1 : 2);
  assert.equal(state.deletingProjectId, null);
});

test('failed removal retains the project and reports the error', async t => {
  const original = { ...projectStore }, oldWindow = globalThis.window;
  t.after(() => { Object.assign(projectStore, original); globalThis.window = oldWindow; });
  globalThis.window = { confirm: () => true };
  projectStore.load = async () => ({ project: { name: 'Example' }, revision: 1 });
  projectStore.remove = async () => { throw new Error('revision conflict'); };
  const state = { ...persistence, runtime: {}, savedProjects: [{ id: 'one' }] };
  await state.removeSavedProject('one');
  assert.equal(state.savedProjects.length, 1);
  assert.match(state.storageError, /revision conflict/);
});
