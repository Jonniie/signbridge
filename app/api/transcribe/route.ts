import { createJob, errorResponse, normaliseJob, shouldFallbackToInline, uploadFile } from "@/lib/signspeak";

export const runtime = "nodejs";
export const maxDuration = 60;

// POST /api/transcribe  multipart `file` (officer voice) -> { jobId, fileId }
export async function POST(req: Request) {
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return Response.json({ error: { message: "No audio received." } }, { status: 400 });
    }
    let input: { file_id: string } | { data: string; mime_type: string };
    let fileId: string | undefined;
    try {
      fileId = await uploadFile(file);
      input = { file_id: fileId };
    } catch (err) {
      if (!shouldFallbackToInline(err, file.size)) throw err;
      const buf = Buffer.from(await file.arrayBuffer());
      input = { data: buf.toString("base64"), mime_type: file.type || "audio/webm" };
    }
    const job = await createJob("audio/transcriptions", {
      model: "asr.1",
      input,
      language: "en",
      response_format: "json",
    });
    return Response.json({ jobId: normaliseJob(job).id, fileId });
  } catch (err) {
    return errorResponse(err);
  }
}
