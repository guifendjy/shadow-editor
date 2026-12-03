# Application errors

`ERROR` belongs to the shared Workspace state. It is `null` when the panel is hidden. Call `raiseError` from any Workspace module to show a major failure:

```js
this.raiseError({
  code: "WORKSPACE_SAVE_FAILED",
  source: "Workspace",
  title: "Workspace was not fully saved",
  message: "Keep this workspace open and try saving again.",
  cause: err,
});
```

The panel uses `code`, `source`, `title`, `message`, `details`, and `kind`. `raiseError` extracts the technical message from `cause`, logs the failure, and avoids repeating an identical active error. Details render as text, never HTML. The panel persists until dismissed or its operation recovers.

Use `clearError()` to dismiss, or `clearError("WORKSPACE_SAVE_FAILED")` to clear only that failure on success. Do not clear all errors when an unrelated operation succeeds.

Report only failures that block workspace startup, disconnect the shell, or prevent saving edits. Keep routine validation, individual file-open failures, and ordinary command output in the output log. Setup directory-picker cancellation is an explicit exception: use `kind: "notice"`, with calm explanatory copy. Notices cannot replace a current major failure. Cancelling a save destination simply returns without showing an error.

`initWorkspace` returns `true` when ready and `false` after reporting a startup failure. Callers must check that result before showing success or using the shell. Concurrent startup calls share the same operation. Failed startup releases resources and clears loading state so setup can be retried.

No catch-all global error listener is installed; each operation explicitly decides whether its failure belongs in this panel.
