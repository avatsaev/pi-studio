/**
 * Shake presets: fixed constants, not settings (swe/features/context-shake.md D6, D9).
 *
 * Ported from oh-my-pi `packages/agent/src/compaction/shake.ts` (MIT License,
 * © Mario Zechner, Can Bölük, Stencil Labs), https://github.com/can1357/oh-my-pi:
 * `AGGRESSIVE_SHAKE_CONFIG` and `DEFAULT_SHAKE_CONFIG` (omp's rescue preset is out of scope).
 * The protected-tool lists live in regions.ts (omp's artifact-recovery exemption does not apply here).
 */

import { DEFAULT_TOOL_CALL_ARG_MIN_TOKENS, type RegionConfig } from "./regions.js";

export interface ShakePreset extends RegionConfig {
  /** Plans that would free fewer tokens than this are dropped. */
  minSavings: number;
}

/** Manual shake (omp's aggressive preset): small recent tail, no minimum saving. */
export const MANUAL_PRESET: ShakePreset = {
  protectTokens: 4_000,
  minSavings: 0,
  fenceMinTokens: 400,
  toolCallArgMinTokens: DEFAULT_TOOL_CALL_ARG_MIN_TOKENS,
};

/** Automatic shake (omp's default preset): protects the live tail, conservative thresholds. */
export const AUTO_PRESET: ShakePreset = {
  protectTokens: 16_000,
  minSavings: 4_000,
  fenceMinTokens: 400,
  toolCallArgMinTokens: DEFAULT_TOOL_CALL_ARG_MIN_TOKENS,
};
