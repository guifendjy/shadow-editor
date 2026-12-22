// This code runs in the project's preview origin, not the editor.
function reportNavigation(editorOrigin) {
  if (window.parent === window) return;
  const report = (replace = false) =>
    parent.postMessage(
      {
        type: "shadow:location",
        url: location.href,
        replace,
      },
      editorOrigin,
    );
  for (const method of ["pushState", "replaceState"]) {
    const original = history[method];
    history[method] = function (...args) {
      const result = original.apply(this, args);
      report(method === "replaceState");
      return result;
    };
  }
  for (const type of ["pageshow", "popstate", "hashchange"])
    addEventListener(type, () => report());
  report();
}

const frame = () => document.getElementById("preview-iframe");
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

export default {
  previewHistory: [],
  previewIndex: -1,
  previewExpanded: false,
  previewOrigin: "",
  async connectPreview(container) {
    const receive = (event) => {
      if (
        event.source !== frame()?.contentWindow ||
        event.origin !== this.previewOrigin ||
        event.data?.type !== "shadow:location"
      )
        return;
      this.visitPreview(event.data.url, {
        fromPage: true,
        replace: event.data.replace === true,
      });
    };
    window.addEventListener("message", receive);
    this.runtime.disposables.push(() =>
      window.removeEventListener("message", receive),
    );
    try {
      await container.setPreviewScript(
        "(" +
          reportNavigation.toString() +
          ")(" +
          JSON.stringify(location.origin) +
          ")",
      );
    } catch (error) {
      this.logToOutput(
        "Preview",
        "Page navigation tracking unavailable: " + error.message,
        "warn",
      );
    }
  },
  resetPreview(url = null) {
    this.previewOrigin = url ? new URL(url).origin : "";
    this.previewUrl = null;
    this.previewHistory = [];
    this.previewIndex = -1;
    this.previewExpanded = false;
    if (url) this.visitPreview(url);
    else frame()?.removeAttribute("src");
  },
  visitPreview(value, { fromPage = false, replace = false } = {}) {
    if (!this.previewOrigin || typeof value !== "string") return;
    let url;
    try {
      url = new URL(value, this.previewUrl || this.previewOrigin);
    } catch {
      return;
    }
    if (
      url.origin !== this.previewOrigin ||
      url.protocol !== "https:" ||
      url.username ||
      url.password
    ) {
      if (!fromPage) {
        this.logToOutput(
          "Preview",
          "Only project routes can open here.",
          "warn",
        );
        const input = document.getElementById("preview-address");
        input.value = this.previewUrl.slice(this.previewOrigin.length);
        input.setCustomValidity("Enter a path or URL on the project server.");
        input.reportValidity();
      }
      return;
    }
    if (fromPage && replace && this.previewIndex >= 0) {
      this.previewHistory = this.previewHistory.map((entry, i) =>
        i === this.previewIndex ? url.href : entry,
      );
      this.previewUrl = url.href;
    } else if (url.href !== this.previewUrl) {
      const prefix = this.previewHistory.slice(
        0,
        this.previewIndex + (replace ? 0 : 1),
      );
      this.previewHistory = [...prefix, url.href].slice(-100);
      this.previewIndex = this.previewHistory.length - 1;
      this.previewUrl = url.href;
    }
    if (!fromPage) this.refreshPreview();
  },
  movePreview(step) {
    const index = this.previewIndex + step;
    if (!this.previewHistory[index]) return;
    this.previewIndex = index;
    this.previewUrl = this.previewHistory[index];
    this.refreshPreview();
  },
  openPreviewWindow() {
    if (this.previewUrl)
      window.open(this.previewUrl, "_blank", "noopener,noreferrer");
  },
  submitPreview(event) {
    event.preventDefault();
    this.visitPreview(event.currentTarget.elements.address.value);
  },
  refreshPreview() {
    if (this.previewUrl) frame().src = this.previewUrl;
  },
  minimizePreview() {
    this.previewExpanded = false;
    this.showPreview = false;
  },
  resizePanel(event, panel) {
    const grip = event.currentTarget;
    const target = grip.parentElement;
    const vertical = panel === "terminal";
    const sign = panel === "explorer" ? 1 : -1;
    const coordinate = vertical ? "clientY" : "clientX";
    const initial = vertical ? target.offsetHeight : target.offsetWidth;
    const apply = (delta) => {
      const max = vertical
        ? target.parentElement.clientHeight - 90
        : panel === "explorer"
          ? window.innerWidth * 0.45
          : target.parentElement.clientWidth - 216;
      const size = clamp(
        initial + delta * sign,
        vertical ? 160 : panel === "preview" ? 270 : 180,
        max,
      );
      document.documentElement.style.setProperty(
        "--" + panel + "-size",
        size + "px",
      );
    };
    if (event.type === "keydown") {
      const keys = vertical
        ? ["ArrowUp", "ArrowDown"]
        : ["ArrowLeft", "ArrowRight"];
      if (!keys.includes(event.key)) return;
      event.preventDefault();
      apply(event.key === keys[0] ? -20 : 20);
      return;
    }
    if (event.button !== 0) return;
    grip.setPointerCapture(event.pointerId);
    const move = (e) => apply(e[coordinate] - event[coordinate]);
    grip.addEventListener("pointermove", move);
    grip.addEventListener(
      "lostpointercapture",
      () => grip.removeEventListener("pointermove", move),
      { once: true },
    );
  },
};
