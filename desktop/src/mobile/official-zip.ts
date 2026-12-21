import { assertEmojis, assertOfficialOptions, assertTray, inspectOfficialOpus, inspectOfficialWebp, OFFICIAL } from '../../../src/media/official-whatsapp.ts';
import { readStoredZip } from '../../../web-companion/zip.mjs';

export const MAX_OFFICIAL_ZIP_BYTES = 24 * 1024 ** 2;
const idPattern = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,127}$/;
const filePattern = /^(?:contents\.json|[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,127}\/(?:tray\.png|sticker-(?:[1-9]|[12][0-9]|30)\.(?:webp|opus)))$/;

type ImportedSticker = { image: Uint8Array; sound?: Uint8Array; emojis: string[] };

function object(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  throw new Error('Manifesto oficial inválido.');
}

function exactFields(value: Record<string, unknown>, required: string[], optional: string[] = []) {
  if (!required.every((key) => Object.hasOwn(value, key))
    || Object.keys(value).some((key) => !required.includes(key) && !optional.includes(key))) {
    throw new Error('Campos inesperados ou ausentes no manifesto oficial.');
  }
}

export function readOfficialZip(bytes: Uint8Array, draft = false, entries?: Map<string, Uint8Array>) {
  const files = entries ?? readStoredZip(bytes, {
    maxBytes: MAX_OFFICIAL_ZIP_BYTES, minEntries: draft ? 3 : 5, maxEntries: 62, maxName: 145,
    entryLimit(name) {
      if (!filePattern.test(name) || name.includes('..')) return 0;
      if (name === 'contents.json') return 32 * 1024;
      if (name.endsWith('.png')) return OFFICIAL.trayBytes;
      return name.endsWith('.opus') ? OFFICIAL.audioBytes : OFFICIAL.animatedBytes;
    },
  });

  const take = (path: string) => {
    const data = files.get(path);
    if (!data) throw new Error('Arquivo ausente ou duplicado no manifesto oficial.');
    files.delete(path);
    return data;
  };

  const manifest = take('contents.json');
  let json: unknown;
  try { json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifest)); }
  catch { throw new Error('contents.json ilegível. Exporte o pacote oficial novamente.'); }
  const contents = object(json);
  exactFields(contents, ['sticker_packs']);
  if (!Array.isArray(contents.sticker_packs) || contents.sticker_packs.length !== 1) throw new Error('O ZIP deve conter um pacote oficial.');
  const pack = object(contents.sticker_packs[0]);
  exactFields(pack, ['identifier', 'name', 'publisher', 'animated_sticker_pack', 'tray_image_file', 'image_data_version', 'stickers']);

  const { identifier, name, publisher, animated_sticker_pack: animated, stickers } = pack;
  if (typeof identifier !== 'string' || !idPattern.test(identifier) || typeof name !== 'string' || typeof publisher !== 'string'
    || /\p{Cc}/u.test(name) || /\p{Cc}/u.test(publisher)
    || typeof animated !== 'boolean' || !Array.isArray(stickers) || pack.tray_image_file !== 'tray.png'
    || typeof pack.image_data_version !== 'string' || !/^[0-9a-f]{64}$/.test(pack.image_data_version)) {
    throw new Error('Metadados do pacote oficial inválidos.');
  }
  const first = object(stickers[0]);
  assertEmojis(first.emojis as string[]);
  assertOfficialOptions({ identifier, name, publisher, animated, emojis: first.emojis as string[] }, stickers.length, draft);
  const tray = take(`${identifier}/tray.png`);
  assertTray(tray);

  const media: ImportedSticker[] = stickers.map((value, index) => {
    const sticker = object(value);
    exactFields(sticker, ['image_file', 'emojis'], ['sound_file']);
    const emojis = sticker.emojis as string[];
    assertEmojis(emojis);
    const imageName = `sticker-${index + 1}.webp`;
    const soundName = `sticker-${index + 1}.opus`;
    if (sticker.image_file !== imageName || (Object.hasOwn(sticker, 'sound_file') && sticker.sound_file !== soundName)) {
      throw new Error('Nome de mídia inválido no manifesto oficial.');
    }
    const image = take(`${identifier}/${imageName}`);
    inspectOfficialWebp(image, animated);
    const sound = sticker.sound_file ? take(`${identifier}/${soundName}`) : undefined;
    if (sound) inspectOfficialOpus(sound);
    return { image, sound, emojis };
  });
  if (files.size) throw new Error('O ZIP contém arquivos fora do manifesto.');
  return { name, publisher, animated, tray, media };
}

