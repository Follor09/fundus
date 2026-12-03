import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { openPath, openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import type { Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

import { SettingsDialog } from "@/components/SettingsDialog";
import { UpdateDialog } from "@/components/UpdateDialog";
import { Button } from "@/components/ui/button";
import { highlightName } from "@/highlight";
import {
  formatCount,
  formatSize,
  formatWhen,
  resolveLang,
  t,
  type Lang,
} from "@/i18n";
import type { IndexStatus, Kind, SearchHit, SearchResponse, Settings, SortKey } from "@/types";
import { lookForUpdate, type UpdateCheck } from "@/updates";

export default function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [lang, setLang] = useState<Lang>("en");
  const [text, setText] = useState("");
  const [kind, setKind] = useState<Kind>("any");
  const [extension, setExtension] = useState("");
  const [matchPath, setMatchPath] = useState(false);
  const [sort, setSort] = useState<SortKey>("name");
  const [ascending, setAscending] = useState(true);
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [status, setStatus] = useState<IndexStatus | null>(null);
  const [selected, setSelected] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);
  const updateRef = useRef<Update | null>(null);
  const dismissedVersion = useRef<string | null>(null);
  const [installChannel, setInstallChannel] = useState("other");
  const [updateCheck, setUpdateCheck] = useState<UpdateCheck>({ kind: "idle" });
  const [updateOffer, setUpdateOffer] = useState<{ version: string; notes: string } | null>(null);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    let unlistenStatus: (() => void) | undefined;
    let unlistenFocus: (() => void) | undefined;
    let unlistenSettings: (() => void) | undefined;
    void (async () => {
      try {
        const loaded = await invoke<Settings>("get_settings");
        setSettings(loaded);
        setLang(resolveLang(loaded.language));
        setStatus(await invoke<IndexStatus>("index_status"));
      } catch (loadError) {
        setError(String(loadError));
      }
      unlistenStatus = await listen<IndexStatus>("index-status", (event) => {
        setStatus(event.payload);
      });
      unlistenFocus = await listen("focus-search", () => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
      unlistenSettings = await listen("open-settings", () => setSettingsOpen(true));
      inputRef.current?.focus();
      void invoke<string>("install_channel").then(setInstallChannel).catch(() => {});
    })();
    return () => {
      unlistenStatus?.();
      unlistenFocus?.();
      unlistenSettings?.();
    };
  }, []);

  function updateStatusText() {
    if (updateCheck.kind === "checking") return t(lang, "updateChecking");
    if (updateCheck.kind === "uptodate") return t(lang, "updateUpToDate");
    if (updateCheck.kind === "available") return t(lang, "updateAvailable", { version: updateCheck.version });
    if (updateCheck.kind === "error") return updateCheck.message || t(lang, "updateError");
    return "";
  }

  function dismissOffer() {
    if (updateOffer) dismissedVersion.current = updateOffer.version;
    setUpdateOffer(null);
  }

  async function installAvailable() {
    const version = updateOffer?.version ?? (updateCheck.kind === "available" ? updateCheck.version : "");
    if (installChannel === "deb") {
      await openUrl("https://it-microevo.de/fundus/");
      if (version) dismissedVersion.current = version;
      setUpdateOffer(null);
      return;
    }
    const update = updateRef.current;
    if (!update) return;
    setInstalling(true);
    try {
      await update.downloadAndInstall();
      await relaunch();
    } catch (installError) {
      const message = installError instanceof Error ? installError.message : String(installError);
      setUpdateCheck({ kind: "error", message });
      setInstalling(false);
    }
  }

  async function checkUpdates(nag: boolean) {
    setUpdateCheck({ kind: "checking" });
    const previous = updateRef.current;
    const found = await lookForUpdate();
    if (previous && previous !== found.update) {
      await previous.close().catch(() => {});
    }
    updateRef.current = found.update;
    setUpdateCheck(found.status);
    if (nag && found.status.kind === "available" && dismissedVersion.current !== found.status.version) {
      setUpdateOffer({ version: found.status.version, notes: found.status.notes });
    }
  }

  useEffect(() => {
    if (!settings?.auto_check_updates) return;
    const timer = window.setTimeout(() => {
      void checkUpdates(true);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [settings?.auto_check_updates]);

  useEffect(() => {
    const id = ++requestId.current;
    const extensions = extension
      .split(/[\s,;]+/)
      .map((part) => part.trim().replace(/^\./, ""))
      .filter(Boolean);
    void invoke<SearchResponse>("search", {
      request: { text, kind, extensions, matchPath, sort, ascending, limit: 200 },
    })
      .then((response) => {
        if (id !== requestId.current) return;
        setResult(response);
        setSelected(0);
        setError("");
      })
      .catch((searchError: unknown) => {
        if (id === requestId.current) setError(String(searchError));
      });
  }, [text, kind, extension, matchPath, sort, ascending]);

  const hits = result?.hits ?? [];
  const current = hits[selected];

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (settingsOpen) return;
      const target = event.target as HTMLElement | null;
      const inField = target?.tagName === "INPUT" || target?.tagName === "TEXTAREA";
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setSelected((index) => Math.min(index + 1, Math.max(hits.length - 1, 0)));
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setSelected((index) => Math.max(index - 1, 0));
      } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        if (current) void reveal(current);
      } else if (event.key === "Enter") {
        event.preventDefault();
        if (current) void openHit(current);
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c") {
        const field = inputRef.current;
        const hasSelection = field && document.activeElement === field && field.selectionStart !== field.selectionEnd;
        if (!hasSelection && current) {
          event.preventDefault();
          void copyPath(current.path);
        }
      } else if (event.key === "Escape") {
        if (text) {
          setText("");
        } else if (!inField || document.activeElement === inputRef.current) {
          void invoke("hide_window");
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, hits.length, settingsOpen, text]);

  async function openHit(hit: SearchHit) {
    await openPath(hit.path);
  }

  async function reveal(hit: SearchHit) {
    await revealItemInDir(hit.path);
  }

  async function copyPath(path: string) {
    try {
      await invoke("copy_text", { text: path });
      setNotice(t(lang, "copied"));
      window.setTimeout(() => setNotice(""), 1200);
    } catch (copyError) {
      setError(String(copyError));
    }
  }

  function chooseSort(next: SortKey) {
    if (sort === next) {
      setAscending(!ascending);
      return;
    }
    setSort(next);
    setAscending(next === "name" || next === "path");
  }

  const scanning = status?.scanning || result?.scanning;
  const indexed = status?.indexed ?? result?.indexed ?? 0;
  const mode = status?.mode || result?.mode || "idle";
  const modeLabel = mode === "watch" ? t(lang, "live") : mode === "poll" ? t(lang, "poll") : t(lang, "idle");

  return (
    <div className="app">
      <header className="topbar" data-tauri-drag-region>
        <div>
          <p className="wordmark">Fundus</p>
          <p className="tag">{t(lang, "localOnly")}</p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => setSettingsOpen(true)}>
          {t(lang, "settings")}
        </Button>
      </header>

      <div className="query">
        <input
          ref={inputRef}
          className="query-input"
          value={text}
          placeholder={t(lang, "searchPlaceholder")}
          onChange={(event) => setText(event.target.value)}
          aria-label={t(lang, "searchPlaceholder")}
          spellCheck={false}
          autoCapitalize="off"
        />
        <div className="filters">
          <div className="segment" role="tablist" aria-label={t(lang, "all")}>
            {(["any", "file", "dir"] as const).map((value) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={kind === value}
                className={kind === value ? "is-on" : ""}
                onClick={() => setKind(value)}
              >
                {t(lang, value === "any" ? "all" : value === "file" ? "files" : "folders")}
              </button>
            ))}
          </div>
          <label className="ext">
            <span>{t(lang, "extension")}</span>
            <input
              value={extension}
              placeholder={t(lang, "extensionHint")}
              onChange={(event) => setExtension(event.target.value)}
              spellCheck={false}
            />
          </label>
          <label className="path-toggle">
            <input
              type="checkbox"
              checked={matchPath}
              onChange={(event) => setMatchPath(event.target.checked)}
            />
            <span>{t(lang, "matchPath")}</span>
          </label>
          <Button variant="outline" size="sm" onClick={() => void invoke("reindex")}>
            {t(lang, "reindex")}
          </Button>
        </div>
      </div>

      <div className="table-head" role="row">
        <SortButton label={t(lang, "name")} active={sort === "name"} ascending={ascending} onClick={() => chooseSort("name")} />
        <SortButton label={t(lang, "path")} active={sort === "path"} ascending={ascending} onClick={() => chooseSort("path")} />
        <SortButton label={t(lang, "size")} active={sort === "size"} ascending={ascending} onClick={() => chooseSort("size")} />
        <SortButton label={t(lang, "modified")} active={sort === "date"} ascending={ascending} onClick={() => chooseSort("date")} />
      </div>

      <div className="results" role="listbox" aria-label={t(lang, "searchPlaceholder")}>
        {!text && !extension && hits.length === 0 ? <p className="empty">{t(lang, "emptyHint")}</p> : null}
        {(text || extension) && hits.length === 0 && !scanning ? (
          <p className="empty">{t(lang, "noResults")}</p>
        ) : null}
        {hits.map((hit, index) => (
          <button
            key={`${hit.path}-${index}`}
            type="button"
            role="option"
            aria-selected={index === selected}
            className={index === selected ? "row is-selected" : "row"}
            onClick={() => setSelected(index)}
            onDoubleClick={() => void openHit(hit)}
          >
            <span className="name">
              <i aria-hidden>{hit.isDir ? "▸" : "·"}</i>
              {highlightName(hit.name, text)}
            </span>
            <span className="parent">{hit.parent}</span>
            <span className="size">{formatSize(hit.size, hit.isDir, lang)}</span>
            <span className="when">{formatWhen(hit.modifiedMs, lang)}</span>
          </button>
        ))}
      </div>

      <footer className="statusbar">
        <span>
          {scanning ? t(lang, "indexing") + " " : ""}
          {result && result.total > hits.length
            ? t(lang, "showing", { shown: formatCount(hits.length, lang), n: formatCount(result.total, lang) })
            : result?.total === 1
              ? t(lang, "matchOne")
              : t(lang, "matches", { n: formatCount(result?.total ?? 0, lang) })}
          {result
            ? ` · ${(Number.isFinite(result.elapsedUs) ? result.elapsedUs / 1000 : 0).toLocaleString(lang === "de" ? "de-DE" : "en-GB", { maximumFractionDigits: 1 })} ms`
            : ""}
          {" · "}
          {t(lang, "indexed", { n: formatCount(indexed, lang) })}
          {" · "}
          {modeLabel}
        </span>
        <span className="actions">
          <button type="button" disabled={!current} onClick={() => current && void openHit(current)}>
            {t(lang, "open")}
          </button>
          <button type="button" disabled={!current} onClick={() => current && void reveal(current)}>
            {t(lang, "reveal")}
          </button>
          <button type="button" disabled={!current} onClick={() => current && void copyPath(current.path)}>
            {notice || t(lang, "copyPath")}
          </button>
        </span>
      </footer>
      <p className="help">{error || status?.error || t(lang, "help")}</p>

      {settings ? (
        <SettingsDialog
          open={settingsOpen}
          lang={lang}
          settings={settings}
          onOpenChange={setSettingsOpen}
          onSaved={(next, warning) => {
            setSettings(next);
            setLang(resolveLang(next.language));
            if (warning) setNotice(warning);
          }}
          updateLabel={updateStatusText()}
          onCheckUpdates={() => void checkUpdates(false)}
          checkingUpdates={updateCheck.kind === "checking" || installing}
          canInstall={updateCheck.kind === "available"}
          debInstall={installChannel === "deb"}
          onInstall={() => void installAvailable()}
        />
      ) : null}
      {updateOffer ? (
        <UpdateDialog
          open
          lang={lang}
          version={updateOffer.version}
          notes={updateOffer.notes}
          debInstall={installChannel === "deb"}
          installing={installing}
          onLater={dismissOffer}
          onInstall={() => void installAvailable()}
        />
      ) : null}
    </div>
  );
}

function SortButton({
  label,
  active,
  ascending,
  onClick,
}: {
  label: string;
  active: boolean;
  ascending: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className={active ? "sort is-active" : "sort"} onClick={onClick} aria-sort={active ? (ascending ? "ascending" : "descending") : "none"}>
      {label}
      {active ? (ascending ? " ↑" : " ↓") : ""}
    </button>
  );
}
