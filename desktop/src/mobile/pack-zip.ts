import { inspectOfficialWebp, OFFICIAL } from '../../../src/media/official-whatsapp.ts';
import { MAX_CUSTOM_AUDIO_SECONDS, MAX_CUSTOM_WEBP_KB, MAX_DIRECT_AUDIO_BYTES } from '../../../src/media/direct-profile.ts';
import { inspectOpus, inspectSticker } from '../../../web-companion/media.mjs';
import { readStoredZip } from '../../../web-companion/zip.mjs';
import { readOfficialZip, MAX_OFFICIAL_ZIP_BYTES } from './official-zip.ts';

export const MAX_LOCAL_IMAGE = MAX_CUSTOM_WEBP_KB * 1000;
const manifestLimit = 32 * 1024;
const imagePattern = /^corte-(?:0[1-9]|[12][0-9]|30)\.webp$/;
const soundPattern = /^corte-(?:0[1-9]|[12][0-9]|30)\.(?:ogg|opus)$/;
const officialPattern = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,127}\/(?:tray\.png|sticker-(?:[1-9]|[12][0-9]|30)\.(?:webp|opus))$/;
const profiles = { universal: 'Universal', extended: 'Estendido', experimental: 'Experimental' } as const;

export type ImportSticker = { image: Uint8Array; sound?: Uint8Array; emojis: string[]; issues?: string[]; name?: string };
export type ImportPack = {
  name: string; publisher: string; animated: boolean; tray?: Uint8Array; media: ImportSticker[];
  profile: 'official' | keyof typeof profiles;
};

function object(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Registro inválido no manifesto do pacote.');
  return input as Record<string, unknown>;
}

function entryLimit(name: string) {
  if (name === 'manifest.json' || name === 'contents.json') return manifestLimit;
  if (imagePattern.test(name)) return MAX_LOCAL_IMAGE;
  if (soundPattern.test(name)) return MAX_DIRECT_AUDIO_BYTES;
  if (!name.includes('..') && officialPattern.test(name)) {
    if (name.endsWith('.png')) return OFFICIAL.trayBytes;
    return name.endsWith('.opus') ? OFFICIAL.audioBytes : OFFICIAL.animatedBytes;
  }
  return 0;
}

export function readPackZip(bytes: Uint8Array): ImportPack {
  const files = readStoredZip(bytes, {
    maxBytes: MAX_OFFICIAL_ZIP_BYTES, minEntries: 2, maxEntries: 62, maxName: 145, entryLimit,
  });
  if (files.has('contents.json')) {
    return { ...readOfficialZip(bytes, true, files), profile: 'official' };
  }
  const manifest = files.get('manifest.json');
  if (!manifest) throw new Error('Inclua contents.json ou manifest.json em um ZIP exportado pelo ZapSticker Studio.');
  files.delete('manifest.json');
  let json: unknown;
  try { json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifest)); }
  catch { throw new Error('manifest.json ilegível. Exporte o pacote novamente no ZapSticker Studio.'); }
  const { schemaVersion, profile, cuts } = object(json);
  if (schemaVersion !== 1 || typeof profile !== 'string' || !Object.hasOwn(profiles, profile)
    || !Array.isArray(cuts) || !cuts.length || cuts.length > OFFICIAL.maxStickers) {
    throw new Error('Use um manifesto v1 Universal, Estendido ou Experimental com 1 a 30 figurinhas.');
  }
  const take = (name: string) => {
    const data = files.get(name);
    if (!data) throw new Error('Mídia ausente ou referenciada mais de uma vez: ' + name + '.');
    files.delete(name);
    return data;
  };
  let packAnimated: boolean | undefined;
  const media = cuts.map((value, index): ImportSticker => {
    const { webp, ogg, name, start, end } = object(value);
    const position = 'Figurinha ' + (index + 1);
    if (typeof webp !== 'string' || typeof ogg !== 'string' || !imagePattern.test(webp) || !soundPattern.test(ogg)
      || webp.slice(0, -5) !== ogg.slice(0, ogg.lastIndexOf('.'))
      || typeof name !== 'string' || !name.trim() || name.length > 128 || /\p{Cc}/u.test(name)
      || typeof start !== 'number' || typeof end !== 'number' || !Number.isFinite(start) || !Number.isFinite(end)
      || start < 0 || end <= start) {
      throw new Error(position + ': referências ou metadados inválidos no manifesto.');
    }
    const image = take(webp);
    const sound = take(ogg);
    // Read the VP8X animation bit only to choose a parser mode. The parser validates the complete container.
    const animated = image[12] === 86 && image[13] === 80 && image[14] === 56 && image[15] === 88 && !!(image[20]! & 2);
    if (packAnimated !== undefined && packAnimated !== animated) {
      throw new Error('Separe figurinhas estáticas e animadas em ZIPs diferentes.');
    }
    packAnimated = animated;
    const issues: string[] = [];
    try {
      const visual = inspectSticker(image, { staticImage: !animated, allowSimpleStatic: true });
      if (visual.durationMs > OFFICIAL.durationMs && image.length > OFFICIAL.animatedBytes) {
        // The official validator reports the size first when both limits are exceeded.
        issues.push('A animação excede 10 s.');
      }
      const audio = inspectOpus(sound, MAX_CUSTOM_AUDIO_SECONDS);
      if (audio.durationMs > OFFICIAL.durationMs) issues.push('O áudio excede 10 s.');
      if (sound.length > OFFICIAL.audioBytes) issues.push('O áudio excede 256 KiB.');
    } catch (error) {
      throw new Error(position + ': ' + (error instanceof Error ? error.message : 'mídia inválida.'));
    }
    try { inspectOfficialWebp(image, animated); }
    catch (error) { if (error instanceof Error) issues.push(error.message); }
    return { image, sound, emojis: ['🎵'], issues, name };
  });
  if (files.size) throw new Error('O ZIP contém arquivos fora do manifesto.');
  const type = profile as keyof typeof profiles;
  return { name: 'Pacote ' + profiles[type], publisher: 'ZapSticker Studio', animated: !!packAnimated, media, profile: type };
}

export function destinationFits(pack: ImportPack, target: { animated_sticker_pack: boolean; stickers: readonly unknown[]; officialReady?: boolean }) {
  return target.animated_sticker_pack === pack.animated && target.stickers.length + pack.media.length <= OFFICIAL.maxStickers
    && (!target.officialReady || !pack.media.some(({ issues }) => issues?.length));
}

