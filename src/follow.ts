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
  /** Exclusive index shown on screen, including the latest interim guess. */
  active: number;
};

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
  return { committed: 0, seen: 0, active: 0 };
}

export function placeFollow(index: number, total: number): FollowState {
  const committed = clamp(index, total);
  return { committed, seen: 0, active: committed };
}

/**
 * Fold one SpeechRecognition result list into the follow cursor.
 * Final chunks advance the committed cursor once. Interim chunks are
 * re-aligned from that cursor every time, and only move the highlight forward.
 */
export function applyRecognitionResults(
  state: FollowState,
  results: ResultChunk[],
  norms: string[],
): FollowState {
  const total = norms.length;
  let cursor = clamp(state.committed, total);
  let seen = state.seen > results.length ? 0 : state.seen;

  for (let i = seen; i < results.length; i++) {
    if (!results[i].final) break;
    const hit = alignAlternatives(results[i].transcripts, norms, cursor);
    if (hit) cursor = hit.end;
    seen = i + 1;
  }

  let active = cursor;
  const last = results[results.length - 1];
  if (last && !last.final) {
    const hit = alignAlternatives(last.transcripts, norms, cursor);
    if (hit && hit.end >= cursor) active = hit.end;
  }

  return {
    committed: cursor,
    seen,
    active: clamp(active, total),
  };
}

function clamp(index: number, total: number): number {
  if (Number.isNaN(index) || index < 0) return 0;
  if (index > total) return total;
  return index;
}
