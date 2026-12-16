import { useCallback, useEffect, useRef, useState } from 'react';
import { applyRecognitionResults, initialFollow, placeFollow, type FollowState } from './follow.ts';

type RecognitionAlternative = { transcript: string };

type RecognitionResult = {
  isFinal: boolean;
  length: number;
  [index: number]: RecognitionAlternative;
};

type RecognitionEvent = {
  resultIndex?: number;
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
  const wantRef = useRef(false);
  const fatalRef = useRef(false);
  const sessionRef = useRef(0);
  const boundSessionRef = useRef(0);
  const expectAbortRef = useRef(false);
  const startedAtRef = useRef(0);
  const recentEndsRef = useRef<number[]>([]);
  const recRef = useRef<Recognition | null>(null);

  const publish = useCallback((next: FollowState) => {
    stateRef.current = next;
    setActiveIndex((current) => (current === next.active ? current : next.active));
  }, []);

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
      stateRef.current = { ...stateRef.current, seen: 0 };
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
        for (let a = 0; a < alts; a++) {
          const transcript = result[a]?.transcript;
          if (transcript) transcripts.push(transcript);
        }
        chunks.push({ final: result.isFinal, transcripts });
      }
      const resultIndex = event.resultIndex ?? 0;
      publish(applyRecognitionResults(stateRef.current, chunks, normsRef.current, resultIndex));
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

      // Chrome ends a session on its own at a pause, and sometimes mid-read.
      // Start the next session in this turn so the following words are not dropped.
      try {
        rec.continuous = true;
        rec.interimResults = true;
        rec.start();
      } catch {
        window.setTimeout(() => {
          if (!wantRef.current || fatalRef.current) return;
          try {
            rec.continuous = true;
            rec.interimResults = true;
            rec.start();
          } catch {
            setListening(false);
            setError('Speech recognition stopped. Press Start to try again.');
          }
        }, 0);
      }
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
      rec.continuous = true;
      rec.interimResults = true;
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
      publish(placeFollow(index, normsRef.current.length));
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
      try {
        recRef.current?.abort();
      } catch {
        /* already stopped */
      }
    };
  }, []);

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
