export function normalizeProject(project) {
  const linked = !!project.directoryHandle;
  return {
    ...project, storageVersion: 1,
    needsRelink: linked ? false : !!(project.needsRelink || (!project.storageVersion && (project.lastDiskSavedAt || project.origin === 'device'))),
    folderAccess: linked ? (project.folderAccess || 'unknown') : 'unlinked',
    diskCheckedAt: project.diskCheckedAt || null,
  };
}

export function storageSummary(project, diskPending, conflicts = 0) {
  const p = normalizeProject(project);
  return { storageKind: p.directoryHandle ? 'device' : 'browser', needsRelink: p.needsRelink,
    folderAccess: p.folderAccess, diskCheckedAt: p.diskCheckedAt,
    diskPending: !!diskPending, conflictCount: conflicts };
}

export function storageLabel(status) {
  if (status.storageKind !== 'device') return status.needsRelink ? 'Folder not linked · Locate your saved folder' : 'Browser only · Not saved to disk';
  const access = { missing: 'Linked folder not found', permission: 'Folder permission needed', error: 'Disk check failed', unknown: 'Not checked' };
  if (access[status.folderAccess]) return `Device folder · ${access[status.folderAccess]}`;
  if (status.conflictCount) return 'Device folder · Conflicts need review';
  if (status.diskPending) return 'Device folder · Unsaved changes';
  return status.diskCheckedAt ? 'Device folder · In sync at last check' : 'Device folder · Not checked';
}

export function folderAccessMessage(access) {
  return {
    missing: 'Linked folder not found. Your browser recovery copy is preserved. Locate the folder or save the recovery copy to a new folder.',
    permission: 'Folder access is needed. Continue with the recovery copy, or click Check disk and allow access.',
    error: 'The folder could not be checked. Your browser recovery copy is preserved; try Check disk again.',
  }[access];
}

// A missing child during enumeration is not evidence that the root was deleted.
export async function readDeviceTree(handle, scan, requestPermission = false) {
  let access = 'error';
  try {
    const permission = requestPermission ? await handle.requestPermission({ mode: 'read' }) : await handle.queryPermission({ mode: 'read' });
    if (permission !== 'granted') { access = 'permission'; throw new Error('Permission required'); }
    try { await handle.values().next(); }
    catch (error) { if (error.name === 'NotFoundError') access = 'missing'; throw error; }
    return await scan(handle);
  } catch (error) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') access = 'permission';
    if (error.name === 'NotFoundError' && access !== 'missing') {
      try { await handle.values().next(); }
      catch (probe) { if (probe.name === 'NotFoundError') access = 'missing'; }
    }
    const failure = new Error(folderAccessMessage(access));
    failure.folderAccess = access;
    failure.cause = error;
    throw failure;
  }
}

export default {
  diskPending: true,
  storageLabel,
  workspaceStorageLabel(project, pending, conflicts) {
    return project ? storageLabel(storageSummary(project, pending, conflicts.length)) : '';
  },
  diskCheckLabel(timestamp) { return timestamp ? `Last checked ${new Date(timestamp).toLocaleString()}` : ''; },
};
