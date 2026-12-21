import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runProcess } from '../process.ts';
import { parseTime } from './time.ts';
import { CONSERVATIVE_DURATION, exceedsConservativeDuration, MAX_WEBP_BYTES } from './export-policy.ts';

export { parseTime } from './time.ts';

export const MAX_DURATION_SECONDS = CONSERVATIVE_DURATION;
export { MAX_WEBP_BYTES };
export const OUTPUT_NAMES = ['corte.mp4', 'figurinha.webp', 'audio.ogg', 'manifest.json'] as const;

function sha256(path: string): string { return createHash('sha256').update(readFileSync(path)).digest('hex'); }

type Probe = { streams?: Array<{ codec_type?: string }>; format?: { duration?: string } };

export function convertClip(input: string, start: string, end: string, destination = 'saida') {
  const from = parseTime(start);
  const to = parseTime(end);
  const duration = to - from;
  if (duration <= 0 || exceedsConservativeDuration(duration)) throw new Error('O corte deve ter entre 0 e 5 segundos.');
  const source = resolve(input);
  const output = resolve(destination);
  if (OUTPUT_NAMES.some((name) => existsSync(join(output, name)))) throw new Error('A pasta já contém arquivos de saída; escolha outra pasta.');
  const probe = JSON.parse(runProcess('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', source])) as Probe;
  if (!probe.streams?.some((stream) => stream.codec_type === 'video') || !probe.streams.some((stream) => stream.codec_type === 'audio')) throw new Error('O arquivo precisa conter vídeo e áudio.');
  const sourceDuration = Number(probe.format?.duration);
  if (!Number.isFinite(sourceDuration) || to > sourceDuration + 0.001) throw new Error('Fim fora da duração do vídeo.');

  const temp = join(dirname(output), `.zapsticker-tmp-${randomUUID()}`);
  mkdirSync(temp, { recursive: false });
  const mp4 = join(temp, 'corte.mp4');
  const webp = join(temp, 'figurinha.webp');
  const audio = join(temp, 'audio.ogg');
  const manifest = join(temp, 'manifest.json');
  try {
    const base = ['-hide_banner', '-loglevel', 'error', '-n'];
    runProcess('ffmpeg', [...base, '-ss', String(from), '-i', source, '-t', String(duration), '-map', '0:v:0', '-map', '0:a:0', '-vf', 'scale=512:512:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=512:512:(ow-iw)/2:(oh-ih)/2:black,setsar=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '19', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', mp4]);
    runProcess('ffmpeg', [...base, '-i', mp4, '-t', String(duration), '-vn', '-c:a', 'libopus', '-b:a', '48k', '-ac', '1', '-avoid_negative_ts', 'make_zero', audio]);
    let chosen: { fps: number; quality: number } | undefined;
    for (const fps of [15, 12, 10, 8, 6]) {
      for (const quality of [75, 55, 35, 20, 10]) {
        runProcess('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', mp4, '-an', '-vf', `fps=${fps}`, '-c:v', 'libwebp_anim', '-quality', String(quality), '-compression_level', '6', '-loop', '0', webp]);
        if (statSync(webp).size <= MAX_WEBP_BYTES) { chosen = { fps, quality }; break; }
      }
      if (chosen) break;
    }
    if (!chosen) throw new Error('Não foi possível atingir 500 KB. Reduza o trecho ou a complexidade visual.');
    const result = { schemaVersion: 2, source, startSeconds: from, endSeconds: to, durationRequested: duration, webpBytes: statSync(webp).size, audioBytes: statSync(audio).size, mp4Sha256: sha256(mp4), webpSha256: sha256(webp), audioSha256: sha256(audio), ...chosen, whatsappSend: false };
    writeFileSync(manifest, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
    mkdirSync(output, { recursive: true });
    for (const name of OUTPUT_NAMES) renameSync(join(temp, name), join(output, name));
    rmSync(temp, { recursive: true, force: true });
    return { result, output };
  } catch (error) {
    rmSync(temp, { recursive: true, force: true });
    throw error;
  }
}
