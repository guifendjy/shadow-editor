# Explorer creation and keyboard commands

Select a folder name to choose the destination without changing the active editor. Use its arrow to expand/collapse it. Selecting a file targets its parent; selecting the workspace heading targets the root. Folder name buttons also support Left/Right for expansion.

New File / New Folder opens one inline draft at the chosen destination. Enter or the checkmark creates the item; Escape or the cancel button cancels it. The name and destination stay fixed when selection changes or the input loses focus. Repeating either creation command focuses the existing draft. Creation reveals a hidden sidebar. A new file opens pinned; a new folder is selected and expanded.

Names are individual names, not paths. Local validation rejects empty names, separators, reserved names, overly long names and names excluded from the explorer. Duplicate names and creation failures use the shared ERROR interface; the typed draft is retained for known failures. Exclusive filesystem creation inside WebContainer prevents overwriting a file created concurrently by the shell. The draft is disabled during submission. A failure to refresh the explorer after successful creation uses the central ERROR panel and explicitly says the item already exists.

Existing properties remain unchanged. Added state:

- `selectedExplorerId`: selected explorer entry ID, or null for workspace root.
- `entryCreation`: draft with id, workspaceGeneration, kind, parentPath, parentId, depth, name, error and pending fields; null when inactive.
- `keybindingOverrides`: user bindings keyed by command ID.

`createWorkspaceEntry(directory)` remains the entry point for starting creation. `confirmWorkspaceEntry()` performs creation; `cancelWorkspaceEntry()` dismisses an idle draft.

# Commands and bindings

Buttons and keyboard handling share `executeCommand("file.new")` and `executeCommand("folder.new")`. Add commands in `state/keybindings.js`. Availability is checked before consuming a key. The listener is installed with the existing window effect and removed on cleanup.

Defaults (`Mod` = Ctrl on Windows/Linux, Command on macOS):

- New file: `Mod+Alt+N`, plus `Mod+N` when delivered by the browser.
- New folder: `Mod+Alt+Shift+N`.

Browsers and operating systems can reserve shortcuts, including Ctrl/Cmd+N; the buttons remain available. Modified letter bindings use physical letter keys so Option-generated characters do not break them. Plain-letter shortcuts are intentionally unsupported.

Terminal input, ordinary text inputs, the creation input, IME composition, auto-repeat and events already handled by CodeMirror are excluded. Unhandled app shortcuts may run inside CodeMirror. Shortcut hints come from the active configuration.

To configure bindings from a Workspace method:

```js
this.setKeybinding("file.new", ["Mod+Alt+P"]);
this.setKeybinding("folder.new", []); // Disable this command's shortcuts.
```

The method returns false for invalid bindings or conflicts with another command. Overrides persist in browser storage (`shadow-code.keybindings.v1`); if storage is unavailable they apply for the current session. A settings screen and command palette can use this API later.

Run `node --test tests/*.test.js` for regression checks. Live browser checks should cover root and nested creation, keyboard-only confirmation and cancellation, narrow screens, duplicate submissions and shortcut behavior with editor/terminal focus.


# Creation reliability and module boundaries

- `state/explorer.js`: explorer selection, expansion, keyboard actions, drafts, creation orchestration, and explorer filesystem scans. The existing `handleExplorerClikAction` name is preserved for template compatibility.
- `state/tabs.js`: tab activation/pinning, file opening, closing, disposal and drag ordering. Explorer clicks delegate to the tab opening API.
- `state/editor.js`: editor instances, text saving and filesystem-to-editor content synchronization.
- `state/workspace.js`: workspace import/export, templates and watcher lifecycle.
- `state/entry-creation.js`: filename validation and the subprocess creation protocol.

The helper invokes Node with `--` before user-derived arguments. Creation uses exclusive `wx` for files and nonrecursive `mkdir` for folders. Dedicated process exit codes communicate known outcomes independently of terminal output. Output rejection or a stalled output stream cannot report a successful exit as failure. If the process exit itself is unavailable, the app reports an unconfirmed outcome and retires the draft; it does not automatically retry a possibly completed mutation.

Each draft has an ID and workspace generation. Each submission also has an operation identity. Container identity and generation are checked after asynchronous work; workspace teardown invalidates outstanding operations. Scans and tab loading additionally check their own operation validity before applying results. Creation, explorer refresh and editor opening have separate error handling. Late editor errors cannot clear a newer draft or be labeled as explorer-refresh failures.

The new global error codes are `ENTRY_CREATE_FAILED`, `ENTRY_CREATE_UNCONFIRMED`, `EXPLORER_REFRESH_FAILED`, and `ENTRY_OPEN_FAILED`. No HTML or CSS changes are required.

## Directory-confinement boundary

The helper rejects parent traversal and symbolic-link components. It enters each directory, validates the resulting location, and creates using only the basename, avoiding a second resolution of the originally checked full path. Tests cover a symlink substitution before entry and a replacement of the original pathname after checking on native Node.

These checks are defense in depth, **not an atomic project-root security boundary**. WebContainer's public filesystem/process APIs expose no documented root-anchored exclusive create operation with a no-symlink traversal guarantee. Native Node's current-directory behavior cannot be assumed to be an identical guarantee in the emulated runtime. Concurrently moving an entered directory outside the project root is also outside what pathname validation can securely prevent.

Strict project-root confinement against hostile sibling processes requires a runtime-enforced scoped filesystem operation or a sandbox whose filesystem root is the project root. Do not claim that this helper provides that guarantee, or use it as an isolation boundary for mutually untrusted processes. References: https://webcontainers.io/api and https://nodejs.org/api/fs.html.
