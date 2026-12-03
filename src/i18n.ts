export type Lang = "en" | "de";

const en = {
  searchPlaceholder: "File name…",
  emptyHint: "Type to find files and folders.",
  noResults: "No matches",
  indexing: "Updating the index…",
  matchOne: "1 match",
  matches: "{n} matches",
  showing: "Showing {shown} of {n}",
  indexed: "{n} indexed",
  open: "Open",
  reveal: "Show in folder",
  copyPath: "Copy path",
  copied: "Path copied",
  settings: "Settings",
  all: "All",
  files: "Files",
  folders: "Folders",
  name: "Name",
  path: "Path",
  size: "Size",
  modified: "Modified",
  matchPath: "Also search the path",
  extension: "Extension",
  extensionHint: "pdf, png",
  included: "Included folders",
  excluded: "Excluded folders",
  excludedNames: "Skip folder names",
  excludedNamesHint: "One name per line. A folder with that name is not indexed.",
  addFolder: "Add folder",
  remove: "Remove",
  hotkey: "Hotkey",
  recordHotkey: "Press a shortcut",
  hotkeyHint: "Use Ctrl, Alt, Shift, or Super plus a key.",
  startAtLogin: "Start at login",
  language: "Language",
  system: "System",
  reindex: "Rebuild index",
  close: "Close",
  live: "Live",
  poll: "Every 5s",
  idle: "Idle",
  help: "Space joins terms. * and ? are wildcards. ext:pdf  type:folder  path:docs",
  localOnly: "Local index. No telemetry.",
  autoCheckUpdates: "Automatically check for updates",
  checkUpdates: "Check for updates",
  updateChecking: "Checking…",
  updateUpToDate: "You’re up to date.",
  updateAvailable: "Version {version} is available.",
  updateError: "Could not check for updates.",
  updateTitle: "Update available",
  updateInstall: "Install now",
  updateLater: "Not now",
  updateDownloading: "Downloading the update…",
  updateDeb: "This .deb install cannot replace itself. The download page has the new version.",
  updateOpenPage: "Open download page",
  updateNotes: "Release notes",
  save: "Save",
  cancel: "Cancel",
  warning: "Check the folder list.",
  loadError: "Fundus could not reach the index.",
  folderMissing: "That folder could not be added.",
  dir: "Folder",
  bytes: "B",
};

const de: Record<keyof typeof en, string> = {
  searchPlaceholder: "Dateiname…",
  emptyHint: "Tippen, um Dateien und Ordner zu finden.",
  noResults: "Keine Treffer",
  indexing: "Index wird aktualisiert…",
  matchOne: "1 Treffer",
  matches: "{n} Treffer",
  showing: "{shown} von {n} Treffern",
  indexed: "{n} indiziert",
  open: "Öffnen",
  reveal: "Im Ordner zeigen",
  copyPath: "Pfad kopieren",
  copied: "Pfad kopiert",
  settings: "Einstellungen",
  all: "Alle",
  files: "Dateien",
  folders: "Ordner",
  name: "Name",
  path: "Pfad",
  size: "Größe",
  modified: "Geändert",
  matchPath: "Auch im Pfad suchen",
  extension: "Endung",
  extensionHint: "pdf, png",
  included: "Enthaltene Ordner",
  excluded: "Ausgeschlossene Ordner",
  excludedNames: "Ordnernamen überspringen",
  excludedNamesHint: "Ein Name pro Zeile. Ein Ordner mit diesem Namen wird nicht indiziert.",
  addFolder: "Ordner hinzufügen",
  remove: "Entfernen",
  hotkey: "Tastenkürzel",
  recordHotkey: "Kürzel drücken",
  hotkeyHint: "Strg, Alt, Umschalt oder Super zusammen mit einer Taste.",
  startAtLogin: "Beim Anmelden starten",
  language: "Sprache",
  system: "System",
  reindex: "Index neu aufbauen",
  close: "Schließen",
  live: "Live",
  poll: "Alle 5 s",
  idle: "Bereit",
  help: "Leerzeichen verbindet Begriffe. * und ? sind Platzhalter. ext:pdf  typ:ordner  path:docs",
  localOnly: "Lokaler Index. Keine Telemetrie.",
  autoCheckUpdates: "Automatisch nach Updates suchen",
  checkUpdates: "Nach Updates suchen",
  updateChecking: "Wird geprüft…",
  updateUpToDate: "Du bist auf dem neuesten Stand.",
  updateAvailable: "Version {version} ist verfügbar.",
  updateError: "Updates konnten nicht geprüft werden.",
  updateTitle: "Update verfügbar",
  updateInstall: "Jetzt installieren",
  updateLater: "Nicht jetzt",
  updateDownloading: "Update wird geladen…",
  updateDeb: "Diese .deb-Installation kann sich nicht selbst ersetzen. Die neue Version liegt auf der Download-Seite.",
  updateOpenPage: "Download-Seite öffnen",
  updateNotes: "Änderungen",
  save: "Sichern",
  cancel: "Abbrechen",
  warning: "Bitte die Ordnerliste prüfen.",
  loadError: "Fundus erreicht den Index nicht.",
  folderMissing: "Dieser Ordner ließ sich nicht hinzufügen.",
  dir: "Ordner",
  bytes: "B",
};

const dictionaries = { en, de };

export function resolveLang(setting: string | undefined): Lang {
  if (setting === "de" || setting === "en") return setting;
  return navigator.language.toLowerCase().startsWith("de") ? "de" : "en";
}

export function t(lang: Lang, key: keyof typeof en, vars?: Record<string, string | number>) {
  let text: string = dictionaries[lang][key];
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.replaceAll(`{${name}}`, String(value));
    }
  }
  return text;
}

export function formatHotkey(hotkey: { ctrl: boolean; alt: boolean; shift: boolean; super: boolean; code: string }, lang: Lang) {
  const parts: string[] = [];
  if (hotkey.ctrl) parts.push(lang === "de" ? "Strg" : "Ctrl");
  if (hotkey.alt) parts.push("Alt");
  if (hotkey.shift) parts.push(lang === "de" ? "Umschalt" : "Shift");
  if (hotkey.super) parts.push("Super");
  parts.push(keyLabel(hotkey.code, lang));
  return parts.join(" + ");
}

export function keyLabel(code: string, lang: Lang) {
  if (code === "Space") return lang === "de" ? "Leertaste" : "Space";
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  if (code === "ArrowUp") return "↑";
  if (code === "ArrowDown") return "↓";
  if (code === "ArrowLeft") return "←";
  if (code === "ArrowRight") return "→";
  return code;
}

export function formatSize(bytes: number, isDir: boolean, lang: Lang) {
  if (isDir) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 ? 0 : value >= 10 ? 0 : 1;
  return `${value.toLocaleString(lang === "de" ? "de-DE" : "en-GB", { maximumFractionDigits: digits, minimumFractionDigits: digits })} ${units[unit]}`;
}

export function formatWhen(ms: number, lang: Lang) {
  if (!ms) return "—";
  return new Intl.DateTimeFormat(lang === "de" ? "de-DE" : "en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(ms);
}

export function formatCount(value: number, lang: Lang) {
  return value.toLocaleString(lang === "de" ? "de-DE" : "en-GB");
}
