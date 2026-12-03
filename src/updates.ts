import { check, type Update } from "@tauri-apps/plugin-updater";

export type UpdateCheck =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "uptodate" }
  | { kind: "available"; version: string; notes: string }
  | { kind: "error"; message: string };

export async function lookForUpdate(): Promise<{ status: UpdateCheck; update: Update | null }> {
  try {
    const update = await check();
    if (!update) {
      return { status: { kind: "uptodate" }, update: null };
    }
    return {
      status: { kind: "available", version: update.version, notes: update.body ?? "" },
      update,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { status: { kind: "error", message }, update: null };
  }
}
