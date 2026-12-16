import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { tokenize, wordNorms, type Segment } from './align.ts';
import { wordPhase } from './follow.ts';
import { useSpeechFollow } from './useSpeechFollow.ts';

export function Prompter({ script, onNewScript }: { script: string; onNewScript: () => void }) {
  const segments = useMemo(() => tokenize(script), [script]);
  const norms = useMemo(() => wordNorms(segments), [segments]);
  const { supported, listening, activeIndex, error, toggle, jumpTo } = useSpeechFollow(norms);

  const scrollerRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true);
  const programmaticUntilRef = useRef(0);
  const pauseTimerRef = useRef<number | null>(null);
  const touchMovedRef = useRef(false);
  const [following, setFollowing] = useState(true);
  const [followEpoch, setFollowEpoch] = useState(0);

  const total = norms.length;
  const shown = Math.min(activeIndex, total);
  const pct = total === 0 ? 0 : Math.round((shown / total) * 100);
  const finished = total > 0 && activeIndex >= total;

  const resumeFollow = useCallback(() => {
    if (pauseTimerRef.current !== null) window.clearTimeout(pauseTimerRef.current);
    followRef.current = true;
    setFollowing(true);
    setFollowEpoch((value) => value + 1);
  }, []);

  const pauseFollow = useCallback(() => {
    if (pauseTimerRef.current !== null) window.clearTimeout(pauseTimerRef.current);
    followRef.current = false;
    setFollowing(false);
    pauseTimerRef.current = window.setTimeout(() => {
      followRef.current = true;
      setFollowing(true);
      setFollowEpoch((value) => value + 1);
    }, 4000);
  }, []);

  const jump = useCallback(
    (index: number) => {
      if (touchMovedRef.current) {
        touchMovedRef.current = false;
        return;
      }
      jumpTo(index);
      resumeFollow();
    },
    [jumpTo, resumeFollow],
  );

  const startOver = useCallback(() => {
    jumpTo(0);
    resumeFollow();
  }, [jumpTo, resumeFollow]);

  useEffect(() => {
    const root = scrollerRef.current;
    if (!root) return;
    const onScroll = () => {
      if (Date.now() < programmaticUntilRef.current) {
        programmaticUntilRef.current = Date.now() + 180;
        return;
      }
      pauseFollow();
    };

    const onWheel = () => pauseFollow();
    const onTouchStart = () => {
      touchMovedRef.current = false;
    };
    const onTouchMove = () => {
      touchMovedRef.current = true;
      pauseFollow();
    };

    root.addEventListener('scroll', onScroll, { passive: true });
    root.addEventListener('wheel', onWheel, { passive: true });
    root.addEventListener('touchstart', onTouchStart, { passive: true });
    root.addEventListener('touchmove', onTouchMove, { passive: true });
    return () => {
      root.removeEventListener('scroll', onScroll);
      root.removeEventListener('wheel', onWheel);
      root.removeEventListener('touchstart', onTouchStart);
      root.removeEventListener('touchmove', onTouchMove);
      if (pauseTimerRef.current !== null) window.clearTimeout(pauseTimerRef.current);
    };
  }, [pauseFollow]);

  useLayoutEffect(() => {
    if (!followRef.current) return;
    const root = scrollerRef.current;
    if (!root || total === 0) return;
    const focus = Math.min(activeIndex, Math.max(total - 1, 0));
    const target = root.querySelector<HTMLElement>(`[data-index="${focus}"]`);
    if (!target) return;
    const rootRect = root.getBoundingClientRect();
    const wordRect = target.getBoundingClientRect();
    const delta = wordRect.top + wordRect.height / 2 - (rootRect.top + rootRect.height / 2);
    if (Math.abs(delta) < 28) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    programmaticUntilRef.current = Date.now() + (reduce ? 250 : 1400);
    root.scrollTo({ top: root.scrollTop + delta, behavior: reduce ? 'auto' : 'smooth' });
  }, [activeIndex, total, followEpoch]);

  const hint = !supported
    ? 'Click a word to move your place.'
    : finished
      ? 'End of script.'
      : listening
        ? 'Listening. Space to stop.'
        : 'Space to start. Click a word if you lose your place.';

  return (
    <main className="prompter">
      <header className="top">
        <p className="brand">Read Me</p>
        <p className="count">
          {shown} / {total}
        </p>
        <button type="button" className="text new" onClick={onNewScript}>
          New script
        </button>
      </header>
      <div className="meter" aria-hidden="true">
        <span style={{ width: `${pct}%` }} />
      </div>

      {!supported ? (
        <p className="banner" role="status">
          This browser doesn't have speech recognition. Use Chrome to follow along by voice.
        </p>
      ) : null}
      {error ? (
        <p className="banner" role="status">
          {error}
        </p>
      ) : null}

      <div className="scroller" ref={scrollerRef} tabIndex={0}>
        <article className="script">
          {segments.map((segment, index) => renderSegment(segment, index, activeIndex, total, jump))}
        </article>
      </div>

      <footer className="dock">
        <div className="controls">
          <button type="button" className="ghost" onClick={startOver}>
            Start over
          </button>
          {following ? null : (
            <button type="button" className="ghost" onClick={resumeFollow}>
              Resume follow
            </button>
          )}
          <button
            type="button"
            className={listening ? 'go live' : 'go'}
            onClick={toggle}
            disabled={!supported}
            aria-pressed={listening}
          >
            <span className={listening ? 'dot on' : 'dot'} aria-hidden="true" />
            {listening ? 'Stop' : 'Start'}
          </button>
        </div>
        <p className="hint" role="status">
          {hint}
        </p>
      </footer>
    </main>
  );
}

function renderSegment(
  segment: Segment,
  key: number,
  active: number,
  total: number,
  onJump: (index: number) => void,
) {
  if (segment.type === 'space') return <span key={`s-${key}`}> </span>;
  if (segment.type === 'break') {
    return segment.kind === 'para' ? <span key={`s-${key}`} className="gap" /> : <br key={`s-${key}`} />;
  }
  if (segment.type === 'text') {
    return (
      <span key={`s-${key}`} className="text">
        {segment.text}
      </span>
    );
  }
  return (
    <WordSpan
      key={`w-${segment.index}`}
      index={segment.index}
      display={segment.display}
      phase={wordPhase(segment.index, active, total)}
      onJump={onJump}
    />
  );
}

const WordSpan = memo(function WordSpan({
  index,
  display,
  phase,
  onJump,
}: {
  index: number;
  display: string;
  phase: 'now' | 'next' | 'read' | 'ahead';
  onJump: (index: number) => void;
}) {
  return (
    <span
      data-index={index}
      className={phase === 'ahead' ? 'word' : `word ${phase}`}
      onClick={() => onJump(index)}
    >
      {display}
    </span>
  );
});
