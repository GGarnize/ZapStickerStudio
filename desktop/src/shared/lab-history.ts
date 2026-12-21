import type { SendStage, SendStatus } from '../../../src/wa/contracts.ts';
import { directProfile, assertDirectProfileId, type DirectProfileId } from '../../../src/media/direct-profile.ts';
import { LAB_PRESETS, LAB_VARIANTS, LAB_VERSION, labFields, type LabOptions, type LabSummary } from '../../../src/wa/lab-contracts.ts';

export const LAB_STORAGE_KEY = 'zapsticker-lab-v453';
export const devices = ['Android', 'Web', 'iPhone'] as const;
export const deliveries = ['pendente', 'observada', 'não observada', 'não testado'] as const;
export const playbacks = ['pendente', 'com som', 'sem som', 'botão inativo', 'erro', 'não testado'] as const;
type Observation = { delivery: typeof deliveries[number]; playback: typeof playbacks[number] };
const stageNames: Record<SendStage, string> = {
  preparing: 'Preparando', validating: 'Validando', ready: 'Validação local concluída', uploading: 'Upload em andamento',
  relay: 'Relay iniciado', relayed: 'Aguardando ACK do relay', accepted: 'Relay aceito', rejected: 'Relay rejeitado',
  failed: 'Falha local ou no upload', uncertain: 'Resultado incerto', cancelled: 'Cancelado',
};
export const stageLabel = (stage: SendStage) => stageNames[stage];

export type LabAttempt = {
  id: string; date: string; options: LabOptions; stage: SendStage; versions: string;
  devices: Record<typeof devices[number], Observation>;
  profile?: DirectProfileId;
  media?: LabSummary;
  measured?: { webpBytes: number; oggBytes: number; animationSeconds: number; audioSeconds: number; avDeltaSeconds: number };
};
const pending = (): Observation => ({ delivery: 'pendente', playback: 'pendente' });

export function recordLabAttempt(records: LabAttempt[], status: SendStatus): boolean {
  const options = status.labOptions;
  if (!options) return false;
  const previous = records.find((item) => item.id === status.operationId);
  if (previous?.stage === status.stage) return false;
  const entry = previous ?? { id: status.operationId, date: new Date().toISOString(), options, stage: status.stage,
    versions: '', devices: { Android: pending(), Web: pending(), iPhone: pending() } };
  entry.stage = status.stage;
  const summary = status.summary;
  if (summary?.lab) {
    Object.assign(entry, { profile: summary.profileId, media: summary.lab, measured: {
      webpBytes: summary.webpBytes, oggBytes: summary.audioBytes, animationSeconds: summary.animationDuration,
      audioSeconds: summary.audioDuration, avDeltaSeconds: summary.avDelta,
    } });
  }
  if (!previous) records.unshift(entry);
  records.splice(50);
  return true;
}

export function cleanVersions(value: unknown): string {
  if (typeof value !== 'string') return '';
  const version = '\\d{1,3}(?:\\.\\d{1,4}){1,4}';
  return new RegExp(`^(?:${version})(?: ?/ ?(?:${version}))?$`).test(value) ? value : '';
}

function publicAttempt(entry: LabAttempt): LabAttempt | undefined {
  const { options } = entry;
  if (!options || !['A', 'B', 'local', 'cut'].includes(options.origin) || !Object.hasOwn(LAB_PRESETS, options.preset) ||
      !LAB_VARIANTS.includes(options.variant) || !Object.hasOwn(stageNames, entry.stage) ||
      typeof entry.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(entry.id) ||
      typeof entry.date !== 'string' || !Number.isFinite(Date.parse(entry.date))) return;
  const publicOptions = { origin: options.origin, preset: options.preset, variant: options.variant,
    ...(options.origin === 'cut' && (options.audioProfile === 'original' || options.audioProfile === 'compatibility') &&
      { audioProfile: options.audioProfile }) };
  const result: LabAttempt = {
    id: entry.id, date: new Date(entry.date).toISOString(), options: publicOptions, stage: entry.stage, versions: cleanVersions(entry.versions),
    devices: { Android: pending(), Web: pending(), iPhone: pending() },
  };
  for (const device of devices) {
    const values = entry.devices?.[device];
    if (values && deliveries.includes(values.delivery)) result.devices[device].delivery = values.delivery;
    if (values && playbacks.includes(values.playback)) result.devices[device].playback = values.playback;
  }
  const m = entry.media;
  const measured = entry.measured;
  if (!m?.input || !m.output || !m.dimensions || !measured ||
      !['absent', 'without-hash', 'matched', 'removed'].includes(m.exif) ||
      ![m.input.webp, m.output.webp, m.input.ogg, m.output.ogg].every((value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value))) return result;
  const { width, height, frames } = m.dimensions;
  const { webpBytes, oggBytes, animationSeconds, audioSeconds, avDeltaSeconds } = measured;
  const wireSeconds = Number.isInteger(m.wireSeconds) && m.wireSeconds > 0 && m.wireSeconds <= 21
    ? m.wireSeconds : Math.max(1, Math.ceil(audioSeconds));
  if (![width, height, frames, m.webpFlags, webpBytes, oggBytes, animationSeconds, audioSeconds, avDeltaSeconds]
    .every((value) => Number.isFinite(value) && value >= 0)) return result;
  try { assertDirectProfileId(entry.profile); } catch { return result; }
  result.profile = entry.profile;
  result.measured = { webpBytes, oggBytes, animationSeconds, audioSeconds, avDeltaSeconds };
  result.media = { ...publicOptions, version: m.version === '4.5.3' ? '4.5.3' : LAB_VERSION, baseline: 'T0',
    input: { webp: m.input.webp, ogg: m.input.ogg }, output: { webp: m.output.webp, ogg: m.output.ogg },
    unchanged: { webp: m.input.webp === m.output.webp, ogg: m.input.ogg === m.output.ogg },
    dimensions: { width, height, frames }, webpFlags: m.webpFlags, exif: m.exif, wireSeconds,
    fields: labFields(publicOptions, width, height, oggBytes, wireSeconds),
  };
  return result;
}

function publicHistory(data: LabAttempt[]): LabAttempt[] {
  return data.slice(0, 50).flatMap((entry) => {
    const safe = entry && publicAttempt(entry);
    return safe ? [safe] : [];
  });
}

export function readLabHistory(): LabAttempt[] {
  try {
    const data = JSON.parse(localStorage.getItem(LAB_STORAGE_KEY) ?? '[]');
    const interrupted: SendStage[] = ['uploading', 'relay', 'relayed'];
    return Array.isArray(data) ? publicHistory(data).map((entry) => ({
      ...entry, stage: interrupted.includes(entry.stage) ? 'uncertain' :
        ['preparing', 'validating', 'ready'].includes(entry.stage) ? 'cancelled' : entry.stage,
    })) : [];
  } catch { return []; }
}

export function compareLabFields(media: LabSummary, baseline?: LabSummary) {
  return media.fields.map((field) => {
    const reference = baseline?.fields.find((item) => item.path === field.path);
    return { ...field, changed: field.changed || Boolean(reference && (field.wire !== reference.wire || field.value !== reference.value)) };
  });
}

export function labReport(records: LabAttempt[], format: 'Markdown' | 'JSON'): string {
  const safe = publicHistory(records);
  const baseline = safe.find((item) => item.options.preset === 'T0' && item.media)?.media;
  for (const entry of safe) {
    if (entry.media && entry.options.preset !== 'T0') entry.media.fields = compareLabFields(entry.media, baseline);
  }
  if (format === 'JSON') return JSON.stringify({ version: LAB_VERSION, baseline: 'T0', attempts: safe }, null, 2);
  const lines = [`# ZapSticker Studio ${LAB_VERSION} — Laboratório`, '', 'Controle de referência T0. ACK indica aceitação do relay. Entrega e reprodução são observações manuais.'];
  for (const entry of safe) {
    const m = entry.media;
    const v = entry.measured;
    lines.push('', `## ${entry.options.preset} · ${entry.options.origin} · ${entry.options.variant}`, '',
      `- Tentativa ${entry.id} · ${entry.date} · ${stageLabel(entry.stage)}`);
    if (entry.versions) lines.push(`- Versões do WhatsApp / iOS · ${entry.versions}`);
    for (const device of devices) lines.push(`- ${device} · entrega ${entry.devices[device].delivery} · reprodução ${entry.devices[device].playback}`);
    if (m && v && entry.profile) {
      lines.push(`- ${directProfile(entry.profile).name} · VP8X ${m.webpFlags} · ${m.dimensions.width}×${m.dimensions.height} · ${m.dimensions.frames} quadros · EXIF ${m.exif}`,
        `- WebP ${v.webpBytes} bytes / ${v.animationSeconds.toFixed(3)} s · Ogg ${v.oggBytes} bytes / ${v.audioSeconds.toFixed(3)} s · diferença A/V ${v.avDeltaSeconds.toFixed(3)} s`,
        `- SHA-256 WebP de origem \`${m.input.webp}\``, `- SHA-256 WebP preparado \`${m.output.webp}\``,
        `- SHA-256 Ogg de origem e preparado \`${m.output.ogg}\``, '',
        '| Campo esperado | Wire type presente | Valor | Frente ao T0 |', '|---|---|---|---|');
      for (const field of m.fields) lines.push(`| ${field.path} | ${field.value === 'ausente' ? '—' : field.wire} | ${field.value} | ${field.changed ? 'Alterado' : 'Igual'} |`);
    }
  }
  return lines.join('\n');
}
