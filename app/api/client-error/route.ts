// Browser failures reported by the inline script (lib/legacy-browser.ts) and app/global-error.tsx. They only go to the
// server log, so `journalctl -u konfa | grep client-error` shows which browser could not run the page. No IP is logged.
import { parseReport, readCapped, reportLimiter } from "@/lib/log-endpoint";

export const runtime = "edge";

const allowed = reportLimiter(20, 10 * 60_000);

function field(data: Record<string, unknown>, key: string, max: number): string {
  const value = data[key];
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").slice(0, max) : "";
}

export async function POST(request: Request): Promise<Response> {
  const text = await readCapped(request, 2048);
  if (!allowed(request)) return new Response(null, { status: 204 });
  const data = parseReport(text) ?? { message: text };
  console.warn(`[client-error] ${field(data, "kind", 20) || "unknown"} ${field(data, "path", 120)} ${JSON.stringify(field(data, "message", 300))} at ${field(data, "source", 200)} | ${field(data, "ua", 300)}`);
  return new Response(null, { status: 204 });
}
