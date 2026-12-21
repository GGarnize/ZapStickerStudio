import { inspectOpus, inspectSticker, sha256 } from '../../web-companion/media.mjs';
import { writeStoredZip } from '../../web-companion/zip.mjs';

export const OFFICIAL = {
  staticBytes: 100 * 1024, animatedBytes: 500 * 1024, trayBytes: 50 * 1024,
  audioBytes: 256 * 1024, preferredAudioBytes: 100 * 1024, durationMs: 10_000,
  minStickers: 3, maxStickers: 30, bitrateKbps: 64,
} as const;
export const OFFICIAL_VISUAL_ATTEMPTS = {
  animated: [[20, 75], [20, 55], [10, 55], [10, 35], [5, 20], [5, 5]],
  static: [[0, 75], [0, 55], [0, 35], [0, 15], [0, 0]],
} as const;

export type OfficialPackOptions = {
  identifier: string;
  name: string;
  publisher: string;
  animated: boolean;
  emojis: string[];
};

type Sticker = { webp: Uint8Array; opus?: Uint8Array; emojis?: string[] };
const encoder = new TextEncoder();
const emojiPattern = /^(?:\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F)?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*(?:[\u{E0020}-\u{E007E}]+\u{E007F})?)$/u;

export function assertEmojis(emojis: string[]) {
  if (!Array.isArray(emojis) || emojis.length < 1 || emojis.length > 3
      || emojis.some((emoji) => typeof emoji !== 'string' || emoji.length > 64 || !emojiPattern.test(emoji))) {
    throw new Error('Informe de 1 a 3 emojis válidos por figurinha.');
  }
}

export function assertOfficialOptions(options: OfficialPackOptions | undefined, count: number, draft = false): asserts options is OfficialPackOptions {
  const minimum = draft ? 1 : OFFICIAL.minStickers;
  if (count < minimum || count > OFFICIAL.maxStickers) throw new Error(`Selecione de ${minimum} a ${OFFICIAL.maxStickers} figurinhas para o perfil Oficial.`);
  if (!options || typeof options.identifier !== 'string' || options.identifier.length > 128
      || !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(options.identifier) || options.identifier.includes('..') || options.identifier.endsWith('.')
      || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(options.identifier)) {
    throw new Error('Use até 128 caracteres no identificador. São permitidos letras ASCII, números, ponto, hífen e sublinhado.');
  }
  for (const value of [options.name, options.publisher]) {
    if (typeof value !== 'string' || !value.trim() || value.length > 128) throw new Error('Informe nome e autor com até 128 caracteres.');
  }
  if (typeof options.animated !== 'boolean') throw new Error('Selecione um tipo visual para o pacote.');
  assertEmojis(options.emojis);
}

export function assertOfficialDuration(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds * 1000 > OFFICIAL.durationMs + 1e-6) {
    throw new Error('O perfil oficial exige cortes de até 10 s. Ajuste os cortes para exportar.');
  }
}

export function inspectOfficialWebp(webp: Uint8Array, animated: boolean) {
  const limit = animated ? OFFICIAL.animatedBytes : OFFICIAL.staticBytes;
  if (webp.length > limit) throw new Error(`WebP excede ${limit} bytes.`);
  let info;
  try { info = inspectSticker(webp, { staticImage: !animated, allowSimpleStatic: true }); }
  catch { throw new Error('WebP inválido para o tipo de pacote. Confira o canvas 512×512, a animação e os quadros de pelo menos 8 ms.'); }
  if (info.durationMs > OFFICIAL.durationMs) throw new Error('A animação excede 10 s.');
  return info;
}

export function inspectOfficialOpus(opus: Uint8Array) {
  if (opus.length > OFFICIAL.audioBytes) throw new Error('O áudio excede 256 KiB.');
  let info;
  try { info = inspectOpus(opus, OFFICIAL.durationMs / 1000); }
  catch { throw new Error('Áudio inválido. O perfil oficial usa Ogg/Opus mono a 48 kHz de até 10 s.'); }
  if (info.durationMs > OFFICIAL.durationMs) throw new Error('O áudio excede 10 s.');
  return info;
}

export function assertTray(png: Uint8Array) {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  if (png.length < 45 || png.length > OFFICIAL.trayBytes
      || view.getBigUint64(0) !== 0x89504e470d0a1a0an || view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452
      || view.getUint32(16) !== 96 || view.getUint32(20) !== 96 || view.getUint32(png.length - 8) !== 0x49454e44) {
    throw new Error('O ícone deve ser PNG 96×96 de até 51.200 bytes.');
  }
}

export async function makeOfficialPack(options: OfficialPackOptions, tray: Uint8Array, stickers: readonly Sticker[], draft = false) {
  assertOfficialOptions(options, stickers.length, draft);
  assertTray(tray);
  const trayName = 'tray.png';
  const entries = new Map([[trayName, tray]]);
  const metadata = stickers.map(({ webp, opus, emojis = options.emojis }, index) => {
    assertEmojis(emojis);
    inspectOfficialWebp(webp, options.animated);
    const image_file = `sticker-${index + 1}.webp`;
    entries.set(image_file, webp);
    if (!opus) return { image_file, emojis };
    inspectOfficialOpus(opus);
    const sound_file = `sticker-${index + 1}.opus`;
    entries.set(sound_file, opus);
    return { image_file, emojis, sound_file };
  });
  const hashes = await Promise.all(Array.from(entries, async ([name, data]) => [name, (await sha256(data)).hex]));
  const versionInput = encoder.encode(JSON.stringify([hashes, metadata, options.animated]));
  const manifest = {
    sticker_packs: [{
      identifier: options.identifier, name: options.name.trim(), publisher: options.publisher.trim(),
      animated_sticker_pack: options.animated, tray_image_file: trayName,
      image_data_version: (await sha256(versionInput)).hex, stickers: metadata,
    }],
  };
  const files = new Map([['contents.json', encoder.encode(JSON.stringify(manifest, null, 2) + '\n')]]);
  for (const [name, bytes] of entries) files.set(`${options.identifier}/${name}`, Uint8Array.from(bytes));
  const largeAudioCount = stickers.filter(({ opus }) => opus && opus.length > OFFICIAL.preferredAudioBytes).length;
  return { manifest, files, archive: writeStoredZip(files), largeAudioCount };
}
