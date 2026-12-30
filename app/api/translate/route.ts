import { createJob, errorResponse, normaliseJob, shouldFallbackToInline, uploadFile } from "@/lib/signspeak";

export const runtime = "nodejs";
export const maxDuration = 60;

// POST /api/translate
// - multipart/form-data with `file` (webcam recording or uploaded video), or
// - JSON { url } (demo mode: Sign-Speak's public sample clip)
// Returns { jobId, fileId? } — client polls /api/job.
export async function POST(req: Request) {
  try {
    const contentType = req.headers.get("content-type") ?? "";
    let input: { file_id: string } | { url: string };
    let fileId: string | undefined;

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File) || file.size === 0) {
        return Response.json({ error: { message: "No video file received." } }, { status: 400 });
      }
      try {
        fileId = await uploadFile(file);
        input = { file_id: fileId };
      } catch (err) {
        // Fallback for small clips: inline base64 {data, mime_type}
        if (!shouldFallbackToInline(err, file.size)) throw err;
        const buf = Buffer.from(await file.arrayBuffer());
        const job = await createJob("sign/translations", {
          model: "iris.5.glance",
          input: { data: buf.toString("base64"), mime_type: file.type || "video/webm" },
          response_format: "json",
        });
        return Response.json({ jobId: normaliseJob(job).id });
      }
    } else {
      const body = (await req.json().catch(() => ({}))) as { url?: string };
      let parsedUrl: URL | null = null;
      try {
        if (body.url) parsedUrl = new URL(body.url);
      } catch {
        parsedUrl = null;
      }
      if (!parsedUrl || parsedUrl.protocol !== "https:") {
        return Response.json({ error: { message: "Provide a video file or a valid https url." } }, { status: 400 });
      }
      input = { url: parsedUrl.toString() };
    }

    const job = await createJob("sign/translations", {
      model: "iris.5.glance",
      input,
      response_format: "json",
    });
    return Response.json({ jobId: normaliseJob(job).id, fileId });
  } catch (err) {
    return errorResponse(err);
  }
}
