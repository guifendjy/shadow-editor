export default function ThemeStore() {
  return {
    theme: "dark",
    toggle() {
      this.theme = this.theme == "dark" ? "light" : "dark";
      this._applyToDom();
    },
    _applyToDom() {
      document.body.setAttribute("data-theme", this.theme);
    },
    init() {
      this._applyToDom();
    },
  };
}
