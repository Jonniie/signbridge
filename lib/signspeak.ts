// Server-side Sign-Speak /v1 client. The API key never leaves the server.
// Contract verified against https://docs.sign-speak.com/openapi.json (30 Dec 2026):
// - Base https://api.sign-speak.com/v1, Authorization: Bearer <secret key>
// - Sign translation / generation / audio transcription are async jobs:
//   POST returns 202 {id, status: "queued"}; poll GET /<resource>/{id}
//   until status completed | failed | canceled (in_progress while working).
// - Completed translation/transcription: {text, confidence, segments:[{id,start,end,text}]}
// - Completed generation: {output: {file_id, url, expires_at, mime_type}, segments}
// - POST /files multipart: `purpose` part MUST precede `file`; purpose enum
//   is "input" | "fine_tune". File starts status "processing", poll
//   GET /files/{id} until "ready" (or "rejected"). DELETE /files/{id} removes it.
// - MediaInput is exactly one of {file_id} | {url} | {data, mime_type}.
// - POST /audio/speech is synchronous and returns MP3 bytes (audio/mpeg).
// - Errors: {error: {type, code, message, param}, request_id}

const BASE = "https://api.sign-speak.com/v1";

export type JobResource =
  | "sign/translations"
  | "sign/generations"
  | "audio/transcriptions";

export interface Segment {
  id?: string;
  start: number;
  end: number;
  text: string;
}

export interface JobResult {
  id: string;
  status: string;
  text?: string | null;
  confidence?: number | null;
  segments?: Segment[];
  output?: { file_id?: string; url?: string; mime_type?: string } | null;
  error?: { type?: string; code?: string; message?: string } | null;
  [key: string]: unknown;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function apiKey(): string {
  const key = process.env.SIGN_SPEAK_API_KEY;
  if (!key) {
    throw new ApiError(
      503,
      "Sign-Speak API key is not configured on the server. Set SIGN_SPEAK_API_KEY in .env.local (local) or in Vercel project settings, then redeploy.",
      "missing_api_key",
    );
  }
  return key;
}

function friendlyMessage(status: number, code: string | undefined, raw: string): string {
  if (status === 402 || code === "insufficient_credits")
    return "Out of Sign-Speak credit. Check usage in the Sign-Speak portal and top up, then try again.";
  if (status === 422 || code === "unsupported_media")
    return "That media format was not accepted. Try an MP4 video (H.264) or a different recording; some browser webm recordings are rejected.";
  if (status === 429)
    return "Rate limited by Sign-Speak. Wait a few seconds and try again.";
  if (status === 401 || status === 403)
    return "Sign-Speak rejected the API key. Make sure SIGN_SPEAK_API_KEY is the secret key (s8k_sk_...) from the portal, not a publishable or legacy key.";
  if (code === "file_not_ready")
    return "The uploaded file is still being processed. Try again in a few seconds.";
  if (status === 413)
    return "That file is too large. Record a shorter clip (5-20 seconds is ideal).";
  return raw || `Sign-Speak request failed (${status}).`;
}

async function parseError(res: Response): Promise<ApiError> {
  let code: string | undefined;
  let message = "";
  try {
    const body = (await res.clone().json()) as {
      error?: { code?: string; message?: string };
      message?: string;
    };
    code = body.error?.code;
    message = body.error?.message ?? body.message ?? "";
  } catch {
    message = await res.text().catch(() => "");
  }
  return new ApiError(res.status, friendlyMessage(res.status, code, message), code);
}

export async function ssFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${apiKey()}`);
  const signal = init.signal ?? AbortSignal.timeout(45_000);
  const res = await fetch(`${BASE}${path}`, { ...init, headers, cache: "no-store", signal });
  if (!res.ok) throw await parseError(res);
  return res;
}

export async function ssJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && typeof init.body === "string") headers.set("Content-Type", "application/json");
  const res = await ssFetch(path, { ...init, headers });
  return (await res.json()) as T;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Upload media via POST /files (purpose first), wait until ready, return file id. */
export async function uploadFile(file: File): Promise<string> {
  const form = new FormData();
  form.append("purpose", "input"); // MUST come before the file part
  form.append("file", file, file.name || "clip.webm");
  const created = await ssJson<{ id: string; status: string }>("/files", {
    method: "POST",
    body: form,
  });
  const id = created.id;
  if (created.status === "ready") return id;
  // Poll until ready (processing -> ready | rejected)
  for (let i = 0; i < 40; i++) {
    await sleep(1500);
    const f = await ssJson<{ id: string; status: string; error?: { message?: string } | null }>(
      `/files/${encodeURIComponent(id)}`,
    );
    if (f.status === "ready") return id;
    if (f.status === "rejected" || f.status === "failed") {
      throw new ApiError(
        422,
        f.error?.message ??
          "Sign-Speak rejected that media file. Try an MP4 (H.264) video; some webm recordings are not accepted.",
        "unsupported_media",
      );
    }
  }
  throw new ApiError(409, "Uploaded file is still processing. Please try again.", "file_not_ready");
}

export async function deleteFile(id: string): Promise<void> {
  try {
    await ssFetch(`/files/${encodeURIComponent(id)}`, { method: "DELETE" });
  } catch {
    // Best effort privacy cleanup; never fail the user flow on delete.
  }
}

export async function createJob(resource: JobResource, body: unknown): Promise<JobResult> {
  return ssJson<JobResult>(`/${resource}`, { method: "POST", body: JSON.stringify(body) });
}

export async function getJob(resource: JobResource, id: string): Promise<JobResult> {
  return ssJson<JobResult>(`/${resource}/${encodeURIComponent(id)}`);
}

/** Defensive normalisation in case the pre-GA surface shifts field names. */
export function normaliseJob(job: JobResult): JobResult {
  const j = job as Record<string, unknown>;
  const output =
    (j.output as JobResult["output"]) ??
    (j.video as JobResult["output"]) ??
    (typeof j.output_url === "string" ? { url: j.output_url as string } : null) ??
    (typeof j.video_url === "string" ? { url: j.video_url as string } : null);
  return {
    ...job,
    id: String(j.id ?? j.job_id ?? ""),
    status: String(j.status ?? "queued"),
    text: (j.text as string | null) ?? (j.transcript as string | null) ?? null,
    confidence: (j.confidence as number | null) ?? null,
    segments: Array.isArray(j.segments) ? (j.segments as Segment[]) : [],
    output,
  };
}

export function shouldFallbackToInline(err: unknown, fileSize: number): boolean {
  if (fileSize > 8 * 1024 * 1024) return false;
  if (err instanceof ApiError) {
    // Do not retry inline for auth, billing, rate-limit, or server config errors.
    if ([401, 402, 403, 413, 429, 503].includes(err.status)) return false;
  }
  return true;
}

export function errorResponse(err: unknown): Response {
  if (err instanceof ApiError) {
    return Response.json(
      { error: { message: err.message, code: err.code ?? "error" } },
      { status: err.status },
    );
  }
  return Response.json(
    { error: { message: err instanceof Error ? err.message : "Unexpected server error.", code: "error" } },
    { status: 500 },
  );
}
