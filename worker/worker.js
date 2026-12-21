/*
  Shift Lead Walkthrough relay (Cloudflare Worker)

  The walkthrough page sends reports here instead of straight to Discord.
  This Worker keeps the Discord webhooks secret and only passes a report on
  when the store PIN is right.

  Settings (Worker -> Settings -> Variables and Secrets):
    WEBHOOK          Secret  #shift-leaders webhook URL
    PRIVATE_WEBHOOK  Secret  private channel webhook URL (optional)
    PIN              Secret  the store PIN, e.g. 482913
    ALLOWED_ORIGIN   Text    https://uncommoncoded.github.io
  Binding (Worker -> Settings -> Bindings -> KV namespace):
    LOCKS            KV namespace used to lock out wrong PIN guesses (recommended)
*/

const MAX_WRONG = 5;            // wrong PIN tries allowed...
const LOCK_SECONDS = 15 * 60;   // ...per 15 minutes, per device/network
const MAX_SENDS = 12;           // reports allowed per hour, per device/network
const MAX_FILE_BYTES = 8 * 1024 * 1024;

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = (env.ALLOWED_ORIGIN || "").split(",").map(s => s.trim()).filter(Boolean);
    const cors = {
      "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : (allowed[0] || "*"),
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Vary": "Origin",
    };
    const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "POST") return reply(405, { ok: false, error: "method" });
    if (allowed.length && !allowed.includes(origin)) return reply(403, { ok: false, error: "origin" });
    if (!env.WEBHOOK || !env.PIN) return reply(500, { ok: false, error: "not_set_up" });

    const path = new URL(request.url).pathname.replace(/\/+$/, "");
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const kv = env.LOCKS;
    const getN = async k => kv ? parseInt((await kv.get(k)) || "0", 10) : 0;
    const bump = async (k, ttl) => { if (kv) await kv.put(k, String((await getN(k)) + 1), { expirationTtl: ttl }); };

    if ((await getN("wrong:" + ip)) >= MAX_WRONG) return reply(429, { ok: false, error: "locked" });

    let form;
    try { form = await request.formData(); } catch { return reply(400, { ok: false, error: "bad_request" }); }

    const pin = String(form.get("pin") || "");
    if (!safeEqual(pin, String(env.PIN))) {
      await bump("wrong:" + ip, LOCK_SECONDS);
      return reply(401, { ok: false, error: "wrong_pin" });
    }

    if (path.endsWith("/check")) return reply(200, { ok: true, private: !!env.PRIVATE_WEBHOOK });
    if (!path.endsWith("/send")) return reply(404, { ok: false, error: "not_found" });

    if ((await getN("sent:" + ip)) >= MAX_SENDS) return reply(429, { ok: false, error: "too_many" });

    // Only pass on something shaped like a walkthrough report.
    let payload;
    try { payload = JSON.parse(String(form.get("payload_json") || "")); } catch { return reply(400, { ok: false, error: "bad_payload" }); }
    const embeds = Array.isArray(payload.embeds) ? payload.embeds.slice(0, 2) : [];
    if (!embeds.length || !/walkthrough/i.test(String(embeds[0].title || ""))) return reply(400, { ok: false, error: "not_a_walkthrough" });
    const clean = { embeds, allowed_mentions: { parse: [] } }; // never ping anyone, no extra message text

    const out = new FormData();
    out.append("payload_json", JSON.stringify(clean));
    let n = 0;
    for (const [key, val] of form.entries()) {
      if (!/^files\[\d\]$/.test(key) || typeof val === "string") continue;
      if (n >= 2 || val.size > MAX_FILE_BYTES || !/\.(txt|jpe?g)$/i.test(val.name || "")) return reply(400, { ok: false, error: "bad_file" });
      out.append(`files[${n++}]`, val, val.name);
    }

    const r = await fetch(env.WEBHOOK, { method: "POST", body: out });
    if (!r.ok) return reply(502, { ok: false, error: "discord", status: r.status });
    await bump("sent:" + ip, 3600);

    // Optional private note, sent only to the private channel.
    let priv = "none";
    const note = form.get("private");
    if (note && env.PRIVATE_WEBHOOK) {
      try {
        const p = JSON.parse(String(note));
        const body = { allowed_mentions: { parse: [] }, embeds: [{ title: String(p.title || "🔒 Private note").slice(0, 256), description: String(p.description || "").slice(0, 4000), color: 0x5865F2 }] };
        const r2 = await fetch(env.PRIVATE_WEBHOOK, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        priv = r2.ok ? "sent" : "failed";
      } catch { priv = "failed"; }
    } else if (note) priv = "failed";

    return reply(200, { ok: true, private: priv });
  },
};

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
