/** Contrato de planejamento V5. Os tempos são relativos ao início do corte. */
export type AudioTrackSource =
  | { kind: 'original' }
  | { kind: 'imported'; assetId: string };

export type AudioTrack = {
  source: AudioTrackSource;
  trim: { startSeconds: number; endSeconds: number };
  offsetSeconds: number;
  gainDb: number;
  fadeInSeconds: number;
  fadeOutSeconds: number;
};

export type AudioPlan =
  | { version: 1; mode: 'original'; track: AudioTrack & { source: { kind: 'original' } } }
  | { version: 1; mode: 'replace'; track: AudioTrack & { source: { kind: 'imported'; assetId: string } } }
  | { version: 1; mode: 'mix'; tracks: AudioTrack[] }
  | { version: 1; mode: 'remove' };
