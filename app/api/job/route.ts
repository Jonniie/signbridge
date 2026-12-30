import { deleteFile, errorResponse, getJob, normaliseJob, type JobResource } from "@/lib/signspeak";

export const runtime = "nodejs";
export const maxDuration = 60;

const RESOURCES: Record<string, JobResource> = {
  translate: "sign/translations",
  generate: "sign/generations",
  transcribe: "audio/transcriptions",
};

// GET /api/job?kind=translate|generate|transcribe&id=<jobId>&fileId=<uploadedFileId>
// Returns the normalised job. On completion, deletes the uploaded source file
// (privacy: webcam clips are removed from Sign-Speak once translated).
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const kind = url.searchParams.get("kind") ?? "";
    const id = url.searchParams.get("id") ?? "";
    const fileId = url.searchParams.get("fileId") ?? "";
    const resource = RESOURCES[kind];
    if (!resource || !id) {
      return Response.json({ error: { message: "Missing kind or id." } }, { status: 400 });
    }
    const job = normaliseJob(await getJob(resource, id));
    if ((job.status === "completed" || job.status === "failed" || job.status === "canceled") && fileId) {
      await deleteFile(fileId);
    }
    return Response.json(job);
  } catch (err) {
    return errorResponse(err);
  }
}
