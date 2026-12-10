export interface FastSyncConnection { server: string; token: string; vault: string }
export interface FastSyncEntry { path: string; pathHash: string; version: number; mtime: number; size: number }
export interface FastSyncList { notes: FastSyncEntry[]; page: number; pages: number; total: number }
export interface FastSyncInspection {
  path: string;
  outcome: "identical" | "remote-only" | "conflict";
  version: number;
  fingerprint: string;
  remote_bytes: number;
}
