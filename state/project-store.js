import { normalizeProject, storageSummary } from './storage-status.js';
const DB_NAME = 'shadow-code-projects';
let database;

function openDatabase() {
  if (!database) {
    database = new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) return reject(new Error('Browser storage is unavailable.'));
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('projects', { keyPath: 'project.id' });
        request.result.createObjectStore('summaries', { keyPath: 'id' });
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Close older Shadow Code tabs to enable project storage.'));
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); database = null; };
        resolve(db);
      };
    }).catch(error => { database = null; throw error; });
  }
  return database;
}

async function read(store, key) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const request = key === undefined ? tx.objectStore(store).getAll() : tx.objectStore(store).get(key);
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error || new Error('Project read failed.'));
    tx.onerror = () => {};
  });
}

export const projectStore = {
  async list() {
    const summaries = await read('summaries');
    // Lazily upgrade legacy list entries using their snapshot's actual handle.
    return (await Promise.all(summaries.map(async summary => {
      if (summary.storageKind) return summary;
      const snapshot = await read('projects', summary.id);
      return snapshot ? { ...summary, ...storageSummary(snapshot.project, snapshot.diskPending, snapshot.diskConflicts?.length || 0) } : { ...summary, storageKind: 'browser', needsRelink: true };
    }))).sort((a, b) => b.savedAt - a.savedAt);
  },
  async load(id) {
    const snapshot = await read('projects', id);
    if (!snapshot || snapshot.schemaVersion !== 1 || !snapshot.tree || !Array.isArray(snapshot.fileStates))
      throw new Error('This recovery copy is missing or uses an unsupported format.');
    return { ...snapshot, project: normalizeProject(snapshot.project) };
  },
  async remove(id, expectedRevision) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['projects', 'summaries'], 'readwrite');
      let failure;
      const request = tx.objectStore('projects').get(id);
      request.onsuccess = () => {
        if (request.result && request.result.revision !== expectedRevision) {
          failure = new Error('This project changed in another tab. Refresh the list and review it before removing it.');
          tx.abort();
          return;
        }
        tx.objectStore('projects').delete(id);
        tx.objectStore('summaries').delete(id);
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(failure || tx.error || new Error('Could not remove this recovery copy.'));
      tx.onerror = () => {};
    });
  },
  async save(snapshot, expectedRevision) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['projects', 'summaries'], 'readwrite');
      let failure;
      const fail = error => { failure = error; tx.abort(); };
      const request = tx.objectStore('projects').get(snapshot.project.id);
      request.onsuccess = () => {
        if ((request.result?.revision || 0) !== expectedRevision) {
          fail(new Error('This project was updated or removed in another tab. Save your changes to disk, then reopen the project to avoid overwriting its recovery copy.'));
          return;
        }
        try {
          const revision = expectedRevision + 1;
          tx.objectStore('projects').put({ ...snapshot, revision });
          tx.objectStore('summaries').put({
            id: snapshot.project.id, name: snapshot.project.name,
            origin: snapshot.project.origin, savedAt: snapshot.savedAt,
            savedLabel: new Date(snapshot.savedAt).toLocaleString(),
            ...storageSummary(snapshot.project, snapshot.diskPending, snapshot.diskConflicts?.length || 0), fileCount: snapshot.fileCount,
          });
        } catch (error) { fail(error); }
      };
      tx.oncomplete = () => resolve(expectedRevision + 1);
      tx.onabort = () => reject(failure || tx.error || new Error('Browser recovery failed. Save to disk before leaving.'));
      tx.onerror = () => {};
    });
  },
};
