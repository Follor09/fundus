import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { formatHotkey, t, type Lang } from "@/i18n";
import type { SaveResponse, Settings } from "@/types";

export function SettingsDialog({
  open: isOpen,
  lang,
  settings,
  onOpenChange,
  onSaved,
  updateLabel,
  onCheckUpdates,
  checkingUpdates,
  canInstall,
  debInstall,
  onInstall,
}: {
  open: boolean;
  lang: Lang;
  settings: Settings;
  onOpenChange: (open: boolean) => void;
  onSaved: (settings: Settings, warning: string) => void;
  updateLabel: string;
  onCheckUpdates: () => void;
  checkingUpdates: boolean;
  canInstall: boolean;
  debInstall: boolean;
  onInstall: () => void;
}) {
  const [draft, setDraft] = useState(settings);
  const [names, setNames] = useState(settings.excluded_dir_names.join("\n"));
  const [recording, setRecording] = useState(false);
  const [hotkeyError, setHotkeyError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");

  function reset(next: Settings) {
    setDraft(next);
    setNames(next.excluded_dir_names.join("\n"));
    setHotkeyError(false);
    setFormError("");
  }

  async function addFolder(list: "roots" | "excluded_paths") {
    const picked = await open({ directory: true, multiple: false });
    if (typeof picked !== "string" || !picked) return;
    setDraft((current) => {
      const values = current[list];
      if (values.includes(picked)) return current;
      return { ...current, [list]: [...values, picked] };
    });
  }

  async function save() {
    setBusy(true);
    setFormError("");
    const next: Settings = {
      ...draft,
      excluded_dir_names: names
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    };
    try {
      const response = await invoke<SaveResponse>("save_settings", { settings: next });
      onSaved(response.settings, response.warning);
      onOpenChange(false);
    } catch (error) {
      setFormError(String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(value) => {
        if (value) reset(settings);
        onOpenChange(value);
      }}
    >
      <DialogContent
        onKeyDown={(event) => {
          if (!recording) return;
          if (["Control", "Alt", "Shift", "Meta"].includes(event.key)) {
            event.preventDefault();
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          if (!(event.ctrlKey || event.altKey || event.shiftKey || event.metaKey)) {
            setHotkeyError(true);
            return;
          }
          setHotkeyError(false);
          setRecording(false);
          setDraft((current) => ({
            ...current,
            hotkey: {
              ctrl: event.ctrlKey,
              alt: event.altKey,
              shift: event.shiftKey,
              super: event.metaKey,
              code: event.code,
            },
          }));
        }}
      >
        <DialogHeader>
          <DialogTitle>{t(lang, "settings")}</DialogTitle>
          <DialogDescription>{t(lang, "localOnly")}</DialogDescription>
        </DialogHeader>

        <div className="grid min-h-0 gap-4 overflow-y-auto pr-1">
          <FolderList
            label={t(lang, "included")}
            paths={draft.roots}
            addLabel={t(lang, "addFolder")}
            removeLabel={t(lang, "remove")}
            onAdd={() => void addFolder("roots")}
            onRemove={(path) =>
              setDraft((current) => ({
                ...current,
                roots: current.roots.filter((item) => item !== path),
              }))
            }
          />
          <FolderList
            label={t(lang, "excluded")}
            paths={draft.excluded_paths}
            addLabel={t(lang, "addFolder")}
            removeLabel={t(lang, "remove")}
            onAdd={() => void addFolder("excluded_paths")}
            onRemove={(path) =>
              setDraft((current) => ({
                ...current,
                excluded_paths: current.excluded_paths.filter((item) => item !== path),
              }))
            }
          />
          <label className="grid gap-1 text-sm">
            <span>{t(lang, "excludedNames")}</span>
            <textarea
              className="min-h-28 rounded-md border border-[var(--line)] bg-[var(--paper-2)] p-2 font-mono text-xs"
              value={names}
              onChange={(event) => setNames(event.target.value)}
            />
            <span className="text-[var(--muted)]">{t(lang, "excludedNamesHint")}</span>
          </label>
          <div className="grid gap-1 text-sm">
            <span>{t(lang, "hotkey")}</span>
            <Input
              readOnly
              value={recording ? t(lang, "recordHotkey") : formatHotkey(draft.hotkey, lang)}
              onFocus={() => setRecording(true)}
              onBlur={() => setRecording(false)}
              aria-invalid={hotkeyError}
            />
            <span className="text-[var(--muted)]">
              {hotkeyError ? t(lang, "hotkeyHint") : t(lang, "hotkeyHint")}
            </span>
          </div>
          <label className="flex items-center justify-between gap-3 text-sm">
            <span>{t(lang, "autoCheckUpdates")}</span>
            <Switch
              checked={draft.auto_check_updates}
              onCheckedChange={(checked) =>
                setDraft((current) => ({ ...current, auto_check_updates: checked }))
              }
            />
          </label>
          <div className="grid gap-2 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span>{updateLabel}</span>
              <Button type="button" variant="outline" size="sm" onClick={onCheckUpdates} disabled={checkingUpdates}>
                {t(lang, "checkUpdates")}
              </Button>
            </div>
            {canInstall ? (
              <Button type="button" size="sm" onClick={onInstall}>
                {debInstall ? t(lang, "updateOpenPage") : t(lang, "updateInstall")}
              </Button>
            ) : null}
          </div>
          <label className="flex items-center justify-between gap-3 text-sm">
            <span>{t(lang, "startAtLogin")}</span>
            <Switch
              checked={draft.start_at_login}
              onCheckedChange={(checked) =>
                setDraft((current) => ({ ...current, start_at_login: checked }))
              }
            />
          </label>
          <label className="grid gap-1 text-sm">
            <span>{t(lang, "language")}</span>
            <select
              className="h-9 rounded-md border border-[var(--line)] bg-[var(--paper-2)] px-2"
              value={draft.language}
              onChange={(event) =>
                setDraft((current) => ({ ...current, language: event.target.value }))
              }
            >
              <option value="system">{t(lang, "system")}</option>
              <option value="de">Deutsch</option>
              <option value="en">English</option>
            </select>
          </label>
          {formError ? <p className="text-sm text-[var(--danger)]">{formError}</p> : null}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t(lang, "cancel")}
          </Button>
          <Button onClick={() => void save()} disabled={busy}>
            {t(lang, "save")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function FolderList({
  label,
  paths,
  addLabel,
  removeLabel,
  onAdd,
  onRemove,
}: {
  label: string;
  paths: string[];
  addLabel: string;
  removeLabel: string;
  onAdd: () => void;
  onRemove: (path: string) => void;
}) {
  return (
    <div className="grid gap-2 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span>{label}</span>
        <Button type="button" variant="outline" size="sm" onClick={onAdd}>
          {addLabel}
        </Button>
      </div>
      {paths.length === 0 ? <p className="text-[var(--muted)]">—</p> : null}
      <ul className="grid gap-1">
        {paths.map((path) => (
          <li
            key={path}
            className="flex items-center justify-between gap-2 rounded-md border border-[var(--line)] px-2 py-1"
          >
            <span className="truncate font-mono text-xs">{path}</span>
            <Button type="button" variant="ghost" size="sm" onClick={() => onRemove(path)}>
              {removeLabel}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
