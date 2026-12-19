import assert from "node:assert/strict";
import { test } from "node:test";
import { searchCustomers } from "./api.ts";

const signal = new AbortController().signal;

test("the screen gets the API's own error message, or the status when the body is not JSON", async () => {
  globalThis.fetch = async () => Response.json({ error: "unknown customer" }, { status: 404 });
  await assert.rejects(searchCustomers("x", signal), /unknown customer/);
  globalThis.fetch = async () => new Response("<html>", { status: 404 });
  await assert.rejects(searchCustomers("x", signal), /\/api\/customers answered 404/);
});

test("the search text is encoded", async () => {
  let url = "";
  globalThis.fetch = async (input) => {
    url = String(input);
    return Response.json([]);
  };
  await searchCustomers("l'Église & co", signal);
  assert.equal(new URL(url, "http://x").searchParams.get("q"), "l'Église & co");
});
