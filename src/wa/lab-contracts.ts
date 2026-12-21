import type { WireVariantId } from '../protocol/sticker-audio-envelope.ts';
import type { AudioProfile } from '../media/conversion-async.ts';

export const LAB_VERSION = '4.5.4';
export const LAB_PRESETS = {
  T0: 'Controle B',
  T1: 'Controle de mídia A',
  T2: 'Waveform de 64 bytes',
  T3: 'Message secret de 32 bytes',
  T4: 'Todos os metadados adicionais do sticker',
  'T4-ts': 'Somente stickerSentTs',
  'T4-avatar': 'Somente isAvatar',
  'T4-ai': 'Somente isAiSticker',
  'T4-lottie': 'Somente isLottie',
  T5: 'EXIF sem sound-sha256',
  T6: 'Combinado exploratório',
  T7: 'Posterior · campo 24 ausente',
  T8: 'Perfil de referência coelhobugado',
  T13: 'Par original Coelho · envio ZapSticker',
  T14: 'Corte com áudio Compatibilidade · exportar para a referência',
  T15: 'Par do T14 · envio ZapSticker',
  custom: 'Comparação de variante',
} as const;
export const LAB_VARIANTS = ['envelope134', 'envelope134-ptt', 'legacy26'] as const satisfies readonly WireVariantId[];
export type LabPreset = keyof typeof LAB_PRESETS;
export type LabOrigin = 'A' | 'B' | 'local' | 'cut';
export type LabOptions = { origin: LabOrigin; preset: LabPreset; variant: WireVariantId; audioProfile?: AudioProfile };
export function labPresetOrigin(preset: LabPreset): LabOrigin | undefined {
  switch (preset) {
    case 'custom': return undefined;
    case 'T1': return 'A';
    case 'T13':
    case 'T15': return 'local';
    case 'T14': return 'cut';
    default: return 'B';
  }
}
export function sameLabOptions(left: LabOptions | undefined, right: LabOptions | undefined) {
  return left?.origin === right?.origin && left?.preset === right?.preset && left?.variant === right?.variant &&
    (left?.audioProfile ?? 'original') === (right?.audioProfile ?? 'original');
}
export type LabField = { path: string; wire: 0 | 2; value: string; changed: boolean };

export type LabSummary = LabOptions & {
  version: '4.5.3' | typeof LAB_VERSION;
  baseline: 'T0';
  input: { webp: string; ogg: string };
  output: { webp: string; ogg: string };
  unchanged: { webp: boolean; ogg: boolean };
  dimensions: { width: number; height: number; frames: number };
  webpFlags: number;
  wireSeconds: number;
  exif: 'absent' | 'without-hash' | 'matched' | 'removed';
  fields: LabField[];
  audioCommand?: string[];
};

export function labFactors(options: LabOptions) {
  const { preset } = options;
  const allSticker = preset === 'T4' || preset === 'T6';
  return {
    waveform: preset === 'T2' || preset === 'T6',
    secret: preset === 'T3' || preset === 'T6',
    timestamp: allSticker || preset === 'T4-ts',
    avatar: allSticker || preset === 'T4-avatar',
    aiSticker: allSticker || preset === 'T4-ai',
    lottie: allSticker || preset === 'T4-lottie',
    removeExifHash: preset === 'T5' || preset === 'T6' || preset === 'T8' || options.audioProfile === 'compatibility',
    omitField24: preset === 'T7' || preset === 'T8',
    reference: preset === 'T8',
  };
}

export function labFields(options: LabOptions, width: number, height: number, oggBytes: number, wireSeconds: number): LabField[] {
  const f = labFactors(options);
  const legacy = options.variant === 'legacy26';
  const ptt = options.variant !== 'envelope134';
  const field = (path: string, wire: 0 | 2, value: string, changed = false): LabField => ({ path, wire, value, changed });
  return [
    field('Message.134/1/26', 2, legacy ? 'ausente' : 'StickerMessage', legacy),
    field('Message.26', 2, legacy ? 'StickerMessage' : 'ausente', legacy),
    field('Sticker.24', 0, legacy || f.omitField24 ? 'ausente' : '0', legacy || f.omitField24),
    field('Sticker.12 (firstFrameSidecar)', 2, 'ausente'),
    field('Sticker.23 (mediaKeyDomain)', 0, 'ausente'),
    field('Sticker.25', 2, 'ausente'),
    field('Sticker.26', 2, 'AudioMessage'),
    field('Sticker.6/7 (height/width)', 0, f.reference ? 'ausente' : `${height}/${width} (já presentes em T0)`, f.reference),
    field('Sticker.13 (isAnimated)', 0, 'true'),
    field('Sticker.18 (stickerSentTs)', 0, f.timestamp ? 'timestamp Unix em ms' : 'ausente', f.timestamp),
    field('Sticker.19 (isAvatar)', 0, f.avatar ? 'false' : 'ausente', f.avatar),
    field('Sticker.20 (isAiSticker)', 0, f.aiSticker ? 'false' : 'ausente', f.aiSticker),
    field('Sticker.21 (isLottie)', 0, f.lottie ? 'false' : 'ausente', f.lottie),
    field('Audio.2 (mimetype)', 2, 'audio/ogg; codecs=opus'),
    field('Audio.4 (fileLength)', 0, String(oggBytes)),
    field('Audio.5 (seconds)', 0, String(wireSeconds)),
    field('Audio.6 (ptt)', 0, ptt ? 'true' : 'ausente', ptt),
    field('Audio.17/74 (ContextInfo)', 2, 'ausente'),
    field('Audio.18 (streamingSidecar)', 2, legacy ? 'ausente' : `${10 * Math.ceil((Math.floor(oggBytes / 16) + 1) * 16 / (64 * 1024))} bytes`, legacy),
    field('Audio.19 (waveform)', 2, f.waveform ? '64 bytes' : 'ausente', f.waveform),
    field('Message.35/3 (messageSecret)', 2, f.secret ? '32 bytes novos no envio' : 'ausente', f.secret),
  ];
}

