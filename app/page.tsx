"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const DEMO_CLIP_URL = "https://www.sign-speak.com/landing/signcaption-demo.mp4";

type Phase = "idle" | "queued" | "working" | "done" | "error";
type Persona = "default-female" | "default-male";
type PhraseCategory = keyof typeof QUICK_PHRASES;

interface Segment { start: number; end: number; text: string }
interface Entry { id?: string; who: "Signer" | "Officer"; text: string; at: string }
interface ClipState { blob?: Blob; url: string; name: string; isObjectUrl?: boolean; isDemo?: boolean }

const QUICK_PHRASES = {
  Hospital: [
    "Hello, how can I help you today?",
    "Please show me your hospital card.",
    "Where does it hurt?",
    "The doctor will see you in ten minutes.",
    "Take this medicine twice a day after food.",
  ],
  Bank: [
    "Hello, how can I help you today?",
    "Please show me a valid ID.",
    "Your account has been updated.",
    "Please sign here.",
    "Is there anything else I can do for you?",
  ],
  Classroom: [
    "Good morning, please take your seat.",
    "Do you have a question?",
    "Please open your notebook.",
    "We will take a short break now.",
    "Well done, that is correct.",
  ],
} as const;

const PHRASE_CATEGORIES = Object.keys(QUICK_PHRASES) as PhraseCategory[];

const WORKING_LABEL: Record<"translate" | "generate" | "transcribe", string> = {
  translate: "Working — IRIS 5 is reading the signing…",
  generate: "Working — generating signing avatar…",
  transcribe: "Working — transcribing your voice…",
};

async function apiError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: string } };
    return body.error?.message ?? `Request failed (${res.status}).`;
  } catch {
    return `Request failed (${res.status}).`;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60).toString().padStart(2, "0");
  const s = (sec % 60).toString().padStart(2, "0");
  return `${m}:${s}`;
}

// Inline SVG icons (no emoji icons)
const Icon = ({ d, size = 20 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const ICONS = {
  hand: "M18 11V6.5a1.5 1.5 0 0 0-3 0V11m0-5.5v-2a1.5 1.5 0 0 0-3 0V11m0-7.5a1.5 1.5 0 0 0-3 0V12m6-1a1.5 1.5 0 0 1 3 0v3c0 3.5-2.5 7-7 7s-6-2-7.5-5L2.6 12c-.4-.9.8-1.7 1.5-1L6 13V6.5a1.5 1.5 0 0 1 3 0",
  camera: "M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  play: "M6 4l14 8-14 8z",
  mic: "M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z M19 10v1a7 7 0 0 1-14 0v-1 M12 18v4",
  volume: "M11 5L6 9H2v6h4l5 4z M15.5 8.5a5 5 0 0 1 0 7 M18.5 5.5a9.4 9.4 0 0 1 0 13",
  stop: "M6 6h12v12H6z",
  check: "M20 6L9 17l-5-5",
  copy: "M9 9h11v11H9z M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1",
  close: "M18 6L6 18 M6 6l12 12",
  download: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M7 10l5 5 5-5 M12 15V3",
  spark: "M12 3v3 M12 18v3 M3 12h3 M18 12h3 M5.6 5.6l2.1 2.1 M16.3 16.3l2.1 2.1 M18.4 5.6l-2.1 2.1 M7.7 16.3l-2.1 2.1",
};

function Progress({ phase }: { phase: Phase }) {
  if (phase === "idle" || phase === "error") return null;
  const steps = ["Queued", "Working", "Done"];
  const idx = phase === "queued" ? 0 : phase === "working" ? 1 : 2;
  return (
    <div className="meter" aria-hidden="true">
      {steps.map((label, i) => (
        <span key={label} className={`seg ${i === idx && phase !== "done" ? "on" : ""} ${i < idx || phase === "done" ? "done" : ""}`}>
          <span>{label}</span>
          <span>{i < idx || phase === "done" ? "✓" : `0${i + 1}`}</span>
        </span>
      ))}
    </div>
  );
}

export default function Home() {
  const mountedRef = useRef(true);

  // Signer side
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const clipUrlRef = useRef<string | null>(null);

  const [cameraOn, setCameraOn] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [clip, setClip] = useState<ClipState | null>(null);
  const [signPhase, setSignPhase] = useState<Phase>("idle");
  const [signStatus, setSignStatus] = useState("");
  const [signText, setSignText] = useState("");
  const [confidence, setConfidence] = useState<number | null>(null);
  const [segments, setSegments] = useState<Segment[]>([]);

  // Officer side
  const avatarVideoRef = useRef<HTMLVideoElement>(null);
  const [avatarSpeed, setAvatarSpeed] = useState<number>(0.75);
  const [reply, setReply] = useState("");
  const [avatarUrl, setAvatarUrl] = useState("");
  const [avatarCaption, setAvatarCaption] = useState("");
  const [replyPhase, setReplyPhase] = useState<Phase>("idle");
  const [replyStatus, setReplyStatus] = useState("");
  const [voiceRecording, setVoiceRecording] = useState(false);
  const voiceRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);

  // Shared desk controls
  const [persona, setPersona] = useState<Persona>("default-female");
  const [phraseTab, setPhraseTab] = useState<PhraseCategory>("Hospital");
  const [speakingSide, setSpeakingSide] = useState<"signer" | "officer" | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const [copiedTarget, setCopiedTarget] = useState<"caption" | "log" | null>(null);

  // Transcript
  const [entries, setEntries] = useState<Entry[]>([]);

  const replaceClip = useCallback((next: ClipState | null) => {
    if (clipUrlRef.current) {
      URL.revokeObjectURL(clipUrlRef.current);
      clipUrlRef.current = null;
    }
    if (next?.isObjectUrl) {
      clipUrlRef.current = next.url;
    }
    setClip(next);
  }, []);

  const stopAudio = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setSpeakingSide(null);
  }, []);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraOn(false);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    try {
      const saved = localStorage.getItem("signbridge-transcript");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const valid = parsed.filter(
            (e): e is Entry =>
              e && typeof e === "object" && (e.who === "Signer" || e.who === "Officer") && typeof e.text === "string" && typeof e.at === "string",
          );
          setEntries(valid);
        }
      }
    } catch { /* ignore */ }
    return () => {
      mountedRef.current = false;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      voiceStreamRef.current?.getTracks().forEach((t) => t.stop());
      if (clipUrlRef.current) URL.revokeObjectURL(clipUrlRef.current);
      if (audioRef.current) audioRef.current.pause();
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    };
  }, []);

  useEffect(() => {
    if (!recording) {
      setRecSeconds(0);
      return;
    }
    const id = window.setInterval(() => setRecSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [recording]);

  const addEntry = useCallback((who: Entry["who"], text: string) => {
    if (!text.trim()) return;
    setEntries((prev) => {
      const next = [
        ...prev,
        { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, who, text: text.trim(), at: new Date().toLocaleTimeString() },
      ];
      try { localStorage.setItem("signbridge-transcript", JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }, []);

  async function pollJob(
    kind: "translate" | "generate" | "transcribe",
    jobId: string,
    fileId: string | undefined,
    setPhase: (p: Phase) => void,
    setStatus: (s: string) => void,
  ): Promise<{ text?: string | null; confidence?: number | null; segments?: Segment[]; output?: { url?: string } | null }> {
    setPhase("queued");
    setStatus("Queued with Sign-Speak…");
    for (let i = 0; i < 90; i++) {
      await sleep(2000);
      if (!mountedRef.current) throw new Error("Cancelled.");
      const qs = new URLSearchParams({ kind, id: jobId });
      if (fileId) qs.set("fileId", fileId);
      const res = await fetch(`/api/job?${qs.toString()}`);
      if (!res.ok) throw new Error(await apiError(res));
      const job = (await res.json()) as {
        status: string; text?: string | null; confidence?: number | null;
        segments?: Segment[]; output?: { url?: string } | null;
        error?: { message?: string } | null;
      };
      if (!mountedRef.current) throw new Error("Cancelled.");
      if (job.status === "completed") {
        setPhase("done");
        setStatus("Done.");
        try { navigator.vibrate?.(60); } catch { /* ignore */ }
        return job;
      }
      if (job.status === "failed" || job.status === "canceled") {
        throw new Error(job.error?.message ?? "The Sign-Speak job failed. Please try again.");
      }
      if (job.status === "in_progress") {
        setPhase("working");
        setStatus(WORKING_LABEL[kind]);
      } else {
        setPhase("queued");
        setStatus("Queued with Sign-Speak…");
      }
    }
    throw new Error("Timed out waiting for Sign-Speak. The job may still finish; try again in a moment.");
  }

  // ---- Camera / recording ----
  async function startCamera() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      setCameraOn(true);
      setSignStatus("Camera on. Frame your head, shoulders and both hands inside the dashed guide, then record.");
      setSignPhase("idle");
    } catch {
      setSignPhase("error");
      setSignStatus("Camera access was blocked. Allow camera permission, or upload a video file / use demo mode instead.");
    }
  }

  function startRecording() {
    const stream = streamRef.current;
    if (!stream) return;
    chunksRef.current = [];
    const mime = ["video/webm;codecs=vp9", "video/webm", "video/mp4"].find((m) =>
      typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m),
    );
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    rec.ondataavailable = (e) => { if (e.data.size) chunksRef.current.push(e.data); };
    rec.onstop = () => {
      const type = rec.mimeType || "video/webm";
      const blob = new Blob(chunksRef.current, { type });
      const ext = type.includes("mp4") ? "mp4" : "webm";
      replaceClip({ blob, url: URL.createObjectURL(blob), name: `signing.${ext}`, isObjectUrl: true });
      setRecording(false);
      stopCamera();
      setSignStatus("Clip recorded. Press “Translate signing” to send it to IRIS 5.");
    };
    recorderRef.current = rec;
    rec.start();
    setRecording(true);
    setSignStatus("Recording… sign one or two sentences, then stop.");
  }

  function stopRecording() { recorderRef.current?.stop(); }

  function onUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (cameraOn) stopCamera();
    replaceClip({ blob: file, url: URL.createObjectURL(file), name: file.name, isObjectUrl: true });
    setSignStatus(`Selected ${file.name}. Press “Translate signing”.`);
    setSignPhase("idle");
  }

  async function translate(useDemo: boolean) {
    setSignText(""); setConfidence(null); setSegments([]);
    try {
      let res: Response;
      if (useDemo) {
        if (cameraOn) stopCamera();
        replaceClip({ url: DEMO_CLIP_URL, name: "signcaption-demo.mp4", isDemo: true });
        setSignPhase("queued"); setSignStatus("Sending Sign-Speak's sample signing clip to IRIS 5…");
        res = await fetch("/api/translate", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: DEMO_CLIP_URL }),
        });
      } else {
        if (!clip || (!clip.blob && !clip.isDemo)) {
          setSignPhase("error");
          setSignStatus("Record a clip or upload a video first — or use demo mode.");
          return;
        }
        if (clip.isDemo) {
          setSignPhase("queued"); setSignStatus("Sending Sign-Speak's sample signing clip to IRIS 5…");
          res = await fetch("/api/translate", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url: clip.url }),
          });
        } else {
          setSignPhase("queued"); setSignStatus("Uploading clip securely…");
          const form = new FormData();
          form.append("file", clip.blob!, clip.name);
          res = await fetch("/api/translate", { method: "POST", body: form });
        }
      }
      if (!res.ok) throw new Error(await apiError(res));
      const { jobId, fileId } = (await res.json()) as { jobId: string; fileId?: string };
      const job = await pollJob("translate", jobId, fileId, setSignPhase, setSignStatus);
      const text = (job.text ?? "").trim();
      setSignText(text || "(No signing recognised — try again with better light and your full upper body in frame.)");
      setConfidence(typeof job.confidence === "number" ? job.confidence : null);
      setSegments(job.segments ?? []);
      if (text) addEntry("Signer", text);
    } catch (err) {
      if (!mountedRef.current) return;
      setSignPhase("error");
      setSignStatus(err instanceof Error ? err.message : "Translation failed.");
    }
  }

  async function speak(text: string, side: "signer" | "officer") {
    if (speakingSide === side) {
      stopAudio();
      return;
    }
    if (!text.trim()) return;
    stopAudio();
    setSpeakingSide(side);
    try {
      const res = await fetch("/api/speak", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, voice: persona }),
      });
      if (!res.ok) throw new Error(await apiError(res));
      const blob = await res.blob();
      if (!mountedRef.current) return;
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => stopAudio();
      audio.onerror = () => {
        stopAudio();
        if (side === "signer") { setSignPhase("error"); setSignStatus("Could not play speech audio."); }
        else { setReplyPhase("error"); setReplyStatus("Could not play speech audio."); }
      };
      await audio.play();
    } catch (err) {
      stopAudio();
      if (!mountedRef.current) return;
      const msg = err instanceof Error ? err.message : "Speech failed.";
      if (side === "signer") { setSignPhase("error"); setSignStatus(msg); }
      else { setReplyPhase("error"); setReplyStatus(msg); }
    }
  }

  // ---- Officer reply ----
  async function signReply() {
    const text = reply.trim();
    if (!text) { setReplyPhase("error"); setReplyStatus("Type a reply or pick a quick phrase first."); return; }
    setAvatarUrl("");
    setAvatarCaption("");
    try {
      setReplyPhase("queued"); setReplyStatus("Sending reply to the signing avatar…");
      const res = await fetch("/api/generate", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, avatar: persona }),
      });
      if (!res.ok) throw new Error(await apiError(res));
      const { jobId } = (await res.json()) as { jobId: string };
      const job = await pollJob("generate", jobId, undefined, setReplyPhase, setReplyStatus);
      const url = job.output?.url;
      if (!url) throw new Error("Avatar video was not returned. Please try again.");
      setAvatarUrl(url);
      setAvatarCaption(text);
      addEntry("Officer", text);
    } catch (err) {
      if (!mountedRef.current) return;
      setReplyPhase("error");
      setReplyStatus(err instanceof Error ? err.message : "Avatar generation failed.");
    }
  }

  async function toggleVoice() {
    if (voiceRecording) { voiceRecorderRef.current?.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      voiceStreamRef.current = stream;
      voiceChunksRef.current = [];
      const rec = new MediaRecorder(stream);
      rec.ondataavailable = (e) => { if (e.data.size) voiceChunksRef.current.push(e.data); };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        voiceStreamRef.current = null;
        setVoiceRecording(false);
        const type = rec.mimeType || "audio/webm";
        const blob = new Blob(voiceChunksRef.current, { type });
        try {
          setReplyPhase("queued"); setReplyStatus("Transcribing your voice…");
          const form = new FormData();
          form.append("file", blob, type.includes("mp4") ? "voice.m4a" : "voice.webm");
          const res = await fetch("/api/transcribe", { method: "POST", body: form });
          if (!res.ok) throw new Error(await apiError(res));
          const { jobId, fileId } = (await res.json()) as { jobId: string; fileId?: string };
          const job = await pollJob("transcribe", jobId, fileId, setReplyPhase, setReplyStatus);
          const text = (job.text ?? "").trim();
          if (text) { setReply(text); setReplyStatus("Heard you. Check the text, then press “Sign this reply”."); }
          else { setReplyPhase("error"); setReplyStatus("No speech recognised. Try again closer to the microphone."); }
        } catch (err) {
          if (!mountedRef.current) return;
          setReplyPhase("error");
          setReplyStatus(err instanceof Error ? err.message : "Transcription failed.");
        }
      };
      voiceRecorderRef.current = rec;
      rec.start();
      setVoiceRecording(true);
      setReplyStatus("Listening… speak, then press stop.");
    } catch {
      setReplyPhase("error");
      setReplyStatus("Microphone access was blocked. Type the reply instead.");
    }
  }

  async function copyText(text: string, target: "caption" | "log") {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTarget(target);
      window.setTimeout(() => setCopiedTarget((cur) => (cur === target ? null : cur)), 1800);
    } catch { /* ignore */ }
  }

  function formatTranscript(): string {
    return [
      "SignBridge session transcript",
      `Exported ${new Date().toLocaleString()}`,
      "",
      ...entries.map((e) => `[${e.at}] ${e.who}: ${e.text}`),
    ].join("\n");
  }

  function exportTranscript() {
    const blob = new Blob([formatTranscript()], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "signbridge-transcript.txt";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  useEffect(() => {
    if (cameraOn && videoRef.current && streamRef.current && videoRef.current.srcObject !== streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.play().catch(() => undefined);
    }
  }, [cameraOn]);

  useEffect(() => {
    const el = avatarVideoRef.current;
    if (!el) return;
    el.defaultPlaybackRate = avatarSpeed;
    el.playbackRate = avatarSpeed;
  }, [avatarSpeed, avatarUrl]);

  const busy = signPhase === "queued" || signPhase === "working";
  const replyBusy = replyPhase === "queued" || replyPhase === "working";
  const activePhrases = QUICK_PHRASES[phraseTab];

  return (
    <main className="booth">
      <div className="strip">
        <span className="live">Desk open</span>
        <span>Two-way interpretation</span>
        <span>ASL → EN · EN → ASL</span>
        <span className="spacer" />
        <div className="persona" role="group" aria-label="Voice and avatar persona">
          <span className="persona-label">Voice / Avatar</span>
          <button
            type="button"
            className={`pill ${persona === "default-female" ? "active" : ""}`}
            aria-pressed={persona === "default-female"}
            onClick={() => setPersona("default-female")}
          >
            Female
          </button>
          <button
            type="button"
            className={`pill ${persona === "default-male" ? "active" : ""}`}
            aria-pressed={persona === "default-male"}
            onClick={() => setPersona("default-male")}
          >
            Male
          </button>
        </div>
        <span>Sign-Speak IRIS 5</span>
        <span>Unit SB-01</span>
      </div>

      <header className="mast">
        <h1 className="wordmark">
          Sign<span className="dash">—</span>Bridge
          <span className="thin">both sides, understood</span>
        </h1>
        <div className="mast-side">
          <p>
            A communication desk for hospitals, banks and classrooms. <strong>The signer signs;
            the booth captions and speaks. Staff reply; the avatar signs back.</strong> No
            interpreter needs to be in the room. ASL today, architecture ready for Nigerian Sign
            Language models.
          </p>
          <div className="spec" aria-hidden="true">
            <div><span>Channel A</span><span>Sign → text + speech</span></div>
            <div><span>Channel B</span><span>Voice / text → sign</span></div>
            <div><span>Privacy</span><span>Clips deleted after use</span></div>
            <div><span>No signer?</span><span>Demo clip built in</span></div>
          </div>
        </div>
      </header>

      <div className="desk">
        <section className="bay a" aria-labelledby="signer-h">
          <div className="bay-head">
            <span className="chan">CH·A</span>
            <h2 id="signer-h">Signer</h2>
            <span className="dir">Sign → caption</span>
          </div>
          <p className="sub">Good light, landscape, head, shoulders and both hands in frame. One or two sentences per clip works best.</p>

          <div className="monitor">
            <span className={`tag ${recording ? "rec" : ""}`}>
              {recording
                ? `● REC ${formatDuration(recSeconds)}`
                : cameraOn
                  ? "CAM A — live"
                  : clip?.isDemo
                    ? "CAM A — demo clip"
                    : clip
                      ? `CAM A — ${clip.name}`
                      : "CAM A — standby"}
            </span>
            {clip && !cameraOn ? (
              <video key={clip.url} src={clip.url} controls playsInline aria-label="Signing video clip" />
            ) : cameraOn ? (
              <>
                <video ref={videoRef} className="mirror" muted playsInline aria-label="Camera preview" />
                <div className="guide" aria-hidden="true" />
                <div className="guide-label">HEAD · SHOULDERS · BOTH HANDS INSIDE THE FRAME</div>
              </>
            ) : (
              <div className="placeholder">
                <Icon d={ICONS.camera} size={36} />
                <span className="big">Camera off</span>
                <p>Start the camera, load a signing video, or run the demo clip — no signing needed to test the desk.</p>
              </div>
            )}
            <div className="scan" aria-hidden="true" />
          </div>

          <div className="keys">
            {!cameraOn && (
              <button type="button" className="key" onClick={startCamera} disabled={busy}>
                <span className="k">A1</span><Icon d={ICONS.camera} /> Start camera
              </button>
            )}
            {cameraOn && !recording && (
              <>
                <button type="button" className="key primary" onClick={startRecording}>
                  <span className="k">A1</span><Icon d={ICONS.hand} /> Record signing
                </button>
                <button type="button" className="key" onClick={() => { stopCamera(); setSignStatus("Camera closed."); }}>
                  <Icon d={ICONS.close} size={17} /> Close camera
                </button>
              </>
            )}
            {recording && (
              <button type="button" className="key primary" onClick={stopRecording}>
                <span className="k">■</span> Stop ({formatDuration(recSeconds)})
              </button>
            )}
            <label className={`key ${recording ? "disabled" : ""}`}>
              <span className="k">A2</span> Load video file
              <input type="file" accept="video/*" onChange={onUpload} disabled={recording} aria-label="Upload a signing video" />
            </label>
          </div>
          <div className="keys">
            <button type="button" className="key paper" onClick={() => translate(false)} disabled={busy || recording || !clip}>
              <span className="k">A3</span><Icon d={ICONS.spark} /> Translate signing
            </button>
            <button type="button" className="key" onClick={() => translate(true)} disabled={busy || recording}>
              <span className="k">A4</span><Icon d={ICONS.play} /> Demo clip
            </button>
          </div>

          <Progress phase={signPhase} />

          {signStatus && (
            <div className={`statusline ${signPhase === "error" ? "error" : ""}`} role="status" aria-live="polite">
              {busy && <span className="spin" aria-hidden="true" />}
              <span>{signStatus}</span>
            </div>
          )}

          {signText && (
            <div className="caption-out" aria-live="polite">
              <div className="cap-label"><span>Caption — signer</span><span>IRIS 5 · iris.5.glance</span></div>
              <p className="cap-text">{signText}</p>
              {confidence !== null && (
                <div className="conf">
                  <div className="conf-label"><span>Recognition confidence</span><span>{Math.round(confidence * 100)}%</span></div>
                  <div className="track" role="img" aria-label={`Confidence ${Math.round(confidence * 100)} percent`}>
                    <div className="fill" style={{ width: `${Math.round(confidence * 100)}%` }} />
                  </div>
                </div>
              )}
              {segments.length > 0 && (
                <ul className="segments">
                  {segments.map((s, i) => (
                    <li key={i}><span className="t">{s.start.toFixed(1)}–{s.end.toFixed(1)}s</span>{s.text}</li>
                  ))}
                </ul>
              )}
              <p className="privacy">CLIP DELETED FROM SIGN-SPEAK AFTER TRANSLATION.</p>
              <div className="keys">
                <button type="button" className="key" onClick={() => speak(signText, "signer")}>
                  <span className="k">A5</span>
                  <Icon d={speakingSide === "signer" ? ICONS.stop : ICONS.volume} />
                  {speakingSide === "signer" ? "Stop audio" : "Speak aloud"}
                </button>
                <button type="button" className="key" onClick={() => copyText(signText, "caption")}>
                  <Icon d={copiedTarget === "caption" ? ICONS.check : ICONS.copy} size={17} />
                  {copiedTarget === "caption" ? "Copied" : "Copy caption"}
                </button>
              </div>
            </div>
          )}
        </section>

        <section className="bay b" aria-labelledby="officer-h">
          <div className="bay-head">
            <span className="chan">CH·B</span>
            <h2 id="officer-h">Officer</h2>
            <span className="dir">Reply → sign</span>
          </div>
          <p className="sub">Type, dictate, or load a phrase from the bank below. The avatar signs the reply; the caption stays on screen.</p>

          <div className="monitor">
            <span className="tag">{avatarUrl ? `AVATAR — signing (${avatarSpeed}×)` : "AVATAR — standby"}</span>
            <div className="speed-bar" role="group" aria-label="Avatar playback speed">
              {[0.5, 0.75, 1].map((rate) => (
                <button
                  key={rate}
                  type="button"
                  className={`speed-btn ${avatarSpeed === rate ? "active" : ""}`}
                  aria-pressed={avatarSpeed === rate}
                  onClick={() => setAvatarSpeed(rate)}
                >
                  {rate}×
                </button>
              ))}
            </div>
            {avatarUrl ? (
              <video
                ref={avatarVideoRef}
                key={avatarUrl}
                src={avatarUrl}
                controls
                autoPlay
                playsInline
                onLoadedMetadata={(e) => {
                  e.currentTarget.defaultPlaybackRate = avatarSpeed;
                  e.currentTarget.playbackRate = avatarSpeed;
                }}
                onPlay={(e) => {
                  if (e.currentTarget.playbackRate !== avatarSpeed) {
                    e.currentTarget.playbackRate = avatarSpeed;
                  }
                }}
                aria-label="Signing avatar reply"
              />
            ) : (
              <div className="placeholder">
                <Icon d={ICONS.hand} size={36} />
                <span className="big">Avatar standing by</span>
                <p>Your reply will be signed here, with captions underneath for anyone reading along.</p>
              </div>
            )}
            <div className="scan" aria-hidden="true" />
          </div>
          {avatarCaption && avatarUrl && <div className="avatar-cap" aria-live="polite">{avatarCaption}</div>}

          <div className="reply-bar">
            <label className="reply-label" htmlFor="reply-box">Reply text — EN</label>
            <div className="reply-meta">
              <span>{reply.length} / 1000 · Ctrl+Enter</span>
              {reply.length > 0 && (
                <button type="button" className="text-btn" onClick={() => setReply("")}>Clear</button>
              )}
            </div>
          </div>
          <textarea
            id="reply-box"
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !replyBusy && reply.trim()) {
                e.preventDefault();
                void signReply();
              }
            }}
            placeholder="Type what you want to say…"
            maxLength={1000}
          />
          <div className="keys">
            <button type="button" className="key primary" onClick={signReply} disabled={replyBusy || !reply.trim()}>
              <span className="k">B1</span><Icon d={ICONS.hand} /> Sign this reply
            </button>
            <button type="button" className={`key ${voiceRecording ? "primary" : ""}`} onClick={toggleVoice} disabled={replyBusy && !voiceRecording}>
              <span className="k">B2</span><Icon d={voiceRecording ? ICONS.stop : ICONS.mic} /> {voiceRecording ? "Stop dictating" : "Dictate"}
            </button>
            <button type="button" className="key" onClick={() => speak(reply, "officer")} disabled={!reply.trim() && speakingSide !== "officer"}>
              <span className="k">B3</span>
              <Icon d={speakingSide === "officer" ? ICONS.stop : ICONS.volume} />
              {speakingSide === "officer" ? "Stop audio" : "Speak reply"}
            </button>
          </div>

          <Progress phase={replyPhase} />

          {replyStatus && (
            <div className={`statusline ${replyPhase === "error" ? "error" : ""}`} role="status" aria-live="polite">
              {replyBusy && <span className="spin" aria-hidden="true" />}
              <span>{replyStatus}</span>
            </div>
          )}

          <div className="phrase-bank" aria-label="Quick phrases">
            <div className="bank-head">
              <span>Phrase bank</span>
              <div className="bank-tabs" role="tablist" aria-label="Desk context">
                {PHRASE_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    role="tab"
                    aria-selected={phraseTab === cat}
                    className={`bank-tab ${phraseTab === cat ? "active" : ""}`}
                    onClick={() => setPhraseTab(cat)}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>
            <div className="phrase-list" role="tabpanel">
              {activePhrases.map((p, i) => (
                <button key={p} type="button" className="phrase" aria-pressed={reply === p} onClick={() => setReply(p)}>
                  <span className="n">{phraseTab.slice(0, 1)}{i + 1}</span>
                  <span>{p}</span>
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>

      <section className="log" aria-labelledby="transcript-h">
        <div className="log-head">
          <h2 id="transcript-h">Session log</h2>
          <span className="mono">{entries.length} {entries.length === 1 ? "entry" : "entries"} · stored on this device</span>
        </div>
        <p className="sub">Every exchange, newest first. Export it as a visit summary, account note or lecture record.</p>
        {entries.length === 0 ? (
          <p className="log-empty">— NO ENTRIES YET · TRANSLATED SIGNING AND SIGNED REPLIES WILL LOG HERE —</p>
        ) : (
          <div className="log-rows">
            {[...entries].reverse().map((e, i) => (
              <div key={e.id ?? i} className={`log-row ${e.who === "Signer" ? "a" : "b"}`}>
                <span className="who">{e.who === "Signer" ? "CH·A Signer" : "CH·B Officer"}</span>
                <span className="when">{e.at}</span>
                <span className="what">{e.text}</span>
              </div>
            ))}
          </div>
        )}
        <div className="keys">
          <button type="button" className="key" onClick={exportTranscript} disabled={entries.length === 0}>
            <span className="k">LOG</span><Icon d={ICONS.download} size={17} /> Export transcript (.txt)
          </button>
          <button type="button" className="key" onClick={() => copyText(formatTranscript(), "log")} disabled={entries.length === 0}>
            <Icon d={copiedTarget === "log" ? ICONS.check : ICONS.copy} size={17} />
            {copiedTarget === "log" ? "Copied log" : "Copy log"}
          </button>
          <button
            type="button"
            className="key"
            onClick={() => { setEntries([]); try { localStorage.removeItem("signbridge-transcript"); } catch { /* ignore */ } }}
            disabled={entries.length === 0}
          >
            Clear log
          </button>
        </div>
      </section>

      <footer>
        <p>
          SignBridge runs all four Sign-Speak /v1 directions — sign translation (IRIS 5,
          iris.5.glance), sign generation (slg.3.md avatar), speech transcription (asr.1) and
          text-to-speech (tts.1) — through server-side routes, so the API key never reaches the
          browser. Recognition is ASL today; the desk is built so an NSL model drops into the
          same flow.
        </p>
        <p className="mono">
          SB-01 · Interpretation desk<br />
          Hospitals / Banks / Classrooms<br />
          Built for the Sign-Speak IRIS 5 hackathon
        </p>
      </footer>
    </main>
  );
}
