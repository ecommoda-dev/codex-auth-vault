// codex-auth-vault — one master copy of Codex's auth.json.
// Sessions get a copy WITHOUT the refresh token, so they can never rotate it.
// Only the admin (the GitHub Actions refresher) can read the full copy.
import { DurableObject } from "cloudflare:workers";

const NO_REFRESH = "session-copy-no-refresh";
const json = (o, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });

async function sha256hex(t) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function same(a, b) {
  const ea = new TextEncoder().encode(a), eb = new TextEncoder().encode(b || "");
  return ea.length === eb.length && crypto.subtle.timingSafeEqual(ea, eb);
}
function accessExpiry(auth) {
  try {
    let p = auth.tokens.access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    p += "=".repeat((4 - (p.length % 4)) % 4);
    return new Date(JSON.parse(atob(p)).exp * 1000).toISOString();
  } catch { return null; }
}

export class Vault extends DurableObject {
  async read() {
    const raw = await this.ctx.storage.get("auth.json");
    return raw ? JSON.parse(raw) : null;
  }
  async status() {
    const a = await this.read();
    if (!a) return { ok: true, stored: false };
    return {
      ok: true, stored: true, last_refresh: a.last_refresh, access_expires_at: accessExpiry(a),
      updated_at: await this.ctx.storage.get("updated_at"), updated_by: await this.ctx.storage.get("updated_by"),
    };
  }
  async get(full) {
    const a = await this.read();
    if (!a) return null;
    if (!full) a.tokens.refresh_token = NO_REFRESH;
    return JSON.stringify(a);
  }
  async put(body, by, force) {
    let n;
    try { n = JSON.parse(body); } catch { return { s: 400, o: { ok: false, error: "invalid json" } }; }
    if (!n.tokens || !n.tokens.access_token || !n.tokens.refresh_token || !n.last_refresh)
      return { s: 400, o: { ok: false, error: "not a codex auth.json" } };
    if (n.tokens.refresh_token === NO_REFRESH)
      return { s: 400, o: { ok: false, error: "this is a session copy; push the full auth.json from a fresh login" } };
    const cur = await this.read();
    if (cur && !force && accessExpiry(n) <= accessExpiry(cur))
      return { s: 409, o: { ok: false, error: "not newer than stored", stored_access_expires_at: accessExpiry(cur) } };
    if (cur) await this.ctx.storage.put("auth.prev.json", JSON.stringify(cur));
    await this.ctx.storage.put("auth.json", body);
    await this.ctx.storage.put("updated_at", new Date().toISOString());
    await this.ctx.storage.put("updated_by", String(by || "unknown").slice(0, 60));
    return { s: 200, o: { ok: true, access_expires_at: accessExpiry(n) } };
  }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname !== "/auth" && url.pathname !== "/status") return json({ ok: false, error: "not found" }, 404);
    const h = req.headers.get("authorization") || "";
    const tok = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
    const hash = tok ? await sha256hex(tok) : "";
    const role = same(hash, env.ADMIN_TOKEN_HASH) ? "admin" : same(hash, env.SESSION_TOKEN_HASH) ? "session" : null;
    if (!role) return json({ ok: false, error: "unauthorized" }, 401);

    const vault = env.VAULT.get(env.VAULT.idFromName("main"));
    if (url.pathname === "/status") return json(await vault.status());
    if (req.method === "GET") {
      const full = url.searchParams.get("full") === "1";
      if (full && role !== "admin") return json({ ok: false, error: "full copy is admin-only" }, 403);
      const body = await vault.get(full);
      return body
        ? new Response(body, { headers: { "content-type": "application/json", "cache-control": "no-store" } })
        : json({ ok: false, error: "empty" }, 404);
    }
    if (req.method === "PUT") {
      const r = await vault.put(await req.text(), `${role}:${url.searchParams.get("by") || ""}`, url.searchParams.get("force") === "1" && role === "admin");
      return json(r.o, r.s);
    }
    return json({ ok: false, error: "method not allowed" }, 405);
  },
};
