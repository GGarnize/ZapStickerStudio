import { spawnSync } from 'node:child_process';

export function runProcess(command: string, args: string[], input?: string): string {
  const result = spawnSync(command, args, { encoding: 'utf8', input, windowsHide: true, shell: false, maxBuffer: 16 * 1024 * 1024 });
  if (result.error || result.status !== 0) {
    const detail = (result.stderr || result.error?.message || 'falha desconhecida').trim();
    throw new Error(`${command} falhou: ${detail}`);
  }
  return result.stdout;
}
