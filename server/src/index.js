// Sells Clacket Pro and activates it. The buyer's browser and Stripe drive the sale; the desktop
// app talks to /activate and /deactivate to bind a key to one device and to move it between devices.
import Stripe from "stripe";
import { signLicense, signActivation, parseKey, canonicalKey } from "./license.js";

const stripeFor = (env) => new Stripe(env.STRIPE_SECRET_KEY, { httpClient: Stripe.createFetchHttpClient() });

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (title, body, status = 200) =>
  new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>
:root{--ink:#16171A;--paper:#F4F1EA;--accent:#E8622C;--muted:#5E5A52}
@media (prefers-color-scheme:dark){:root{--ink:#F4F1EA;--paper:#1E1F23;--muted:#B5B0A5}}
body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.5 system-ui,sans-serif}
main{max-width:560px;margin:0 auto;padding:48px 16px}h1{font-size:28px;margin:0 0 12px}
code{display:block;word-break:break-all;background:color-mix(in srgb,var(--ink) 8%,transparent);padding:12px;border-radius:8px;font-size:13px}
.row{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px}
a.b,button{background:var(--accent);color:#16171A;border:0;border-radius:8px;padding:10px 16px;font:600 15px system-ui;text-decoration:none;cursor:pointer}
a.s{background:transparent;color:var(--ink);border:1px solid var(--muted)}input{font:inherit;padding:10px;border-radius:8px;border:1px solid var(--muted);min-width:240px}
p.m{color:var(--muted)}</style><main>${body}</main></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "x-frame-options": "DENY", "referrer-policy": "no-referrer" } },
  );

/** Issues (or returns the existing) key for a paid Checkout Session. Idempotent per session. */
export async function issueForSession(env, session) {
  const found = await env.DB.prepare("SELECT key, email FROM licenses WHERE session_id = ?").bind(session.id).first();
  if (found) return { ...found, created: false };
  const email = session.customer_details?.email;
  if (!email) throw new Error("session has no email");
  const name = session.customer_details?.name || email;
  const lid = "lic_" + crypto.randomUUID().replaceAll("-", "").slice(0, 20);
  const key = await signLicense(env.LICENSE_SIGNING_KEY, { lid, name });
  // UNIQUE(session_id) makes a webhook/thanks-page race insert once; the loser reads the winner's row
  const r = await env.DB.prepare(
    "INSERT OR IGNORE INTO licenses (lid, key, email, name, session_id, payment_intent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).bind(lid, key, email, name, session.id, session.payment_intent ?? null, Date.now()).run();
  if (!r.meta.changes) return { ...(await env.DB.prepare("SELECT key, email FROM licenses WHERE session_id = ?").bind(session.id).first()), created: false };
  return { key, email, created: true };
}

async function webhook(req, env) {
  const body = await req.text();
  let event;
  try {
    event = await stripeFor(env).webhooks.constructEventAsync(
      body, req.headers.get("stripe-signature") ?? "", env.STRIPE_WEBHOOK_SECRET, undefined, Stripe.createSubtleCryptoProvider(),
    );
  } catch {
    return new Response("bad signature", { status: 400 });
  }
  if (event.type === "checkout.session.completed" && event.data.object.payment_status === "paid") {
    // record the license so it's in D1 even if the buyer never loads the thanks page
    await issueForSession(env, event.data.object);
  } else if (event.type === "charge.refunded" && event.data.object.refunded) {
    // full refunds only; the lid goes into the app's revoked.txt at the next release
    const pi = event.data.object.payment_intent;
    await env.DB.prepare("UPDATE licenses SET revoked = 1 WHERE payment_intent = ?").bind(pi).run();
    // free the seat too, so a revoked key can't keep a device bound
    await env.DB.prepare("DELETE FROM activations WHERE lid IN (SELECT lid FROM licenses WHERE payment_intent = ?)").bind(pi).run();
  }
  return Response.json({ received: true });
}

/** Per-IP token bucket in D1. Returns true when the caller is over `max` requests in `windowMs`,
 *  so the expensive endpoints can 429 before spending a Stripe lookup or a signing. Counts are
 *  approximate under concurrency (two isolates can both read the same count) — fine for throttling
 *  a flood, not for exact accounting. Expired rows are swept ~1% of calls to bound table growth. */
async function rateLimited(env, key, max = 30, windowMs = 60_000) {
  const now = Date.now();
  if (Math.random() < 0.01) await env.DB.prepare("DELETE FROM ratelimit WHERE reset_at <= ?").bind(now).run();
  const row = await env.DB.prepare("SELECT count, reset_at FROM ratelimit WHERE bucket = ?").bind(key).first();
  if (!row || row.reset_at <= now) {
    await env.DB.prepare(
      "INSERT INTO ratelimit (bucket, count, reset_at) VALUES (?, 1, ?) ON CONFLICT(bucket) DO UPDATE SET count = 1, reset_at = excluded.reset_at",
    ).bind(key, now + windowMs).run();
    return false;
  }
  if (row.count >= max) return true;
  await env.DB.prepare("UPDATE ratelimit SET count = count + 1 WHERE bucket = ?").bind(key).run();
  return false;
}

/** Looks up the license a request is for and checks the pasted key matches the stored one. */
async function licenseFor(env, key, cols = "key, revoked") {
  const parsed = parseKey(key);
  if (!parsed?.lid) return null;
  const row = await env.DB.prepare(`SELECT ${cols} FROM licenses WHERE lid = ?`).bind(parsed.lid).first();
  if (!row || row.key !== canonicalKey(key)) return null;
  return { lid: parsed.lid, ...row };
}

/** POST { key, device_hash, device_name? } -> { token } | { error } (409 in_use). Binds to one device. */
async function activate(req, env) {
  let b;
  try { b = await req.json(); } catch { return Response.json({ error: "invalid" }, { status: 400 }); }
  const device_hash = typeof b.device_hash === "string" ? b.device_hash : "";
  const device_name = typeof b.device_name === "string" ? b.device_name.slice(0, 120) : null;
  if (!/^[0-9a-f]{64}$/.test(device_hash)) return Response.json({ error: "invalid" }, { status: 400 });

  const lic = await licenseFor(env, b.key);
  if (!lic) return Response.json({ error: "invalid" }, { status: 403 });
  if (lic.revoked) return Response.json({ error: "revoked" }, { status: 403 });

  const seat = await env.DB.prepare("SELECT device_hash FROM activations WHERE lid = ?").bind(lic.lid).first();
  if (seat) {
    // a different device holds the seat -> refuse; the same device -> idempotent re-activation
    if (seat.device_hash !== device_hash) return Response.json({ error: "in_use" }, { status: 409 });
  } else {
    await env.DB.prepare("INSERT INTO activations (lid, device_hash, device_name, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(lid) DO NOTHING")
      .bind(lic.lid, device_hash, device_name, Date.now()).run();
    // re-read so two devices racing the first activation can't both win
    const now = await env.DB.prepare("SELECT device_hash FROM activations WHERE lid = ?").bind(lic.lid).first();
    if (now?.device_hash !== device_hash) return Response.json({ error: "in_use" }, { status: 409 });
  }
  const token = await signActivation(env.LICENSE_SIGNING_KEY, { lid: lic.lid, device: device_hash });
  return Response.json({ token });
}

/** POST { key, device_hash } -> { ok: true }. Frees this device's seat; no-op if it isn't held. */
async function deactivate(req, env) {
  let b;
  try { b = await req.json(); } catch { return Response.json({ error: "invalid" }, { status: 400 }); }
  const device_hash = typeof b.device_hash === "string" ? b.device_hash : "";
  // a refunded key may still deactivate to release its seat, so don't check revoked here
  const lic = await licenseFor(env, b.key, "key");
  if (!lic) return Response.json({ error: "invalid" }, { status: 403 });
  await env.DB.prepare("DELETE FROM activations WHERE lid = ? AND device_hash = ?").bind(lic.lid, device_hash).run();
  return Response.json({ ok: true });
}

async function thanks(url, env) {
  const id = url.searchParams.get("session_id") ?? "";
  if (!/^cs_[A-Za-z0-9_]{8,200}$/.test(id)) return page("Not found", "<h1>That link isn't valid</h1>", 404);
  let row = await env.DB.prepare("SELECT key FROM licenses WHERE session_id = ?").bind(id).first();
  if (!row) {
    // the webhook can arrive after the redirect: confirm with Stripe and issue it here
    const s = await stripeFor(env).checkout.sessions.retrieve(id).catch(() => null);
    if (!s || s.payment_status !== "paid") {
      // keep checking: a paid session usually settles within seconds of the redirect, so the
      // page reloads itself (bounded) rather than leaving the buyer to reload by hand
      const tries = Math.min(parseInt(url.searchParams.get("t") || "0", 10) || 0, 12);
      const retry = tries < 12
        ? `<p class="m">This usually takes a few seconds. Checking again… (${tries + 1})</p>
<script>setTimeout(function(){location.replace(location.pathname+'?session_id='+encodeURIComponent(${JSON.stringify(id)})+'&t='+${tries + 1});},5000);</script>`
        : `<p class="m">Still not confirmed. If you were charged, reload this page, or keep this link — your key appears here once payment settles.</p>
<div class="row"><a class="b" href="?session_id=${esc(id)}">Reload</a></div>`;
      return page("Payment processing", `<h1>Payment processing…</h1>${retry}`, 202);
    }
    row = await issueForSession(env, s);
  }
  const deep = `clacket://activate?key=${encodeURIComponent(row.key)}`;
  const file = `data:text/plain;charset=utf-8,${encodeURIComponent(row.key + "\n")}`;
  const jsKey = JSON.stringify(row.key); // key is [A-Z2-7-] only, safe to inline
  return page("Your Clacket Pro key", `<h1>You have Clacket Pro</h1>
<p>Here is your key. The <b>clacket.license</b> file downloads automatically — opening it activates Clacket Pro. Keep it safe; this page is the only place the key is shown.</p>
<code id="k">${esc(row.key)}</code>
<div class="row"><a class="b" id="open" href="${esc(deep)}">Open in Clacket</a>
<a class="b s" id="dl" href="${file}" download="clacket.license">Download clacket.license</a>
<button class="s" id="copy" type="button">Copy key</button></div>
<p class="m">Clacket connects once to activate this key on this device, then runs offline. To use the key on another computer, deactivate it here first. It never records or sends what you type.</p>
<script>
(function(){
  try{ sessionStorage.setItem('clacket_key', ${jsKey}); }catch(e){} // not localStorage: don't leave the key on a shared machine
  try{ document.getElementById('dl').click(); }catch(e){}           // auto-download the license file
  var c=document.getElementById('copy');
  if(c) c.addEventListener('click', function(){
    try{ navigator.clipboard.writeText(${jsKey}); c.textContent='Copied'; }catch(e){}
  });
})();
</script>`);
}

/** No email is sent (the key is delivered on the thanks page), so this is a help page,
 *  not an automated resend. SUPPORT_EMAIL is optional. */
function recover(env) {
  const contact = env.SUPPORT_EMAIL
    ? `<p>Still lost it? Email <a href="mailto:${esc(env.SUPPORT_EMAIL)}">${esc(env.SUPPORT_EMAIL)}</a> from the address you paid with and we'll send it again.</p>`
    : `<p>Still lost it? Reply to your Stripe payment receipt with the email you paid with and we'll send it again.</p>`;
  return page("Find your key", `<h1>Find your Clacket Pro key</h1>
<p>Your key is shown right after you pay, and in the <b>clacket.license</b> file you downloaded then. Keep that file safe — opening it activates Clacket Pro.</p>
${contact}`);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/stripe/webhook" && req.method === "POST") return webhook(req, env); // Stripe-signed, not rate-limited
    // Everything below can spend a Stripe call, a signing, or a DB write, so throttle per IP first.
    const ip = req.headers.get("cf-connecting-ip") || "unknown";
    if (["/activate", "/deactivate", "/thanks"].includes(url.pathname) && await rateLimited(env, ip)) {
      return url.pathname === "/thanks"
        ? page("Slow down", "<h1>Too many requests</h1><p class=\"m\">Wait a minute and reload.</p>", 429)
        : Response.json({ error: "rate_limited" }, { status: 429 });
    }
    if (url.pathname === "/activate" && req.method === "POST") return activate(req, env);
    if (url.pathname === "/deactivate" && req.method === "POST") return deactivate(req, env);
    if (url.pathname === "/thanks" && req.method === "GET") return thanks(url, env);
    if (url.pathname === "/recover" && req.method === "GET") return recover(env);
    return page("Not found", "<h1>Not found</h1>", 404);
  },
};
