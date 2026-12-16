import { useMemo, useRef, useState } from 'react';
import { tokenize, wordNorms } from './align.ts';
import { Prompter } from './Prompter.tsx';
import { SAMPLE_SCRIPT } from './sample.ts';
import { speechRecognitionSupported } from './useSpeechFollow.ts';

export function App() {
  const supported = speechRecognitionSupported();
  const [draft, setDraft] = useState('');
  const [script, setScript] = useState<string | null>(null);

  if (script !== null) {
    return <Prompter script={script} onNewScript={() => setScript(null)} />;
  }

  return (
    <Setup
      draft={draft}
      supported={supported}
      onDraft={setDraft}
      onOpen={() => setScript(draft)}
    />
  );
}

function Setup({
  draft,
  supported,
  onDraft,
  onOpen,
}: {
  draft: string;
  supported: boolean;
  onDraft: (value: string) => void;
  onOpen: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [fileNote, setFileNote] = useState<string | null>(null);
  const words = useMemo(() => wordNorms(tokenize(draft)).length, [draft]);

  function loadFile(file: File | undefined) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.txt')) {
      setFileNote('Upload a .txt file.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? '');
      if (!text.trim()) {
        setFileNote('That file is empty.');
        return;
      }
      setFileNote(null);
      onDraft(text);
    };
    reader.onerror = () => setFileNote('Could not read that file.');
    reader.readAsText(file);
  }

  return (
    <main className="setup">
      <div className="setup-inner">
        <p className="eyebrow">Practice</p>
        <h1>Read Me</h1>
        <p className="lede">
          Paste a script or upload a text file. Then read it aloud in the teleprompter. In Chrome,
          the words follow your voice.
        </p>

        <div
          className={over ? 'composer over' : 'composer'}
          onDragOver={(event) => {
            event.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(event) => {
            event.preventDefault();
            setOver(false);
            loadFile(event.dataTransfer.files[0]);
          }}
        >
          <label className="field-label" htmlFor="script">
            Script
          </label>
          <textarea
            id="script"
            value={draft}
            spellCheck={false}
            placeholder="Paste your script…"
            onChange={(event) => {
              setFileNote(null);
              onDraft(event.target.value);
            }}
          />
          <p className="meta">{wordLabel(words)}</p>
        </div>

        <div className="row">
          <button type="button" className="primary" disabled={words === 0} onClick={onOpen}>
            Open teleprompter
          </button>
          <button type="button" className="text" onClick={() => fileRef.current?.click()}>
            Upload .txt
          </button>
          <button
            type="button"
            className="text"
            onClick={() => {
              setFileNote(null);
              onDraft(SAMPLE_SCRIPT);
            }}
          >
            Use sample
          </button>
          <input
            ref={fileRef}
            className="file"
            type="file"
            accept=".txt,text/plain"
            aria-label="Upload a text file"
            onChange={(event) => {
              loadFile(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
        </div>

        {fileNote ? (
          <p className="note" role="status">
            {fileNote}
          </p>
        ) : null}
        {supported ? null : (
          <p className="note" role="status">
            This browser doesn't have speech recognition. Use Chrome to follow along by voice.
          </p>
        )}
      </div>
    </main>
  );
}

function wordLabel(words: number): string {
  if (words === 0) return 'No words yet';
  if (words === 1) return '1 word';
  return `${words} words`;
}
