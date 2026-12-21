export type NativeOperationMetrics = {
  operation: 'audio' | 'visual' | 'tray' | 'stageVisual';
  processMs: number;
  maxRssKiB?: number;
  inputOpenMs?: number;
  seekMs?: number;
  probeMs?: number;
  decodeWorkMs?: number;
  filterWorkMs?: number;
  encodeWorkMs?: number;
  processThreadsObserved?: number;
  source: 'original' | 'intermediate';
  bytes: number;
  resultTransferMs?: number;
  webpCompressionLevel?: number;
  cut?: number;
  attempt?: number;
};

export type WebPerformance = {
  schemaVersion?: number;
  nativeMode?: string;
  sourceTransport?: 'array-buffer' | 'base64';
  sourceWriteMs?: number;
  nativeProbeMs?: number;
  nativeCleanupMs?: number;
  nativeOperations?: NativeOperationMetrics[];
  nativeSource?: { duration?: number; videoCodec?: string; audioCodec?: string; width?: number; height?: number; fps?: string; pixelFormat?: string };
  source?: WebPerformance['nativeSource'];
  completedCuts?: number;
  officialIssues?: string[];
  nativeThreads?: { decoder: number; filters: number; totalProcessPeakObserved?: number };
  nativeIntermediateRejected?: number;
  profile: string;
  sourceBytes: number;
  engine?: 'native' | 'wasm';
  engineVersion?: string;
  fallbackReason?: string;
  reused?: number;
  nativePreparationMs?: number;
  nativePeakRssKiB?: number;
  engineMs?: number;
  sourceReadMs?: number;
  sourceTransferMs?: number;
  sourceMode?: 'mount' | 'copy' | 'private-file';
  zipMs?: number;
  resultMs?: number;
  totalMs?: number;
  heapJsBytes?: number;
  persistenceMs?: number;
  importValidationMs?: number;
  exportWriteMs?: number;
  cuts: {
    totalMs: number;
    reusedFrom?: number;
    requested?: { start: number; end: number; framing: import('../shared/contracts.ts').Framing; plan: import('../shared/web-profiles.ts').EncodingPlan };
    effective?: Omit<import('../shared/contracts.ts').WebPreviewMetrics, 'name'>;
    samples?: { start: number; duration: number; bytes: number; ms: number; frames?: number; startupBytes?: number }[];
    estimatedWebpBytes?: number;
    rawEstimatedWebpBytes?: number;
    visualSearch?: {
      mode: import('./visual-budget.ts').ProcessingMode;
      budgetMs: number;
      preparationMs: number;
      activity: number;
      elapsedMs: number;
      selectedAttempt?: number;
      stop: 'manual' | 'time' | 'attempts' | 'no-candidate' | 'refinement-failed';
    };
    audioEncodeMs?: number;
    audioReadMs?: number;
    audioValidationMs?: number;
    attempts: {
      fps: number;
      quality: number;
      compressionLevel?: number;
      resolution: number;
      bytes: number;
      seekDecodeEncodeMs: number;
      readMs: number;
      validationMs?: number;
      outcome: 'budget' | 'invalid' | 'ready' | 'error';
    }[];
  }[];
};

export function elapsedMs(start: number) { return Math.round(performance.now() - start); }

export function formatPerformance(metrics: WebPerformance) {
  const attempts = metrics.cuts.reduce((total, cut) => total + cut.attempts.length, 0);
  const reused = metrics.cuts.filter(({ reusedFrom }) => reusedFrom !== undefined).length;
  return JSON.stringify({
    ...metrics, attempts, reused,
    videoTiming: 'seekDecodeEncodeMs mede a tentativa inteira. Os tempos WorkMs são somas de chamadas nativas e podem sobrepor-se entre threads. Campos ausentes indicam medição indisponível.',
    memoryScope: 'Heap JS reportado pelo Chromium. O heap WASM fica fora dessa métrica. Quando disponível, nativePeakRssKiB mede o maior RSS de um subprocesso FFmpeg.',
  }, null, 2);
}
