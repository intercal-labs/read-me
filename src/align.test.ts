import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { alignAlternatives, alignUtterance, tokenize, wordNorms, type Segment } from './align.ts';

function normsOf(script: string): string[] {
  return wordNorms(tokenize(script));
}

function endOf(script: string, transcript: string, cursor = 0): number | null {
  return alignUtterance(transcript, normsOf(script), cursor)?.end ?? null;
}

function plain(segments: Segment[]): string {
  let out = '';
  for (const segment of segments) {
    if (segment.type === 'word') out += segment.display;
    else if (segment.type === 'text') out += segment.text;
    else if (segment.type === 'space') out += ' ';
    else out += segment.kind === 'line' ? '\n' : '\n\n';
  }
  return out;
}

describe('tokenize', () => {
  it('keeps punctuation on screen and ignores it when matching', () => {
    const segments = tokenize('Hello, world!');
    assert.equal(plain(segments), 'Hello, world!');
    assert.deepEqual(wordNorms(segments), ['hello', 'world']);
  });

  it('preserves line breaks and blank lines', () => {
    assert.equal(plain(tokenize('Come by Saturday.\nBring a friend.')), 'Come by Saturday.\nBring a friend.');
    assert.equal(plain(tokenize('Open late.\n\nSee you there.')), 'Open late.\n\nSee you there.');
  });

  it('matches contractions, accents, hyphens, and number words', () => {
    assert.deepEqual(normsOf("Don't stop."), ['dont', 'stop']);
    assert.deepEqual(normsOf('café'), ['cafe']);
    assert.deepEqual(normsOf('real-time deal'), ['real', 'time', 'deal']);
    assert.equal(plain(tokenize('real-time deal')), 'real-time deal');
    assert.deepEqual(normsOf('save 15 dollars'), ['save', '15', 'dollars']);
    assert.deepEqual(normsOf('save fifteen dollars'), ['save', '15', 'dollars']);
  });
});

describe('alignUtterance', () => {
  const script = 'Welcome back to the show. Today only, save twenty percent.';

  it('walks an exact read and ignores case and punctuation', () => {
    assert.equal(endOf(script, 'welcome back to the show'), 5);
    assert.equal(endOf('Hello, WORLD!', 'hello world'), 2);
  });

  it('skips fillers and a misheard word without losing the rest', () => {
    assert.equal(endOf(script, 'um welcome uh back to the show'), 5);
    assert.equal(endOf(script, 'welcome back too the show'), 5);
  });

  it('matches fifteen to 15 and split hyphen words', () => {
    assert.equal(endOf('Save 15 dollars now', 'save fifteen dollars now'), 4);
    assert.equal(endOf('A real-time update', 'a real time update'), 4);
  });

  it('does not jump ahead on a single common word', () => {
    const tricky = 'Purple lanterns glow. The river is quiet in the valley.';
    assert.equal(alignUtterance('the', normsOf(tricky), 0), null);
    assert.equal(
      alignUtterance('glow after', normsOf(`${'word '.repeat(30)}glow after midnight soon`), 0),
      null,
    );
  });

  it('resyncs to a later phrase instead of staying put', () => {
    const filler = Array.from({ length: 24 }, (_, i) => `pad${i}`).join(' ');
    const long = `${filler} purple lanterns glow after midnight`;
    const hit = alignUtterance('purple lanterns glow after midnight', normsOf(long), 0);
    assert.equal(hit?.end, normsOf(long).length);
  });

  it('stays put on garbage, then catches the next real phrase', () => {
    const words = normsOf('alpha bravo charlie delta echo foxtrot golf hotel');
    assert.equal(alignUtterance('zzzz yyyy', words, 2), null);
    assert.equal(alignUtterance('echo foxtrot golf', words, 2)?.end, 7);
  });

  it('prefers the alternative that actually fits the script', () => {
    const words = normsOf('Welcome back to the show');
    const hit = alignAlternatives(['wellington bag', 'welcome back to the show'], words, 0);
    assert.equal(hit?.end, 5);
  });

  it('can rewind a few words when a final result ran ahead', () => {
    const words = normsOf('alpha bravo charlie delta echo foxtrot');
    const hit = alignUtterance('bravo charlie delta', words, 5);
    assert.equal(hit?.start, 1);
    assert.equal(hit?.end, 4);
  });

  it('follows a whole script spoken in short chunks', () => {
    const words = normsOf(script);
    let cursor = 0;
    for (let i = 0; i < words.length; i += 3) {
      const transcript = words.slice(i, i + 3).join(' ');
      const hit = alignUtterance(transcript, words, cursor);
      assert.notEqual(hit, null);
      cursor = hit?.end ?? cursor;
    }
    assert.equal(cursor, words.length);
  });
});
