// For the routes that only write what a browser reports to the server log (client-error, call-quality).

type Seen = Map<string, { start: number; count: number }>;

// At most `limit` reports in `windowMs` from one address.
export function reportLimiter(limit: number, windowMs: number): (request: Request) => boolean {
  const seen: Seen = new Map();
  return (request) => {
    const key = request.headers.get("CF-Connecting-IP") || "unknown", now = Date.now();
    if (seen.size > 5000) for (const [k, v] of seen) if (now - v.start > windowMs) seen.delete(k);
    const entry = seen.get(key);
    if (!entry || now - entry.start > windowMs) { seen.set(key, { start: now, count: 1 }); return true; }
    entry.count += 1;
    return entry.count <= limit;
  };
}

// Reads at most `max` characters and drains the rest: an unread body stalls the next request on a kept-alive connection.
export async function readCapped(request: Request, max: number): Promise<string> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (text.length < max) text += decoder.decode(value, { stream: true });
    }
  } catch { /* The client went away */ }
  return text.slice(0, max);
}

export function parseReport(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
  } catch { return null; }
}
