export type LocalPersistenceMode = "browser_sqlite_wasm";

export type SyncMode = "local_only" | "electric_sql";

export interface DataRuntimeCapabilities {
  persistence: LocalPersistenceMode;
  syncMode: SyncMode;
  supportsBackgroundSync: boolean;
}

export interface SyncCheckpoint {
  updatedAt: string;
  cursor: string | null;
}

export const DEFAULT_CAPABILITIES: DataRuntimeCapabilities = {
  persistence: "browser_sqlite_wasm",
  syncMode: "local_only",
  supportsBackgroundSync: false,
};
