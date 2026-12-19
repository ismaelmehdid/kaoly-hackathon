// Input checks and error mapping shared by the HTTP routes and the MCP tools.
import type { JobRequest, Priority } from "../core/types.ts";

export class InputError extends Error {}

export type Args = Record<string, unknown>;

export function isObject(v: unknown): v is Args {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function str(a: Args, key: string, max = 200): string {
  const v = a[key];
  if (typeof v !== "string" || !v.trim()) throw new InputError(`"${key}" is required and must be a non-empty string`);
  if (v.length > max) throw new InputError(`"${key}" must be at most ${max} characters`);
  return v.trim();
}

export function optStr(a: Args, key: string): string | undefined {
  return a[key] === undefined || a[key] === null || a[key] === "" ? undefined : str(a, key);
}

// The roster and live schedule only cover these five days.
export const DATE_PATTERN = "^2026-12-0[1-5]$";

export function jobDate(a: Args): string {
  const v = str(a, "date");
  if (!new RegExp(DATE_PATTERN).test(v)) throw new InputError('"date" must be between 2026-12-01 and 2026-12-05 (YYYY-MM-DD)');
  return v;
}

export function partRefs(a: Args): string[] | undefined {
  const v = a.partRefs;
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || v.length > 10 || !v.every((r) => typeof r === "string" && r))
    throw new InputError('"partRefs" must be an array of at most 10 part references');
  return v as string[];
}

export function jobRequest(a: unknown): JobRequest {
  if (!isObject(a)) throw new InputError('"request" must be an object');
  const priority = str(a, "priority");
  if (!["P1", "P2", "P3"].includes(priority)) throw new InputError('"priority" must be P1, P2 or P3');
  return {
    customerId: str(a, "customerId"),
    machineId: str(a, "machineId"),
    symptom: str(a, "symptom", 1000),
    priority: priority as Priority,
    date: jobDate(a),
  };
}

export const json = (body: unknown, status = 200) => Response.json(body, { status });

// Core throws plain Error for bad ids; any other error type is a bug and must not leak.
export function fail(e: unknown): Response {
  if (e instanceof InputError) return json({ error: e.message }, 400);
  if (e instanceof Error && e.constructor === Error)
    return json({ error: e.message }, /unknown|not found/i.test(e.message) ? 404 : 400);
  console.error(e);
  return json({ error: "internal error" }, 500);
}
