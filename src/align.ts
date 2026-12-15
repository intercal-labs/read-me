export type Segment =
  | { type: 'word'; index: number; display: string; norm: string }
  | { type: 'text'; text: string }
  | { type: 'space' }
  | { type: 'break'; kind: 'line' | 'para' };

export type AlignHit = {
  /** Script index where the matched phrase begins. */
  start: number;
  /** Exclusive script index after the last matched word. */
  end: number;
  matched: number;
  span: number;
  score: number;
};

const FILLERS = new Set(['um', 'uh', 'er', 'ah', 'hmm', 'mm', 'hm', 'uhh', 'umm', 'erm']);

const WORD_TO_NUM = new Map<string, string>([
  ['zero', '0'],
  ['one', '1'],
  ['two', '2'],
  ['three', '3'],
  ['four', '4'],
  ['five', '5'],
  ['six', '6'],
  ['seven', '7'],
  ['eight', '8'],
  ['nine', '9'],
  ['ten', '10'],
  ['eleven', '11'],
  ['twelve', '12'],
  ['thirteen', '13'],
  ['fourteen', '14'],
  ['fifteen', '15'],
  ['sixteen', '16'],
  ['seventeen', '17'],
  ['eighteen', '18'],
  ['nineteen', '19'],
  ['twenty', '20'],
  ['thirty', '30'],
  ['forty', '40'],
  ['fifty', '50'],
  ['sixty', '60'],
  ['seventy', '70'],
  ['eighty', '80'],
  ['ninety', '90'],
  ['hundred', '100'],
  ['thousand', '1000'],
]);

/** How far a later phrase can still pull the cursor forward after a miss. */
const LOOKAHEAD = 90;
/** Small cushion when the recognizer commits one or two words early. */
const LOOKBACK = 10;
/** Unmatched script words allowed between two matched spoken words. */
const MAX_GAP = 3;

export function normalizeWord(raw: string): string {
  const compact = fold(raw).match(/[a-z0-9]+/g)?.join('') ?? '';
  if (!compact) return '';
  if (/^\d+$/.test(compact)) return compact;
  return WORD_TO_NUM.get(compact) ?? compact;
}

export function normalizeUtterance(transcript: string): string[] {
  const bits = fold(transcript).split(/[^a-z0-9]+/);
  const words: string[] = [];
  for (const bit of bits) {
    if (!bit || FILLERS.has(bit)) continue;
    words.push(/^\d+$/.test(bit) ? bit : (WORD_TO_NUM.get(bit) ?? bit));
  }
  return words;
}

export function tokenize(script: string): Segment[] {
  const segments: Segment[] = [];
  let index = 0;
  const lines = script.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');

  const pushPiece = (display: string, norm: string, leadingSpace: boolean) => {
    if (!display) return;
    const prev = segments[segments.length - 1];
    const gap = leadingSpace && prev && prev.type !== 'break';
    if (!norm) {
      if (gap) segments.push({ type: 'space' });
      segments.push({ type: 'text', text: display });
      return;
    }
    if (gap) segments.push({ type: 'space' });
    segments.push({ type: 'word', index, display, norm });
    index += 1;
  };

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    if (line.trim() === '') {
      const prev = segments[segments.length - 1];
      if (prev && prev.type !== 'break') segments.push({ type: 'break', kind: 'para' });
      continue;
    }

    const tokens = line.match(/\S+/g) ?? [];
    tokens.forEach((token, ti) => {
      splitToken(token).forEach((piece, pi) => {
        pushPiece(piece.display, piece.norm, ti > 0 && pi === 0);
      });
    });

    const next = lines[li + 1];
    if (next !== undefined && next.trim() !== '') {
      segments.push({ type: 'break', kind: 'line' });
    }
  }

  while (segments.length > 0 && segments[segments.length - 1].type === 'break') {
    segments.pop();
  }

  return segments;
}

export function wordNorms(segments: Segment[]): string[] {
  const norms: string[] = [];
  for (const segment of segments) {
    if (segment.type === 'word') norms.push(segment.norm);
  }
  return norms;
}

export function alignUtterance(transcript: string, norms: string[], cursor: number): AlignHit | null {
  return alignSpoken(normalizeUtterance(transcript), norms, cursor);
}

export function alignAlternatives(
  transcripts: string[],
  norms: string[],
  cursor: number,
): AlignHit | null {
  let best: AlignHit | null = null;
  for (const transcript of transcripts) {
    const hit = alignUtterance(transcript, norms, cursor);
    if (hit && (!best || hit.score > best.score)) best = hit;
  }
  return best;
}

function alignSpoken(spoken: string[], norms: string[], cursor: number): AlignHit | null {
  if (spoken.length === 0 || norms.length === 0) return null;

  const from = Math.max(0, cursor - LOOKBACK);
  const to = Math.min(norms.length - 1, cursor + LOOKAHEAD);
  const maxDrop = spoken.length >= 8 ? 3 : spoken.length >= 4 ? 2 : 1;
  let best: AlignHit | null = null;

  for (let drop = 0; drop <= maxDrop && drop < spoken.length; drop++) {
    const slice = spoken.slice(drop);
    for (let origin = from; origin <= to; origin++) {
      if (norms[origin] !== slice[0]) continue;
      const hit = scoreMatch(slice, spoken.length, drop, norms, origin, cursor);
      if (hit && (!best || hit.score > best.score)) best = hit;
    }
  }

  return best;
}

function scoreMatch(
  slice: string[],
  spokenLen: number,
  drop: number,
  norms: string[],
  origin: number,
  cursor: number,
): AlignHit | null {
  let si = origin;
  let matched = 1;
  let last = origin;
  let misses = 0;
  const maxMisses = Math.max(1, Math.floor(slice.length * 0.34));

  for (let p = 1; p < slice.length; p++) {
    const limit = Math.min(norms.length, si + 1 + MAX_GAP);
    let found = -1;
    for (let j = si + 1; j < limit; j++) {
      if (norms[j] === slice[p]) {
        found = j;
        break;
      }
    }
    if (found >= 0) {
      matched += 1;
      si = found;
      last = found;
    } else {
      misses += 1;
      if (misses > maxMisses) break;
    }
  }

  const span = last - origin + 1;
  const dist = origin - cursor;
  const coverage = matched / spokenLen;
  const sliceCoverage = matched / slice.length;

  if (span - matched > Math.max(3, matched)) return null;
  if (sliceCoverage < 0.5) return null;
  if (!accepted(spokenLen, matched, coverage, dist)) return null;

  const score =
    matched * 100 +
    coverage * 50 +
    sliceCoverage * 20 -
    (span - matched) * 10 -
    Math.abs(dist) * 3 -
    drop * 18 -
    (dist < 0 ? 20 : 0) -
    Math.max(0, dist - 4) * 2;

  return {
    start: origin,
    end: Math.min(norms.length, last + 1),
    matched,
    span,
    score,
  };
}

/**
 * Short, common phrases only count when they land on the words we are
 * already on. A longer phrase may jump ahead so a bad guess cannot pin
 * the cursor in the wrong place for the rest of the read.
 */
function accepted(spokenLen: number, matched: number, coverage: number, dist: number): boolean {
  if (spokenLen === 1) return matched === 1 && dist >= 0 && dist <= 1;

  if (dist >= -2 && dist <= 4) return matched >= 2;

  if (dist > 4 && dist <= 12) return matched >= 3 && coverage >= 0.5;

  if (dist > 12 && dist <= LOOKAHEAD) return matched >= 4 && coverage >= 0.6;

  if (dist < -2 && dist >= -LOOKBACK) return matched >= 3 && coverage >= 0.65;

  return false;
}

function fold(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/['’]/g, '');
}

function splitToken(token: string): { display: string; norm: string }[] {
  const parts = token.split(/([-–—])/);
  const pieces: { display: string; norm: string }[] = [];
  for (const part of parts) {
    if (!part) continue;
    if (/^[-–—]$/.test(part)) {
      if (pieces.length > 0) pieces[pieces.length - 1].display += part;
      else pieces.push({ display: part, norm: '' });
      continue;
    }
    pieces.push({ display: part, norm: normalizeWord(part) });
  }
  return pieces;
}
