import type { EncodingPlan } from '../shared/web-profiles.ts';

import type { ProcessingMode } from '../web/visual-budget.ts';

export type NativeMode = ProcessingMode;

export function nativeVisualPlan(plan: EncodingPlan, mode: NativeMode, experimental: boolean): EncodingPlan {
  if (!plan.animated || experimental || mode === 'balanced') return plan;
  return mode === 'fast' ? { ...plan, fps: 10, resolution: 256 } : { ...plan, fps: 20 };
}
