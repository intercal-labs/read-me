import { useCallback, useEffect, useRef, useState } from 'react';
import {
  applyRecognitionResults,
  initialFollow,
  MARKER_STEP_MS,
  nextMarker,
  placeFollow,
  type FollowState,
} from './follow.ts';

type RecognitionAlternative = { transcript: string };

type RecognitionResult = {
  isFinal: boolean;
  length: number;
  [index: number]: RecognitionAlternative;
};

type RecognitionEvent = {
  results: {
    length: number;
    [index: number]: RecognitionResult;
  };
};

type RecognitionErrorEvent = { error: string };

type Recognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: RecognitionErrorEvent) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

type RecognitionCtor = new () => Recognition;

const FATAL = new Set([
  'not-allowed',
  'service-not-allowed',
  'audio-capture',
  'network',
  'language-not-supported',
]);

export function speechRecognitionSupported(): boolean {
  return recognitionCtor() !== null;
}

export function useSpeechFollow(norms: string[]): {
  supported: boolean;
  listening: boolean;
  activeIndex: number;
  error: string | null;
  toggle: () => void;
  stop: () => void;
  jumpTo: (index: number) => void;
} {
  const supported = speechRecognitionSupported();
  const [listening, setListening] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const normsRef = useRef(norms);
  normsRef.current = norms;

  const stateRef = useRef<FollowState>(initialFollow());
  const displayRef = useRef(0);
  const easeRef = useRef<number | null>(null);
  const wantRef = useRef(false);
  const fatalRef = useRef(false);
  const sessionRef = useRef(0);
  const boundSessionRef = useRef(0);
  const expectAbortRef = useRef(false);
  const startedAtRef = useRef(0);
  const recentEndsRef = useRef<number[]>([]);
  const recRef = useRef<Recognition | null>(null);

  const stopEase = useCallback(() => {
    if (easeRef.current != null) {
      window.clearTimeout(easeRef.current);
      easeRef.current = null;
    }
  }, []);

  const tick = useCallback(() => {
    const target = stateRef.current.active;
    const shown = displayRef.current;
    if (shown === target) {
      easeRef.current = null;
      return;
    }
    const next = nextMarker(shown, target);
    displayRef.current = next;
    setActiveIndex(next);
    easeRef.current = window.setTimeout(tick, MARKER_STEP_MS);
  }, []);

  const publish = useCallback(
    (next: FollowState, immediate = false) => {
      stateRef.current = next;
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (immediate || reduced) {
        stopEase();
        if (displayRef.current !== next.active) {
          displayRef.current = next.active;
          setActiveIndex(next.active);
        }
        return;
      }
      if (displayRef.current === next.active || easeRef.current != null) return;
      easeRef.current = window.setTimeout(tick, MARKER_STEP_MS);
    },
    [stopEase, tick],
  );

  const ensureRec = useCallback((): Recognition | null => {
    const Ctor = recognitionCtor();
    if (!Ctor) return null;
    if (recRef.current) return recRef.current;

    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 3;
    rec.lang = navigator.language || 'en-US';

    rec.onstart = () => {
      boundSessionRef.current = sessionRef.current;
      startedAtRef.current = Date.now();
      const committed = stateRef.current.committed;
      publish({ committed, seen: 0, active: committed, lastInterim: null });
      setListening(true);
      setError(null);
    };

    rec.onresult = (event) => {
      if (boundSessionRef.current !== sessionRef.current) return;
      const chunks = [];
      for (let i = 0; i < event.results.length; i++) {
        const result = event.results[i];
        const transcripts: string[] = [];
        const alts = Math.min(result.length, 3);
        for (let a = 0; a < alts; a++) transcripts.push(result[a].transcript);
        chunks.push({ final: result.isFinal, transcripts });
      }
      publish(applyRecognitionResults(stateRef.current, chunks, normsRef.current));
    };

    rec.onerror = (event) => {
      const code = event.error;
      if (code === 'aborted' || code === 'no-speech') return;
      if (code === 'language-not-supported' && rec.lang !== 'en-US') {
        rec.lang = 'en-US';
        return;
      }
      const message = messageFor(code);
      if (message) setError(message);
      if (FATAL.has(code)) {
        fatalRef.current = true;
        wantRef.current = false;
      }
    };

    rec.onend = () => {
      const intentional = expectAbortRef.current;
      expectAbortRef.current = false;
      if (!wantRef.current || fatalRef.current) {
        setListening(false);
        return;
      }

      if (!intentional) {
        const ran = Date.now() - startedAtRef.current;
        const now = Date.now();
        if (ran > 2000) recentEndsRef.current = [];
        recentEndsRef.current = recentEndsRef.current.filter((stamp) => now - stamp < 5000);
        recentEndsRef.current.push(now);
        if (recentEndsRef.current.length >= 6) {
          wantRef.current = false;
          setListening(false);
          setError('Speech recognition stopped. Press Start to try again.');
          return;
        }
      }

      window.setTimeout(() => {
        if (!wantRef.current || fatalRef.current) return;
        try {
          rec.start();
        } catch {
          setListening(false);
          setError('Speech recognition stopped. Press Start to try again.');
        }
      }, 200);
    };

    recRef.current = rec;
    return rec;
  }, [publish]);

  const start = useCallback(() => {
    if (!recognitionCtor()) return;
    fatalRef.current = false;
    wantRef.current = true;
    setError(null);
    const rec = ensureRec();
    if (!rec) return;
    try {
      rec.start();
    } catch {
      setListening(true);
    }
  }, [ensureRec]);

  const stop = useCallback(() => {
    wantRef.current = false;
    fatalRef.current = false;
    expectAbortRef.current = false;
    setListening(false);
    try {
      recRef.current?.stop();
    } catch {
      /* already stopped */
    }
  }, []);

  const toggle = useCallback(() => {
    if (wantRef.current) stop();
    else start();
  }, [start, stop]);

  const jumpTo = useCallback(
    (index: number) => {
      publish(placeFollow(index, normsRef.current.length), true);
      sessionRef.current += 1;
      if (!wantRef.current || !recRef.current) return;
      expectAbortRef.current = true;
      try {
        recRef.current.abort();
      } catch {
        expectAbortRef.current = false;
      }
    },
    [publish],
  );

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target;
      if (target instanceof HTMLElement) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable) return;
        if (event.key === ' ' && tag === 'BUTTON') return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        stop();
        return;
      }
      if (event.key === ' ') {
        event.preventDefault();
        toggle();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stop, toggle]);

  useEffect(() => {
    return () => {
      wantRef.current = false;
      stopEase();
      try {
        recRef.current?.abort();
      } catch {
        /* already stopped */
      }
    };
  }, [stopEase]);

  return { supported, listening, activeIndex, error, toggle, stop, jumpTo };
}

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const host = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return host.SpeechRecognition ?? host.webkitSpeechRecognition ?? null;
}

function messageFor(code: string): string | null {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone access is blocked. Allow the mic for this site, then press Start again.';
    case 'audio-capture':
      return 'No microphone was found. Connect a mic and press Start again.';
    case 'network':
      return 'Speech recognition needs a network connection in Chrome. Check the connection and press Start again.';
    case 'language-not-supported':
      return 'This browser could not start speech recognition for that language.';
    default:
      return 'Speech recognition stopped. Press Start to try again.';
  }
}
