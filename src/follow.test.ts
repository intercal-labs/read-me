import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { tokenize, wordNorms } from './align.ts';
import { applyRecognitionResults, initialFollow, placeFollow, type FollowState } from './follow.ts';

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
  it('lets interim text move the highlight and waits to commit until final', () => {
    let state = initialFollow();
    state = say(state, 'welcome', false);
    assert.equal(state.committed, 0);
    assert.equal(state.active, 1);

    state = say(state, 'welcome back to', false);
    assert.equal(state.committed, 0);
    assert.equal(state.active, 3);

    state = applyRecognitionResults(state, [{ final: true, transcripts: ['welcome back to'] }], norms);
    assert.equal(state.committed, 3);
    assert.equal(state.active, 3);
    assert.equal(state.seen, 1);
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

  it('places the cursor without replaying old audio into the new spot', () => {
    const moved = placeFollow(4, norms.length);
    const next = applyRecognitionResults(moved, [{ final: true, transcripts: ['today only'] }], norms);
    assert.equal(next.active, 7);
  });
});
