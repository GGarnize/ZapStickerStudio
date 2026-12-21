import { runProcessAsync } from '../process-async.ts';

type Stream = { codec_type?: string; codec_name?: string; width?: number; height?: number; channels?: number; duration?: string; start_time?: string };
type Frame = { best_effort_timestamp_time?: string; pts_time?: string; pkt_duration_time?: string; duration_time?: string };
type Probe = { streams?: Stream[]; frames?: Frame[]; format?: { duration?: string; start_time?: string; format_name?: string } };

export type SourceAnalysis = {
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
  videoCodec: string;
  audioCodec?: string;
  container: string;
  frameTimes: number[];
  frameDurations: number[];
  isVariableFrameRate: boolean;
  chromiumCompatible: boolean;
};

export type FrameTimeline = Pick<SourceAnalysis, 'frameTimes' | 'frameDurations' | 'isVariableFrameRate'>;

function finite(value: unknown): number | undefined {
  const result = Number(value);
  return Number.isFinite(result) ? result : undefined;
}

function variableRate(frameTimes: number[]): boolean {
  let minDelta = Number.POSITIVE_INFINITY;
  let maxDelta = 0;
  let count = 0;
  for (let index = 1; index < frameTimes.length; index += 1) {
    const previous = frameTimes[index - 1];
    const current = frameTimes[index];
    if (previous === undefined || current === undefined) continue;
    const delta = current - previous;
    if (delta <= 0) continue;
    minDelta = Math.min(minDelta, delta);
    maxDelta = Math.max(maxDelta, delta);
    count += 1;
  }
  return count > 2 && maxDelta - minDelta > Math.max(0.001, minDelta * 0.05);
}

export async function analyzeSourceBasic(path: string, signal?: AbortSignal): Promise<SourceAnalysis> {
  const { stdout } = await runProcessAsync('ffprobe', [
    '-v', 'error', '-show_streams', '-show_format',
    '-show_entries', 'stream=codec_type,codec_name,width,height,channels,duration,start_time:format=duration,start_time,format_name',
    '-of', 'json', path
  ], { signal });
  const probe = JSON.parse(stdout) as Probe;
  const video = probe.streams?.find((stream) => stream.codec_type === 'video');
  if (!video?.codec_name || !video.width || !video.height) throw new Error('O arquivo não contém vídeo analisável.');
  const audio = probe.streams?.find((stream) => stream.codec_type === 'audio');
  const duration = Math.max(0, finite(probe.format?.duration) ?? finite(video.duration) ?? 0);
  if (!duration) throw new Error('Não foi possível medir a duração do vídeo.');
  const container = probe.format?.format_name ?? '';
  const mp4Compatible = /(?:^|,)mov|mp4/.test(container) && video.codec_name === 'h264' && (!audio || ['aac', 'mp3'].includes(audio.codec_name ?? ''));
  const webmCompatible = container.includes('webm') && ['vp8', 'vp9', 'av1'].includes(video.codec_name) && (!audio || ['opus', 'vorbis'].includes(audio.codec_name ?? ''));
  return {
    duration,
    width: video.width,
    height: video.height,
    hasAudio: Boolean(audio),
    videoCodec: video.codec_name,
    audioCodec: audio?.codec_name,
    container,
    frameTimes: [],
    frameDurations: [],
    isVariableFrameRate: false,
    chromiumCompatible: mp4Compatible || webmCompatible
  };
}

export async function analyzeFrameTimeline(path: string, signal?: AbortSignal): Promise<FrameTimeline> {
  const { stdout } = await runProcessAsync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-show_frames',
    '-show_entries', 'frame=best_effort_timestamp_time,pts_time,pkt_duration_time,duration_time:format=start_time',
    '-of', 'json', path
  ], { signal, maxBytes: 256 * 1024 * 1024 });
  const probe = JSON.parse(stdout) as Probe;
  const frames = probe.frames ?? [];
  const firstTimestamp = frames
    .map((frame) => finite(frame.best_effort_timestamp_time ?? frame.pts_time))
    .find((value): value is number => value !== undefined) ?? finite(probe.format?.start_time) ?? 0;
  const frameTimes: number[] = [];
  const frameDurations: number[] = [];
  for (const frame of frames) {
    const timestamp = finite(frame.best_effort_timestamp_time ?? frame.pts_time);
    if (timestamp === undefined) continue;
    const normalized = Math.max(0, timestamp - firstTimestamp);
    const previous = frameTimes.at(-1);
    if (previous === undefined || normalized > previous + 0.000001) {
      frameTimes.push(normalized);
      frameDurations.push(Math.max(0, finite(frame.duration_time ?? frame.pkt_duration_time) ?? 0));
    }
  }
  if (!frameTimes.length) throw new Error('Não foi possível obter os timestamps dos quadros.');
  return { frameTimes, frameDurations, isVariableFrameRate: variableRate(frameTimes) };
}

export async function analyzeSource(path: string, signal?: AbortSignal): Promise<SourceAnalysis> {
  const [basic, timeline] = await Promise.all([analyzeSourceBasic(path, signal), analyzeFrameTimeline(path, signal)]);
  return { ...basic, ...timeline };
}

export function nearestFrame(frameTimes: number[], current: number, direction: -1 | 1): number {
  if (!frameTimes.length) return Math.max(0, current);
  if (direction > 0) return frameTimes.find((time) => time > current + 0.0005) ?? frameTimes.at(-1) ?? current;
  for (let index = frameTimes.length - 1; index >= 0; index -= 1) {
    const time = frameTimes[index];
    if (time !== undefined && time < current - 0.0005) return time;
  }
  return frameTimes[0] ?? 0;
}
