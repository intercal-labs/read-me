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
  /** Word the marker is on. Partials and finals both move this immediately. */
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
 * A partial result moves the marker to the matched word immediately.
 * A guess that does not match the script is ignored, and a partial
 * never pulls the marker backward.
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
  const committedBefore = cursor;

  for (let i = seen; i < results.length; i++) {
    if (!results[i].final) break;
    const hit = alignAlternatives(results[i].transcripts, norms, cursor);
    if (hit) cursor = hit.end;
    seen = i + 1;
  }

  if (cursor !== committedBefore) target = cursor;

  const last = results[results.length - 1];
  if (last && !last.final) {
    const hit = alignAlternatives(last.transcripts, norms, cursor);
    if (hit && hit.end > target) target = hit.end;
  }

  return {
    committed: cursor,
    seen,
    active: clamp(target, total),
  };
}

function clamp(index: number, total: number): number {
  if (Number.isNaN(index) || index < 0) return 0;
  if (index > total) return total;
  return index;
}
