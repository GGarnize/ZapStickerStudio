import { spawn } from 'node:child_process';

export type ProcessProgress = (line: string) => void;

export function runProcessAsync(command: string, args: string[], options: { signal?: AbortSignal; onStderrLine?: ProcessProgress; maxBytes?: number; input?: Buffer } = {}): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    options.signal?.throwIfAborted();
    const child = spawn(command, args, { windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stdin?.on('error', () => {});
    child.stdin?.end(options.input);
    const maxBytes = options.maxBytes ?? 128 * 1024 * 1024;
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let pendingLine = '';
    let settled = false;
    const fail = (error: Error) => { if (!settled) { settled = true; reject(error); } };
    const abort = () => {
      const killChild = () => {
        child.kill();
        child.stdout.destroy();
        child.stderr.destroy();
      };
      if (process.platform === 'win32' && child.pid && child.exitCode === null) {
        // Shims such as Chocolatey's can leave FFmpeg itself running with inherited pipes.
        const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        killer.once('error', killChild);
        killer.once('exit', (code) => { if (code !== 0) killChild(); });
      } else {
        killChild();
      }
    };
    options.signal?.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > maxBytes) { child.kill(); fail(new Error(`${command} excedeu o limite de saída.`)); return; }
      stdout.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderrBytes += chunk.length;
      if (stderrBytes > maxBytes) { child.kill(); fail(new Error(`${command} excedeu o limite de diagnóstico.`)); return; }
      stderr.push(chunk);
      if (options.onStderrLine) {
        pendingLine += chunk.toString('utf8');
        const lines = pendingLine.split(/\r?\n/);
        pendingLine = lines.pop() ?? '';
        for (const line of lines) options.onStderrLine(line);
      }
    });
    child.on('error', fail);
    child.on('close', (code) => {
      options.signal?.removeEventListener('abort', abort);
      if (settled) return;
      settled = true;
      if (options.signal?.aborted) { reject(options.signal.reason); return; }
      const out = Buffer.concat(stdout).toString('utf8');
      const err = Buffer.concat(stderr).toString('utf8');
      if (code !== 0) reject(new Error(`${command} falhou: ${err.trim() || `código ${code}`}`));
      else resolve({ stdout: out, stderr: err });
    });
  });
}

export function runBinaryProcessAsync(command: string, args: string[], signal?: AbortSignal, maxBytes = 64 * 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    const errors: Buffer[] = [];
    let size = 0;
    let settled = false;
    const fail = (error: Error) => { if (!settled) { settled = true; reject(error); } };
    const abort = () => { child.kill(); fail(new DOMException('Operação cancelada.', 'AbortError')); };
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', (chunk: Buffer) => { size += chunk.length; if (size > maxBytes) { child.kill(); fail(new Error(`${command} excedeu o limite binário.`)); } else chunks.push(chunk); });
    child.stderr.on('data', (chunk: Buffer) => errors.push(chunk));
    child.on('error', fail);
    child.on('close', (code) => {
      signal?.removeEventListener('abort', abort);
      if (settled) return;
      settled = true;
      if (code !== 0) reject(new Error(`${command} falhou: ${Buffer.concat(errors).toString('utf8').trim()}`));
      else resolve(Buffer.concat(chunks));
    });
  });
}
