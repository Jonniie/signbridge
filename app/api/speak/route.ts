import { errorResponse, ssFetch } from "@/lib/signspeak";

export const runtime = "nodejs";
export const maxDuration = 60;

// POST /api/speak  { text } -> audio/mpeg (synchronous TTS, model tts.1)
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { text?: string; voice?: string };
    const text = (body.text ?? "").trim();
    if (!text) {
      return Response.json({ error: { message: "Nothing to speak yet." } }, { status: 400 });
    }
    const res = await ssFetch("/audio/speech", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "tts.1",
        input: text.slice(0, 4096),
        voice: body.voice === "default-male" ? "default-male" : "default-female",
        language: "en",
      }),
    });
    const audio = await res.arrayBuffer();
    return new Response(audio, {
      headers: { "Content-Type": res.headers.get("content-type") ?? "audio/mpeg", "Cache-Control": "no-store" },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
