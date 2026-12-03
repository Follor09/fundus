import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { t, type Lang } from "@/i18n";

export function UpdateDialog({
  open,
  lang,
  version,
  notes,
  debInstall,
  installing,
  onInstall,
  onLater,
}: {
  open: boolean;
  lang: Lang;
  version: string;
  notes: string;
  debInstall: boolean;
  installing: boolean;
  onInstall: () => void;
  onLater: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !installing) onLater(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(lang, "updateTitle")}</DialogTitle>
          <DialogDescription>{t(lang, "updateAvailable", { version })}</DialogDescription>
        </DialogHeader>
        {debInstall ? <p className="text-sm text-[var(--muted)]">{t(lang, "updateDeb")}</p> : null}
        {notes ? (
          <div className="grid gap-1">
            <p className="text-sm font-medium">{t(lang, "updateNotes")}</p>
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-md border border-[var(--line)] bg-[var(--paper-2)] p-3 text-xs">{notes}</pre>
          </div>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={onLater} disabled={installing}>
            {t(lang, "updateLater")}
          </Button>
          <Button onClick={onInstall} disabled={installing}>
            {installing ? t(lang, "updateDownloading") : debInstall ? t(lang, "updateOpenPage") : t(lang, "updateInstall")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
