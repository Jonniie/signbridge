# SignBridge

A two-way sign language communication desk for hospitals, banks, and classrooms, powered by the Sign-Speak API.

A Deaf user signs to the camera and is understood in real-time text (with recognition confidence and timed segments) and spoken audio. Staff reply by typing, dictating, or selecting a phrase from the desk phrase bank, and a signing avatar signs the reply back with on-screen captions. Every exchange is recorded in a local session log that can be copied or exported as a `.txt` transcript.

> **Language note:** Sign-Speak IRIS 5 recognises American Sign Language (ASL) today. SignBridge is built as ASL-now with an architecture ready for Nigerian Sign Language (NSL) models as they become available.

## Features

- **Channel A — Signer (`Sign → text + speech`):** Mirrored webcam preview with framing guide and recording timer, video file upload, built-in demo clip (`slr_ios.mp4`), recognition confidence bar, timed segments, one-click text-to-speech, and caption copy.
- **Channel B — Officer (`Voice / text → sign`):** Reply editor with `Ctrl+Enter` submit, voice dictation, text-to-speech, tabbed quick-phrase bank (`Hospital`, `Bank`, `Classroom`), signing avatar playback defaulting to `0.75×` (adjustable `0.5×` / `0.75×` / `1×`), and locked on-screen captions.
- **Desk controls & session log:** Sticky status bar with `Female` / `Male` voice and avatar persona toggle, plus a reverse-chronological device-local session log with `.txt` export and clipboard copy.
- **Privacy:** Uploaded clips are deleted from Sign-Speak (`DELETE /v1/files/{id}`) once a job completes, fails, or is canceled. All API calls run through Next.js server routes so the API key never reaches the browser.

## Sign-Speak API integration

All four `/v1` directions are proxied through server-side Next.js routes:

| Direction | Endpoint | Model | Flow |
|---|---|---|---|
| Sign → text | `POST /v1/sign/translations` | `iris.5.glance` | Async job, polled via `GET /v1/sign/translations/{id}` |
| Text → avatar | `POST /v1/sign/generations` | `slg.3.md`, `default-female` / `default-male`, `720p` | Async job; completed job returns `output.url` |
| Speech → text | `POST /v1/audio/transcriptions` | `asr.1` | Async job |
| Text → speech | `POST /v1/audio/speech` | `tts.1`, `default-female` / `default-male` | Synchronous MP3 |
| Media upload | `POST /v1/files` | — | Multipart (`purpose` before `file`), polled until `ready`, deleted after job finishes |

Recorded and uploaded clips go through `/v1/files` (with an inline base64 fallback for small clips under 8 MB), while demo mode passes Sign-Speak's sample clip by URL.

## Run locally

```bash
npm install
cp .env.example .env.local
npm run dev
```

Set your Sign-Speak **Secret (servers)** key in `.env.local`:

```bash
SIGN_SPEAK_API_KEY=s8k_sk_...
```

Open `http://localhost:3000`. Use **Demo clip** (`A4`) to test the full translation pipeline without a camera.

## Deploy to Vercel

1. Import this repository in Vercel (Next.js is auto-detected).
2. Add `SIGN_SPEAK_API_KEY` under **Project Settings → Environment Variables**.
3. Deploy and verify with **Demo clip** (`A4`).
