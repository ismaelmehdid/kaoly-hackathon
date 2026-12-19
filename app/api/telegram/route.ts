// The bot stays in lib/bot/telegram.js; this only gives it the Node-style req/res it expects.
// @ts-ignore: untyped CommonJS module
import handler from "../../../lib/bot/telegram.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function adapt(request: Request): Promise<Response> {
  let response = new Response(null, { status: 500 });
  const res = {
    code: 200,
    status(code: number) { this.code = code; return this; },
    json(body: unknown) { response = Response.json(body, { status: this.code }); return this; },
  };
  await handler({
    method: request.method,
    query: Object.fromEntries(new URL(request.url).searchParams),
    headers: Object.fromEntries(request.headers),
    body: request.method === "POST" ? await request.json().catch(() => undefined) : undefined,
  }, res);
  return response;
}

export const GET = adapt;
export const POST = adapt;
