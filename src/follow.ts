import { alignAlternatives } from './align.ts';

export type ResultChunk = {
  final: boolean;
  transcripts: string[];
};

export type FollowState = {
  /** Exclusive index committed from final results only. */
  committed: number;
  /** How many leading results in this recognition session are already final. */
  seen: number;
  /**
   * Stable place recognition has accepted. The on-screen marker walks
   * toward this one word at a time instead of copying it directly.
   */
  active: number;
  /** End index of the previous interim guess, or null when there isn't one. */
  lastInterim: number | null;
};

/** Delay between on-screen marker steps while catching up to recognition. */
export const MARKER_STEP_MS = 80;

/** How many upcoming words are marked as the phrase you are about to say. */
export const PHRASE_LOOKAHEAD = 5;

export type WordPhase = 'read' | 'now' | 'next' | 'ahead';

export function wordPhase(index: number, active: number, total: number): WordPhase {
  if (total <= 0 || active >= total) return 'read';
  if (index < active) return 'read';
  if (index === active) return 'now';
  if (index <= active + PHRASE_LOOKAHEAD) return 'next';
  return 'ahead';
}

export function initialFollow(): FollowState {
  return { committed: 0, seen: 0, active: 0, lastInterim: null };
}

export function placeFollow(index: number, total: number): FollowState {
  const committed = clamp(index, total);
  return { committed, seen: 0, active: committed, lastInterim: null };
}

/** Move the on-screen marker a single word toward the stable target. */
export function nextMarker(shown: number, target: number): number {
  if (shown === target) return shown;
  return shown < target ? shown + 1 : shown - 1;
}

/**
 * Fold one SpeechRecognition result list into the follow cursor.
 * Final results set the stable target. A partial result advances that
 * target by at most one word, and only when the same guess is still
 * holding from the previous partial.
 */
export function applyRecognitionResults(
  state: FollowState,
  results: ResultChunk[],
  norms: string[],
): FollowState {
  const total = norms.length;
  let cursor = clamp(state.committed, total);
  let seen = state.seen > results.length ? 0 : state.seen;
  let target = clamp(state.active, total);
  let lastInterim = state.lastInterim;
  const committedBefore = cursor;

  for (let i = seen; i < results.length; i++) {
    if (!results[i].final) break;
    const hit = alignAlternatives(results[i].transcripts, norms, cursor);
    if (hit) cursor = hit.end;
    seen = i + 1;
    lastInterim = null;
  }

  if (cursor !== committedBefore) target = cursor;

  const last = results[results.length - 1];
  if (last && !last.final) {
    const hit = alignAlternatives(last.transcripts, norms, cursor);
    const proposed = hit && hit.end > target ? hit.end : null;
    if (proposed !== null && lastInterim !== null && lastInterim > target && proposed - lastInterim <= 1) {
      target = Math.min(proposed, target + 1);
    }
    lastInterim = proposed;
  }

  return {
    committed: cursor,
    seen,
    active: clamp(target, total),
    lastInterim,
  };
}

function clamp(index: number, total: number): number {
  if (Number.isNaN(index) || index < 0) return 0;
  if (index > total) return total;
  return index;
}
