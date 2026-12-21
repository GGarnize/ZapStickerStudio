export const ENTRY_LIMITS: Readonly<Record<'manifest.json' | 'figurinha.webp' | 'audio.ogg' | 'corte.mp4', number>>;
export function readStoredZip(bytes: Uint8Array, limits: {
  maxBytes: number; minEntries: number; maxEntries: number; maxName: number;
  entryLimit(name: string): number;
}): Map<string, Uint8Array>;
export function writeStoredZip(entries: ReadonlyMap<string, Uint8Array>): Uint8Array;
