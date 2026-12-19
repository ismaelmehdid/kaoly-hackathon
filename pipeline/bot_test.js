// node pipeline/bot_test.js  (no network: fetch is stubbed)
const assert = require("node:assert");
const handler = require("../lib/bot/telegram.js");
const { jobs, catalogue } = require("../lib/bot/_bot/jobs.json");
const refs = new Set(catalogue.map((p) => p.ref));

async function call(method, query, body, headers = {}) {
  const res = { status(c) { this.code = c; return this; }, json(o) { this.body = o; return this; } };
  await handler({ method, query, body, headers: { host: "example.test", ...headers } }, res);
  return res;
}
const sim = async (update) => (await call("POST", { simulate: "1" }, update)).body.messages.filter((m) => m.method === "sendMessage");
const tap = (data) => sim({ callback_query: { id: "1", data, message: { chat: { id: 1 } } } });
const type = (text, replyTo) => sim({ message: { chat: { id: 1 }, text, ...(replyTo && { reply_to_message: { text: replyTo } }) } });
const buttons = (m) => (m.reply_markup?.inline_keyboard || []).flat();

(async () => {
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.TELEGRAM_BOT_TOKEN;
  const paid = jobs.find((j) => j.expected_part && j.contract?.formule !== "Premium");
  const prem = jobs.find((j) => j.contract?.formule === "Premium");
  const none = jobs.find((j) => !j.expected_part);

  const [menu] = await type("/start");
  assert.equal(buttons(menu).length, 5);
  let n = 0;
  for (const b of buttons(menu)) n += buttons((await tap(b.callback_data))[0]).length;
  assert.equal(n, jobs.length);

  const [q] = await tap(`j|${paid.id}|0`);
  assert.deepEqual(buttons(q).map((b) => b.text), ["Oui", "Autre pièce", "Aucune pièce", "Pas terminé"]);
  assert.match((await tap(`y|${paid.id}|0`))[0].text, /À facturer/);
  assert.match((await tap(`k|${prem.id}|0|COMP-POL-100`))[0].text, /Incluse.*0 € à facturer/);
  assert.match((await tap(`n|${paid.id}|0`))[0].text, /aucune pièce/);
  assert.match((await tap(`p|${paid.id}|0`))[0].text, /rien n'est clos/);
  assert.equal((await tap(`y|${paid.id}|1`))[1].text, "Contrôle d'étanchéité fait ?");
  assert.match((await tap(`e|${paid.id}|0`))[0].text, /replanifier/);
  assert.match((await tap(`j|${none.id}|0`))[0].text, /Quelle pièce as-tu posée/);
  assert.equal((await tap(`k|${paid.id}|0|FAKE-1`)).length, 0);

  const [force] = await tap(`o|${paid.id}|1`);
  assert.equal(force.reply_markup.force_reply, true);
  for (const [text, family] of [["pompe de vidange", "POMPE"], ["compresseur polarys 107", "COMP"], ["ventilo evaporateur", "VEVAP"], ["carte de commande", "REGUL"]]) {
    const [c] = await type(text, force.text);
    const found = buttons(c).filter((b) => b.callback_data.startsWith("k|")).map((b) => b.callback_data.split("|")[3]);
    assert(found.length && found.every((r) => refs.has(r)), text);
    assert(found[0].startsWith(family), `${text} -> ${found}`);
  }
  assert.match((await type("Polarys 107", force.text))[0].text, /introuvable/);
  assert.match((await type("zzz", force.text))[0].text, /introuvable/);
  for (const j of jobs) for (const b of buttons((await tap(`j|${j.id}|1`))[0])) assert(Buffer.byteLength(b.callback_data) <= 64);

  // Claude path: stubbed API; an out-of-shortlist answer is rejected.
  const realFetch = global.fetch;
  process.env.ANTHROPIC_API_KEY = "test";
  const reply = (ref) => async () => ({ ok: true, json: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ ref }) }] }) });
  global.fetch = reply("COMP-POL-107");
  assert.equal(buttons((await type("compresseur polarys", force.text))[0]).length, 2);
  global.fetch = reply("FAKE-1");
  assert.equal(buttons((await type("compresseur polarys", force.text))[0]).length, 4);
  delete process.env.ANTHROPIC_API_KEY;

  // Status, auth and real webhook.
  assert.deepEqual((await call("GET", { status: "1" })).body, { configured: false });
  assert.equal((await call("POST", {}, {})).code, 503);
  process.env.TELEGRAM_BOT_TOKEN = "test";
  const sent = [];
  global.fetch = async (url, o) => { sent.push([url.split("/").pop(), JSON.parse(o.body)]); return { json: async () => ({ ok: true, result: { username: "stub_bot" } }) }; };
  assert.equal((await call("GET", { status: "1" })).body.username, "stub_bot");
  assert.equal((await call("GET", { setup: "1" })).body.url, "https://example.test/api/telegram");
  const secret = sent.at(-1)[1].secret_token;
  assert.equal((await call("POST", {}, { message: { chat: { id: 1 }, text: "/start" } })).code, 401);
  assert.equal((await call("POST", {}, { message: { chat: { id: 1 }, text: "/start" } }, { "x-telegram-bot-api-secret-token": secret })).code, 200);
  assert.equal(sent.at(-1)[0], "sendMessage");
  process.env.TELEGRAM_WEBHOOK_SECRET = "s";
  assert.equal((await call("GET", { setup: "1", secret: "x" })).code, 403);
  global.fetch = realFetch;
  console.log("ok");
})();
