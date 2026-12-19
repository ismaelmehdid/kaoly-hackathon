import { searchCustomers } from "../../../lib/core/index.ts";
import { fail, json } from "../../../lib/mcp/validate.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET(request: Request) {
  try {
    const q = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 200);
    return json(q ? searchCustomers(q, 10) : []);
  } catch (e) {
    return fail(e);
  }
}
