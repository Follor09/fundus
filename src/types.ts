export type Kind = "any" | "file" | "dir";
export type SortKey = "name" | "path" | "date" | "size";

export interface Hotkey {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  super: boolean;
  code: string;
}

export interface Settings {
  roots: string[];
  excluded_paths: string[];
  excluded_dir_names: string[];
  hotkey: Hotkey;
  start_at_login: boolean;
  language: string;
  auto_check_updates: boolean;
}

export interface SearchHit {
  name: string;
  path: string;
  parent: string;
  size: number;
  modifiedMs: number;
  isDir: boolean;
  ext: string;
}

export interface SearchResponse {
  hits: SearchHit[];
  total: number;
  elapsedUs: number;
  indexed: number;
  scanning: boolean;
  mode: string;
  error: string;
}

export interface IndexStatus {
  scanning: boolean;
  indexed: number;
  mode: string;
  error: string;
  roots: string[];
}

export interface SaveResponse {
  settings: Settings;
  warning: string;
}
