# SignBridge

A two-way communication desk for hospitals, banks and classrooms, built for the
Sign-Speak IRIS 5 hackathon (submit 31 Dec 2026).

A Deaf user signs to the camera and is understood in text (with confidence and
timed segments) and speech. Staff reply by typing, dictating, or tapping a
quick phrase, and a signing avatar signs the reply back with captions on
screen. The session transcript exports as a visit summary / account note /
lecture record. Demo mode runs Sign-Speak's public sample clip end-to-end, so
anyone can test it without knowing how to sign.

Honesty note: IRIS 5 recognises ASL today. Nigerian Sign Language differs
(though ASL influence exists in Nigerian Deaf education), so SignBridge is
framed as ASL-now with an NSL-ready architecture — the same desk flow accepts
an NSL model when one is available. No recognition results are faked.

## How it uses the Sign-Speak API (all four /v1 directions)

All calls go through Next.js server routes; the secret key never reaches the
browser. Contract verified against https://docs.sign-speak.com/openapi.json.

| Direction | Endpoint | Model | Flow |
|---|---|---|---|
| Sign → text | `POST /v1/sign/translations` | `iris.5.glance` | Async job, poll `GET /v1/sign/translations/{id}` |
| Text → avatar | `POST /v1/sign/generations` | `slg.3.md`, avatar `default-female`, 720p | Async job, completed job carries `output.url` |
| Speech → text | `POST /v1/audio/transcriptions` | `asr.1` | Async job |
| Text → speech | `POST /v1/audio/speech` | `tts.1`, voice `default-female` | Synchronous MP3 |
| Media upload | `POST /v1/files` | — | Multipart, `purpose` (`input`) before `file`; poll until `ready`; `DELETE /v1/files/{id}` after translation (privacy) |

Webcam/uploaded clips are uploaded via `/v1/files` and referenced by
`file_id`, with an inline base64 `{data, mime_type}` fallback for small clips.
Demo mode passes the sample clip by `{url}`. Errors use the uniform
`{error:{type,code,message,param}}` envelope; 402 (credits), 422
(unsupported media), 429 (rate limit) and 401/403 (wrong key type) are mapped
to plain-language messages in the UI.

## Run locally

```bash
npm install
cp .env.example .env.local   # then put your secret key in .env.local
npm run dev                  # http://localhost:3000
```

`.env.local`:

```
SIGN_SPEAK_API_KEY=s8k_sk_...   # secret key from client.sign-speak.com
```

Use the **Secret (servers)** key type, not publishable. Never commit
`.env.local`.

First API sanity check (optional, before running the app):

```bash
curl https://api.sign-speak.com/v1/sign/translations \
  -H "Authorization: Bearer $SIGN_SPEAK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"iris.5.glance","input":{"url":"https://www.sign-speak.com/landing/signcaption-demo.mp4"},"response_format":"json"}'
# expect 202 + job id; then GET /v1/sign/translations/<id> until completed
```

## Deploy to Vercel (minutes)

1. Push this folder to a GitHub repo (`.env.local` is gitignored).
2. vercel.com → Add New Project → import the repo. Framework preset: Next.js
   (auto-detected). No build settings to change.
3. Project Settings → Environment Variables → add
   `SIGN_SPEAK_API_KEY` = your secret key (Production + Preview).
4. Deploy. Open the production URL and run **Demo mode** first — it needs no
   camera and proves the key, model and polling all work.
5. Then test a real 5-second webcam clip. Browser recordings are usually
   webm; if Sign-Speak returns 422 unsupported media, upload an MP4 (H.264)
   instead and note it — the UI already explains this.
6. Keep the deployment live through 5 Jan 2027 for judging, and watch credit
   in the portal (`GET /v1/usage`).

## Demo video script (3 minutes or less)

1. **0:00–0:20 Problem.** Deaf patient at a hospital desk, no interpreter,
   reduced to writing notes. One human sentence.
2. **0:20–1:20 Live loop.** Sign to camera (or demo mode) → text + confidence
   appear → "Speak this aloud". Officer dictates/types a reply → captions +
   avatar signs it back.
3. **1:20–1:50 Desk features.** Quick phrases, session transcript, export
   .txt as the visit summary.
4. **1:50–2:20 Architecture.** Four Sign-Speak endpoints, IRIS 5, server-side
   key, uploaded clips deleted after translation, demo mode for judges.
5. **2:20–2:45 Impact + honesty.** Interpreter scarcity in Nigeria; ASL now,
   NSL-ready architecture. Caption the video.

## Submission answers (draft)

- **Project name:** SignBridge
- **Short description:** Two-way communication desk that lets Deaf users sign
  to a camera and be understood — and lets hearing staff reply in sign — for
  hospitals, banks and classrooms without an interpreter present.
- **What problem does it solve, and who is it for?** Deaf patients, students
  and customers facing service desks with no interpreter, and the staff who
  want to help but cannot sign. Communication collapses to written notes or a
  relative interpreting; SignBridge restores a direct, dignified conversation
  and leaves an exportable transcript for records.
- **Which parts are new?** Everything was built during the submission period
  on the Sign-Speak API: the desk UI, webcam capture with framing guide,
  server-side job polling with queued/working/done states, quick phrases,
  transcript export, and demo mode using Sign-Speak's sample clip.
- **How is Sign-Speak integrated?** `POST /v1/sign/translations`
  (iris.5.glance) for sign→text with confidence and timed segments;
  `POST /v1/sign/generations` (slg.3.md) for avatar replies;
  `POST /v1/audio/transcriptions` (asr.1) for officer dictation;
  `POST /v1/audio/speech` (tts.1) to speak recognised signing aloud. Media
  goes through `POST /v1/files` (`purpose` before `file`, deleted after
  translation) with base64 fallback; all calls are proxied server-side so the
  secret key is never exposed.
- **Working prototype:** live Vercel URL (free for judges through 5 Jan
  2027). Demo mode works without a camera or signing ability.
- **Technical verification:** public repository link + live demo; API usage
  on the account matches the four endpoints above.
