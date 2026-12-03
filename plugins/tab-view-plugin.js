// Keep the workaround local to tab headers: moving a media panel can reload it.
export default function TabViewPlugin(Shadow) {
  const positions = new WeakMap();
  const queuedParents = new WeakSet();

  Shadow.directive("s-tab-order", ({ el, expression, execute }) => {
    const position = execute(expression);
    if (!Number.isInteger(position) || position < 0) return;
    positions.set(el, position);
    const parent = el.parentElement;
    if (!parent || queuedParents.has(parent)) return;
    queuedParents.add(parent);

    // Realm updates row bindings in a queue. Reconcile after this batch finishes.
    queueMicrotask(() => {
      queuedParents.delete(parent);
      const rows = Array.from(parent.children).filter(row => positions.has(row));
      rows.sort((a, b) => positions.get(a) - positions.get(b));
      const focused = parent.ownerDocument.activeElement;
      let cursor = parent.firstElementChild;
      for (const row of rows) {
        if (row === cursor) cursor = cursor.nextElementSibling;
        else parent.insertBefore(row, cursor);
      }
      if (focused && parent.contains(focused) && parent.ownerDocument.activeElement !== focused) {
        focused.focus({ preventScroll: true });
      }
    });
  });

  Shadow.directive("s-media-src", ({ el, expression, execute }) => {
    const value = execute(expression);
    // These sources are synchronous object URLs owned by openFile/disposeTab.
    const source = typeof value === "string" && value.startsWith("blob:") ? value : null;
    if (el.getAttribute("src") === source) return;
    if (source === null) el.removeAttribute("src");
    else el.setAttribute("src", source);
  });
}
