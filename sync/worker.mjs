const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Cache-Control": "no-store",
};

const encoder = new TextEncoder();

async function constantTimeEqual(left, right) {
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(String(left || ""))),
    crypto.subtle.digest("SHA-256", encoder.encode(String(right || ""))),
  ]);
  const bytesA = new Uint8Array(a);
  const bytesB = new Uint8Array(b);
  let diff = 0;
  for (let index = 0; index < bytesA.length; index++) {
    diff |= bytesA[index] ^ bytesB[index];
  }
  return diff === 0;
}

export default {
  async fetch(request, env) {
    const reply = (code, body = null) => new Response(body, { status: code, headers });
    if (new URL(request.url).pathname !== "/tv") return reply(404);
    if (request.method === "OPTIONS") return reply(204);
    if (!env.TV || !env.WRITE_KEY || env.WRITE_KEY.length < 24) return reply(503);
    if (request.method === "PUT") {
      const authorized = await constantTimeEqual(request.headers.get("Authorization"), "Bearer " + env.WRITE_KEY);
      if (!authorized) return reply(403);
      const bytes = await request.arrayBuffer();
      if (bytes.byteLength < 64 || bytes.byteLength > 1048576) return reply(413);
      await env.TV.put("channels", bytes);
      return reply(204);
    }
    if (request.method !== "GET") return reply(405);
    const bytes = await env.TV.get("channels", "arrayBuffer");
    return bytes ? reply(200, bytes) : reply(404);
  },
};
