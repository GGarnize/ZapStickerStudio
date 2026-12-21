export function parseTime(value: string): number {
  if (!/^(?:\d+:){0,2}\d+(?:\.\d+)?$/.test(value)) throw new Error(`Tempo inválido: ${value}`);
  const parts = value.split(':');
  if (parts.length > 1 && parts.slice(1).some((part) => Number(part) >= 60)) throw new Error(`Tempo inválido: ${value}`);
  const seconds = parts.reduce((total, part) => total * 60 + Number(part), 0);
  if (!Number.isFinite(seconds) || seconds < 0) throw new Error(`Tempo inválido: ${value}`);
  return seconds;
}

export function formatTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const milliseconds = Math.round(safe * 1000);
  const hours = Math.floor(milliseconds / 3_600_000);
  const minutes = Math.floor((milliseconds % 3_600_000) / 60_000);
  const secs = Math.floor((milliseconds % 60_000) / 1000);
  const millis = milliseconds % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}
