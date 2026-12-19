import { handleMcp } from "../../../lib/mcp/server.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const POST = handleMcp;

// Stateless server: there is no server-to-client stream to open.
export function GET() {
  return new Response(null, { status: 405, headers: { allow: "POST" } });
}
