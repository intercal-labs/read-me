import { alignUtterance, normalizeUtterance } from './align.ts';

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
 * Partials are applied in the same call, including ones that are only
 * the latest few words. A partial never pulls the marker backward.
 */
export function applyRecognitionResults(
  state: FollowState,
  results: ResultChunk[],
  norms: string[],
  resultIndex = 0,
): FollowState {
  const total = norms.length;
  let cursor = clamp(state.committed, total);
  let seen = state.seen > results.length ? 0 : state.seen;
  let target = clamp(state.active, total);
  const committedBefore = cursor;

  for (let i = seen; i < results.length; i++) {
    if (!results[i].final) break;
    const forward = strictFurthest(results[i].transcripts, norms, [cursor]);
    if (forward !== null && forward > cursor) cursor = forward;
    else {
      const corrected = bestAlignEnd(results[i].transcripts, norms, cursor);
      if (corrected !== null) cursor = corrected;
    }
    seen = i + 1;
  }

  if (cursor !== committedBefore) target = cursor;

  const scanFrom = Math.max(0, Math.min(resultIndex, results.length));
  for (let i = scanFrom; i < results.length; i++) {
    if (results[i].final) continue;
    const end = furthestConfidentEnd(results[i].transcripts, norms, [cursor, target]);
    if (end !== null && end > target) target = end;
  }

  return {
    committed: cursor,
    seen,
    active: clamp(target, total),
  };
}

/** Latest script index supported by any confident reading of these guesses. */
function furthestConfidentEnd(transcripts: string[], norms: string[], origins: number[]): number | null {
  let best = strictFurthest(transcripts, norms, origins);
  const at = origins.length > 0 ? clamp(origins[origins.length - 1], norms.length) : 0;
  for (const transcript of transcripts) {
    const live = liveTailEnd(transcript, norms, at);
    if (live !== null && (best === null || live > best)) best = live;
  }
  return best;
}

function strictFurthest(transcripts: string[], norms: string[], origins: number[]): number | null {
  let best: number | null = null;
  const tried = new Set<number>();
  for (const origin of origins) {
    const at = clamp(origin, norms.length);
    if (tried.has(at)) continue;
    tried.add(at);
    for (const transcript of transcripts) {
      const hit = alignUtterance(transcript, norms, at);
      if (hit && (best === null || hit.end > best)) best = hit.end;
    }
  }
  return best;
}

function bestAlignEnd(transcripts: string[], norms: string[], origin: number): number | null {
  let bestEnd: number | null = null;
  let bestScore = -Infinity;
  for (const transcript of transcripts) {
    const hit = alignUtterance(transcript, norms, origin);
    if (hit && hit.score > bestScore) {
      bestScore = hit.score;
      bestEnd = hit.end;
    }
  }
  return bestEnd;
}

/**
 * Match the end of a live hypothesis onto the words around `at`.
 * Chrome often sends only those latest words while a sentence is still open,
 * long before it will align from the last final result.
 */
function liveTailEnd(transcript: string, norms: string[], at: number): number | null {
  const spoken = normalizeUtterance(transcript);
  if (spoken.length === 0 || norms.length === 0 || at >= norms.length) return null;
  let best: number | null = null;
  const maxLen = Math.min(spoken.length, 8);
  for (let len = 1; len <= maxLen; len++) {
    const slice = spoken.slice(spoken.length - len);
    const from = len === 1 ? at : Math.max(0, at - 1);
    const to = Math.min(norms.length - 1, at + (len === 1 ? 1 : 2));
    for (let origin = from; origin <= to; origin++) {
      if (norms[origin] !== slice[0]) continue;
      let si = origin;
      let last = origin;
      let matched = true;
      for (let p = 1; p < slice.length; p++) {
        const limit = Math.min(norms.length, si + 1 + 2);
        let found = -1;
        for (let j = si + 1; j < limit; j++) {
          if (norms[j] === slice[p]) {
            found = j;
            break;
          }
        }
        if (found < 0) {
          matched = false;
          break;
        }
        si = found;
        last = found;
      }
      if (!matched) continue;
      const end = last + 1;
      if (best === null || end > best) best = end;
    }
  }
  return best;
}

function clamp(index: number, total: number): number {
  if (Number.isNaN(index) || index < 0) return 0;
  if (index > total) return total;
  return index;
}
