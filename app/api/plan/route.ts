import { planJob } from "../../../lib/core/index.ts";
import { fail, InputError, isObject, jobRequest, json, optStr, partRefs } from "../../../lib/mcp/validate.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body: unknown = await request.json().catch(() => null);
    if (!isObject(body)) throw new InputError("body must be a JSON object");
    return json(planJob(jobRequest(body.request), { technicianId: optStr(body, "technicianId"), partRefs: partRefs(body) }));
  } catch (e) {
    return fail(e);
  }
}
