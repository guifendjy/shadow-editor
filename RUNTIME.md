# Browser workspace compatibility

Shadow Code runs workspace commands inside WebContainers. The editor's own Vite
version runs on the host and is separate from the Vite dependency in a workspace.

The React, Svelte, and JavaScript starters use Vite 7. Run `npm install`, then
`npm run dev`. They also include `npm run build` and `npm run preview`.
The Svelte starter uses Svelte 5 with vite-plugin-svelte 6 (compatible with Vite 7).

Vite 8's Rolldown/WASI dependency can fail inside WebContainers with
`Cannot find native binding` and an npm optional-dependency message. This is
tracked upstream at https://github.com/stackblitz/webcontainer-core/issues/2142
and https://github.com/stackblitz/starters/issues/118.

Existing/imported workspaces keep their manifests and lockfiles. For a Vite 8
project hitting that error, use a Vite 7-compatible dependency set in that
workspace. For vanilla JavaScript or the built-in React starter:

```sh
npm install -D vite@7
```

For a React project with @vitejs/plugin-react, use `vite@7 @vitejs/plugin-react@5`.
For Svelte 5 with @sveltejs/vite-plugin-svelte, use
`vite@7 @sveltejs/vite-plugin-svelte@6`. Check other framework plugins' peer
requirements as well; avoid forcing an incompatible dependency tree. Re-run
`npm run dev` or `npm run build` after installation. Funding/update notices alone
are not installation failures; inspect the exit code and actual error.

## Regression checks

Run `node --test tests/*.test.js` for local regression tests.
With the app dev server running, run `node tests/browser-workspace.cjs` in an
environment with Playwright and Chrome installed. `PLAYWRIGHT_MODULE` can point
to an existing Playwright module and `SHADOW_TEST_URL` can override localhost:5173.
The browser test installs and runs all three Vite templates in disposable
WebContainers and exercises folder and nested file creation through the UI.

Creation passes a base64-encoded helper through the process environment. Passing
raw multiline source to `node -e` lets WebContainer's argument parsing consume
regex escapes; passing raw multiline environment values can silently skip the
helper. Encoding preserves the script while keeping names in a separate JSON
request. Exclusive creation and destination checks remain inside the helper.

## Terminal compatibility warnings

Terminal output is checked for known native binding/addon failures, npm engine
requirements, and peer dependency resolution errors, including commands run
manually after `npm create vite` in an empty workspace. A dismissible advisory
appears above the terminal with context-specific next steps and a reference link.
It does not modify files, rerun commands, suppress terminal output, or replace
workspace/save errors. Ordinary npm funding, update, and deprecation notices do
not trigger it. Detection is heuristic; it cannot identify every incompatible tool.

Output is examined in a bounded 16 KiB window, including messages split across
chunks and ANSI-colored text. Repeated hints are suppressed until the next
command submission or interrupt. A new command clears the previous advisory;
that does not imply the previous command succeeded. Closing the workspace clears
its advisory too.

## Save-state tracking

A workspace now owns a project record with an ID, source, timestamps, optional
root directory handle, and an opt-in disk autosave setting. Project metadata and
file revisions are included in browser recovery snapshots.

Per-file state distinguishes the current content revision, the revision written
to WebContainer, browser-recovery revision, and last disk content. Runtime writes
alone do not claim persistence; browser recovery is acknowledged only after its
IndexedDB transaction commits.

Modified dots represent changes from the initial mounted/discovered content until
the first disk save, then differences from the last known disk content. Untouched
templates and empty-project files start without dots; their separate disk-save
state still records that they have not been exported. Runtime
writes and watcher echoes do not clear them. Disk saves acknowledge each file
only after its writable stream closes successfully; a concurrent newer edit
remains modified. Reverting to the last disk content also clears the dot.
Save includes queued writes from closed tabs. Pending operations are scoped to
their original workspace and cannot write into a replacement workspace.

Save for an imported device folder reuses its original directory handle. Each
manual Save confirms that changes will be written to that folder and requests
read/write permission from the handle. Already-granted browser permission does
not need another browser prompt. Cancelling or denying permission keeps edits.
Unchanged files are skipped, and detected external edits/deletions stop a write
rather than silently overwriting disk changes. The comparison is per-file and
is not an atomic lock against external applications writing concurrently.

Templates and empty projects still use the directory-picker export flow. Browser
recovery and refresh protection are described below. Automatic disk saving and
its settings UI are not yet enabled.

## Browser recovery and project library

The persistence step now saves local recovery snapshots to IndexedDB on this
origin. The setup page lists all successfully persisted projects; Continue
restores the snapshot with its original ID, file baselines, open tabs, active
file, and expanded folders. The Projects button returns to the list after a
successful recovery checkpoint. Linked device folders retain their directory
handles when the browser supports storing them; Save still requests disk write
permission and checks for external changes. Restoring does not overwrite disk.

Recovery runs after editor changes, filesystem watcher events (including terminal
commands), tab changes, and disk saves. Pending editor buffers overlay filesystem
contents, so an unfinished runtime write is still recoverable. Snapshots include
binary assets and empty directories. node_modules, .git, .DS_Store and .vite are
excluded; reinstall dependencies and restart processes after restoring. A 64 MiB
content limit prevents unbounded snapshots. Browser storage quotas may be lower.

A snapshot and its project-list summary commit in one IndexedDB transaction.
Failures leave the previous committed recovery copy intact and display a visible
Save-to-disk warning with a retry action. Revision checks reject stale writes from
other tabs. Source files deleted in the workspace stay absent on recovery; disk
baselines for those deletions are retained. Save applies file deletions only after checking the current disk contents against their recorded baselines.

The beforeunload guard requests the browser's native confirmation when recovery
is pending/failed, runtime/disk writes are pending, or content has not been saved
to disk. Browser prompts cannot force a user to stay, cannot use custom wording,
and are not guaranteed (especially on mobile). A visibilitychange checkpoint is
best effort; continuous recovery is the primary protection. Recovery copies are
local to this browser/site, can be cleared or evicted, and are not a disk backup.
No automatic disk saving is enabled by this step.

Checks: node --test tests/*.test.js; with a dev server and Playwright/Chrome,
run tests/browser-persistence.cjs (PLAYWRIGHT_MODULE and SHADOW_TEST_URL are
supported as in the existing browser tests).

## File icons and removing recovery sessions

`vscode-icons-js` supplies icon filenames, not image assets. `state/icons.js` resolves filenames for explorer rows and editor tabs at render time, including expanded folders and restored projects. Matching upstream SVGs and their license live in `public/vscode-icons`, served from Vite's base URL. This avoids a CDN dependency and cross-origin image restrictions. Keep the lookup package and SVG collection in sync when upgrading; unknown names and failed image requests fall back to default icons.

Each saved-project card offers **Remove from browser**. Confirmation warns when the recovery copy contains changes not saved to disk. Removal deletes the snapshot and summary in one IndexedDB transaction; it never writes to or deletes device files. Revision checks reject concurrent changes, and stale tabs cannot recreate a removed snapshot through autosave.


## Device storage identity and recovery

Creation source (`project.origin`) is historical. The stored directory handle determines whether the workspace is linked to a device folder. A successful first export persists the handle, switches the runtime mode to WORKSPACE, and retains the project ID and creation source. Future saves reuse that handle. The independent folder-access state is available, permission, missing, error, or unknown; sync status is derived from conflicts and file baselines, with a last-checked timestamp. Browser recovery success never implies a successful disk save.

Save and Save to new folder require an empty destination when establishing a new link. This prevents overwriting an unrelated project. Locate folder selects an existing folder, compares it with recovery, and confirms the switch before adopting its handle; it does not write to disk. An empty Locate destination is rejected with guidance to restore using Save to new folder. Failed exports retain the original handle and baselines. New files, including .vscode configuration, use the same inclusion rules as recovery; dependency installations and .git remain excluded.

A missing root is probed separately from a missing child or denied permission. The recovery tree remains intact, the UI reports the missing folder, and the user can locate a replacement or restore to a new folder. When relocating a workspace with unresolved disk conflicts, workspace versions retain their original paths and preserved disk alternatives are exported under a unique `.shadow-disk-versions-*` folder, also mounted into browser recovery. No conflicting version is discarded.

Legacy snapshots with a handle become device-folder workspaces regardless of origin. Historical exports without a persisted handle are marked Folder not linked and must be located once. Summary migration is lazy and read-only; the next normal snapshot commit persists current metadata. Saved lists describe the last recorded check, not continuous live disk monitoring.

Checks: `node --test tests/*.test.js`, `tests/browser-storage-status.cjs`, `tests/browser-save-state.cjs`, `tests/browser-disk-sync.cjs`, and `tests/browser-persistence.cjs`. Browser tests use isolated OPFS fixtures; no user device folders are modified.
