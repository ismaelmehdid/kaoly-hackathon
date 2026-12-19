import { getCustomer } from "../../../../lib/core/index.ts";
import { fail, InputError, json } from "../../../../lib/mcp/validate.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const date = new URL(request.url).searchParams.get("date") || undefined;
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new InputError('"date" must be YYYY-MM-DD');
    const { id } = await context.params;
    const customer = getCustomer(id, date);
    return customer ? json(customer) : json({ error: `unknown customer ${id}` }, 404);
  } catch (e) {
    return fail(e);
  }
}
