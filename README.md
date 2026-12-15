# Read Me

Practice an ad read out loud. Paste a script or upload a `.txt` file, then read it in a teleprompter. In Chrome, the words follow your voice.

## Run locally

```bash
npm install
npm run dev
```

Open the URL Vite prints (usually http://localhost:5173) in **Chrome**.

## How to use

1. Paste a script, drop a `.txt` file, or load the sample.
2. Open the teleprompter.
3. Press **Start** and allow the microphone. Space does the same thing.
4. Read aloud. The amber word is the one you are saying, and the next five words are teal. It moves as you speak, before the sentence is finished, and the page scrolls smoothly to keep that line in view.
5. **Stop** pauses listening and keeps your place. **Start over** jumps back to the beginning.
6. Click a word if you need to move the marker yourself. Scrolling pauses auto-follow for a few seconds.

## Browser support

Voice follow uses the browser Web Speech API (`SpeechRecognition`), which works in Chrome. Other browsers still show the script. If speech recognition is missing, the page says so.

Chrome may send microphone audio to the browser vendor's speech service. This app has no account, backend, or API key.

Matching ignores case and punctuation, and it can resync when the recognizer skips ahead. It can still miss if the read paraphrases the script, if numerals are spoken a different way (`$19.99`, "second" versus "2nd"), or if a stretch of audio is badly misheard.
