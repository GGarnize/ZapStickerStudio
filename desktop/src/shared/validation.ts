import type { Cut, ExportRequest, ProjectDocument } from './contracts.ts';
import { assertExportDuration, assertPortableOptions, validInterval } from '../../../src/media/export-policy.ts';
import { assertOfficialDuration, assertOfficialOptions } from '../../../src/media/official-whatsapp.ts';

const idPattern = /^[0-9a-f-]{36}$/i;
export function assertId(value: unknown, label = 'identificador'): asserts value is string { if (typeof value !== 'string' || !idPattern.test(value)) throw new Error(`${label} inválido.`); }
export function assertCut(value: unknown): asserts value is Cut {
  const cut = value as Cut;
  assertId(cut?.id, 'Corte');
  if (typeof cut.name !== 'string' || !cut.name.trim() || cut.name.length > 100) throw new Error('Nome de corte inválido.');
  if (!validInterval(cut.start, cut.end)) throw new Error('Intervalo de corte inválido.');
  if (!['fit', 'fill'].includes(cut.framing?.mode) || !Number.isFinite(cut.framing?.cropX) || !Number.isFinite(cut.framing?.cropY) || cut.framing.cropX < 0 || cut.framing.cropX > 1 || cut.framing.cropY < 0 || cut.framing.cropY > 1) throw new Error('Enquadramento inválido.');
}
export function assertProject(value: unknown): asserts value is ProjectDocument {
  const project = value as ProjectDocument;
  if (project?.schemaVersion !== 1 || typeof project.sourcePath !== 'string' || !Array.isArray(project.cuts) || project.cuts.length > 1000) throw new Error('Projeto incompatível ou inválido.');
  project.cuts.forEach(assertCut);
  const p = project.preferences;
  if (!p || !Number.isFinite(p.volume) || p.volume < 0 || p.volume > 1 || ![0.5, 1, 1.5, 2].includes(p.rate) || typeof p.loop !== 'boolean' || typeof p.muted !== 'boolean' || !Number.isFinite(p.zoom) || p.zoom < 1 || p.zoom > 50) throw new Error('Preferências inválidas.');
}
export function assertExportRequest(value: unknown, limit?: number): asserts value is ExportRequest {
  const request = value as ExportRequest; assertId(request?.sourceId, 'Origem'); assertId(request?.outputId, 'Saída');
  if (!Array.isArray(request.cuts) || request.cuts.length < 1 || request.cuts.length > 1000) throw new Error('Lista de cortes inválida.');
  request.cuts.forEach(assertCut);
  const profile = request.profile === undefined ? 'package' : request.profile;
  if (profile === 'official') {
    assertOfficialOptions(request.official, request.cuts.length);
    for (const cut of request.cuts) assertOfficialDuration(cut.end - cut.start);
    return;
  }
  if (profile === 'zss') assertPortableOptions(request.portable);
  for (const cut of request.cuts) assertExportDuration(cut.end - cut.start, profile, limit);
}
