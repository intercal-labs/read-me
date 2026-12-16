import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { tokenize, wordNorms } from './align.ts';
import {
  applyRecognitionResults,
  initialFollow,
  PHRASE_LOOKAHEAD,
  placeFollow,
  wordPhase,
  type FollowState,
} from './follow.ts';

const script = 'Welcome back to the show. Today only, save twenty percent on every order.';
const norms = wordNorms(tokenize(script));

function say(state: FollowState, transcript: string, final: boolean, prior: string[] = []): FollowState {
  const results = [
    ...prior.map((text) => ({ final: true, transcripts: [text] })),
    { final, transcripts: [transcript] },
  ];
  return applyRecognitionResults(state, results, norms);
}

describe('applyRecognitionResults', () => {
  it('moves the marker across a partial before the phrase is final', () => {
    let state = initialFollow();
    state = say(state, 'welcome', false);
    assert.equal(state.committed, 0);
    assert.equal(state.active, 1);

    state = say(state, 'welcome back to the show', false);
    assert.equal(state.committed, 0);
    assert.equal(state.active, 5);

    state = say(state, 'zzzz yyyy', false);
    assert.equal(state.active, 5);

    state = say(state, 'welcome', false);
    assert.equal(state.active, 5);

    state = applyRecognitionResults(state, [{ final: true, transcripts: ['welcome back to the show'] }], norms);
    assert.equal(state.committed, 5);
    assert.equal(state.active, 5);
    assert.equal(state.seen, 1);
  });

  it('keeps moving when a partial is only the latest words', () => {
    let state = say(initialFollow(), 'welcome back to the show', false);
    assert.equal(state.committed, 0);
    assert.equal(state.active, 5);

    state = say(state, 'today', false);
    assert.equal(state.committed, 0);
    assert.equal(state.active, 6);

    state = say(state, 'only save', false);
    assert.equal(state.committed, 0);
    assert.equal(state.active, 8);

    state = say(state, 'the', false);
    assert.equal(state.active, 8);
  });

  it('takes the furthest confident alternative in one interim', () => {
    const state = applyRecognitionResults(
      initialFollow(),
      [{ final: false, transcripts: ['welcome', 'welcome back to the show'] }],
      norms,
      0,
    );
    assert.equal(state.committed, 0);
    assert.equal(state.active, 5);
  });

  it('does not apply the same final twice, then continues', () => {
    let state = applyRecognitionResults(
      initialFollow(),
      [{ final: true, transcripts: ['welcome back'] }],
      norms,
    );
    state = applyRecognitionResults(
      state,
      [
        { final: true, transcripts: ['welcome back'] },
        { final: false, transcripts: ['to the show'] },
      ],
      norms,
    );
    assert.equal(state.committed, 2);
    assert.equal(state.active, 5);

    state = applyRecognitionResults(
      state,
      [
        { final: true, transcripts: ['welcome back'] },
        { final: true, transcripts: ['to the show'] },
      ],
      norms,
    );
    assert.equal(state.committed, 5);
    assert.equal(state.active, 5);
  });

  it('ignores a bad final and resyncs on the next phrase', () => {
    let state = applyRecognitionResults(
      initialFollow(),
      [{ final: true, transcripts: ['welcome back'] }],
      norms,
    );
    state = applyRecognitionResults(
      { ...state, seen: 0 },
      [{ final: true, transcripts: ['zzzz yyyy'] }],
      norms,
    );
    assert.equal(state.committed, 2);

    state = applyRecognitionResults(
      { ...state, seen: 0 },
      [{ final: true, transcripts: ['today only save twenty percent'] }],
      norms,
    );
    assert.equal(state.active, norms.indexOf('on'));
  });

  it('reads the full script one chunk at a time, including one-word chunks', () => {
    for (const size of [1, 4, 7]) {
      let state = initialFollow();
      for (let i = 0; i < norms.length; i += size) {
        state = applyRecognitionResults(
          { ...state, seen: 0 },
          [{ final: true, transcripts: [norms.slice(i, i + size).join(' ')] }],
          norms,
        );
      }
      assert.equal(state.active, norms.length);
    }
  });

  it('marks the spoken word, then a short phrase, and leaves the rest unmarked', () => {
    assert.equal(PHRASE_LOOKAHEAD, 5);
    const total = 12;
    assert.equal(wordPhase(0, 0, total), 'now');
    for (let index = 1; index <= 5; index++) assert.equal(wordPhase(index, 0, total), 'next');
    assert.equal(wordPhase(6, 0, total), 'ahead');

    assert.equal(wordPhase(2, 3, total), 'read');
    assert.equal(wordPhase(3, 3, total), 'now');
    assert.equal(wordPhase(8, 3, total), 'next');
    assert.equal(wordPhase(9, 3, total), 'ahead');

    assert.equal(wordPhase(8, 8, 10), 'now');
    assert.equal(wordPhase(9, 8, 10), 'next');
    assert.equal(wordPhase(4, 12, total), 'read');
  });

  it('places the cursor without replaying old audio into the new spot', () => {
    const moved = placeFollow(4, norms.length);
    const next = applyRecognitionResults(moved, [{ final: true, transcripts: ['today only'] }], norms);
    assert.equal(next.active, 7);
  });
});
