// How the call went for a participant, once a minute (hooks/use-call-quality.ts). Only a line in the server log:
// `journalctl -u konfa | grep call-quality`. No names and no IP; the room's first characters match LiveKit's own log.
import { parseReport, readCapped, reportLimiter } from "@/lib/log-endpoint";
import { qualityLine } from "@/lib/call-quality";

export const runtime = "edge";

// A class behind one address: ten people, one report a minute each.
const allowed = reportLimiter(150, 10 * 60_000);

export async function POST(request: Request): Promise<Response> {
  const data = parseReport(await readCapped(request, 1024));
  if (data && allowed(request)) {
    const agent = (request.headers.get("User-Agent") || "").replace(/[\u0000-\u001f\u007f]+/g, " ").slice(0, 200);
    console.log(`[call-quality] ${qualityLine(data)} | ${agent}`);
  }
  return new Response(null, { status: 204 });
}
