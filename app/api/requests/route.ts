import { listOpenRequests } from "../../../lib/core/index.ts";
import { fail, json } from "../../../lib/mcp/validate.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET() {
  try {
    return json(listOpenRequests());
  } catch (e) {
    return fail(e);
  }
}
