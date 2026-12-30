import { createJob, errorResponse, normaliseJob } from "@/lib/signspeak";

export const runtime = "nodejs";
export const maxDuration = 60;

// POST /api/generate  { text } -> { jobId }  (officer reply -> ASL avatar)
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { text?: string; avatar?: string };
    const text = (body.text ?? "").trim();
    if (!text) {
      return Response.json({ error: { message: "Type a reply first." } }, { status: 400 });
    }
    const avatar = body.avatar === "default-male" ? "default-male" : "default-female";
    const job = await createJob("sign/generations", {
      model: "slg.3.md",
      input: { text: text.slice(0, 10000) },
      avatar,
      size: "720p",
    });
    return Response.json({ jobId: normaliseJob(job).id });
  } catch (err) {
    return errorResponse(err);
  }
}
