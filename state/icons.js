import {
  getIconForFile,
  getIconForFolder,
  getIconForOpenFolder,
  DEFAULT_FILE,
  DEFAULT_FOLDER,
  DEFAULT_FOLDER_OPENED,
} from "vscode-icons-js";

export function fallbackIconName(item) {
  return item?.type === "folder"
    ? item.isOpen
      ? DEFAULT_FOLDER_OPENED
      : DEFAULT_FOLDER
    : DEFAULT_FILE;
}

export function entryIconName(item) {
  const fallback = fallbackIconName(item);
  if (typeof item?.name !== "string" || !item.name) return fallback;
  try {
    const name =
      item.type === "folder"
        ? item.isOpen
          ? getIconForOpenFolder(item.name)
          : getIconForFolder(item.name)
        : getIconForFile(item.name);
    // The package uses plain-object dictionaries. Guard inherited property names
    // as well as malformed results before constructing an asset URL.
    return typeof name === "string" && /^[a-zA-Z0-9_-]+\.svg$/.test(name)
      ? name
      : fallback;
  } catch {
    return fallback;
  }
}

export function entryIconUrl(item, base = import.meta.env?.BASE_URL || "/") {
  return `${base}vscode-icons/${entryIconName(item)}`;
}

export default {
  entryIconUrl,
  handleEntryIconError(event, item) {
    const image = event.target;
    const fallback = `${import.meta.env?.BASE_URL || "/"}vscode-icons/${fallbackIconName(item)}`;
    if (image.getAttribute("src") !== fallback)
      image.setAttribute("src", fallback);
    else image.style.visibility = "hidden";
  },
};
