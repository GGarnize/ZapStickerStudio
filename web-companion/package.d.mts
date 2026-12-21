export interface PortableSummary {
  bytes: number;
  audioBytes: number;
  duration: number;
  audioDuration: number;
  frames: number;
  fps: number;
  quality: number;
}
export function makePackage(input: {
  webp: Uint8Array;
  ogg: Uint8Array;
  mp4?: Uint8Array;
  cutSeconds: number;
  fps: number;
  quality: number;
  budget: number | null;
}): Promise<{ archive: Uint8Array; summary: PortableSummary }>;
