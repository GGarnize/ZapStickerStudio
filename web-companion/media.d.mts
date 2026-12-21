export const MAX_SECONDS: number;
export function inspectSticker(bytes: Uint8Array, options?: { staticImage?: boolean; allowSimpleStatic?: boolean }): { durationMs: number; frameEnds: number[]; exif?: { offset: number; next: number; data: Uint8Array } };
export function inspectOpus(bytes: Uint8Array, maxSeconds?: number): { durationMs: number };
export function sha256(bytes: Uint8Array): Promise<{ hex: string; base64: string }>;
export function readExif(data: Uint8Array): Record<string, unknown>;
export function stickerExif(bytes: Uint8Array, audioHash: string, packageId: string, options?: { staticImage?: boolean }): Uint8Array;
