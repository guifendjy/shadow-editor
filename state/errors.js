/** Explicit reporting boundary for failures that block work or threaten unsaved edits. */
export default {
  raiseError({
    code = "APPLICATION_ERROR",
    source = "System",
    title = "Something went wrong",
    message = "Please try again.",
    cause = null,
    kind = "error",
  } = {}) {
    const details = cause instanceof Error ? cause.message : String(cause ?? "");
    const next = { code, source, title, message, details, kind: kind === "notice" ? "notice" : "error" };
    // A failed stream or repeated autosave must not flood the panel and output log.
    if (this.ERROR && Object.keys(next).every(key => this.ERROR[key] === next[key])) return this.ERROR;
    // An expected cancellation should not conceal an unresolved major failure.
    if (next.kind === "notice" && this.ERROR?.kind === "error") return this.ERROR;
    this.ERROR = next;
    this.logToOutput(source, `${title}: ${message}${details ? ` (${details})` : ""}`, next.kind === "notice" ? "info" : "error");
    return next;
  },

  clearError(code = null) {
    if (code === null || this.ERROR?.code === code) this.ERROR = null;
  },
};
