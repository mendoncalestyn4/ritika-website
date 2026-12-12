/* Cloudflare Worker: passes the site's requests on to Supabase.
   Some internet providers in India (Jio Wi-Fi among them) block
   *.supabase.co, but not Cloudflare. The site talks to this Worker,
   and the Worker talks to Supabase.

   Holds no keys or passwords: logins still need each person's own
   email and password, and the database rules still apply.

   Setup: Cloudflare dashboard → Workers & Pages → Create → Start with
   Hello World → Deploy → Edit code → replace everything with this file
   → Deploy. Then put the Worker's address in config.js (API_PROXY_URL).

   Keep Supabase awake: the free plan pauses a project after a week with
   no use. In the Worker: Settings → Triggers → Cron Triggers → Add →
   "Once a day" (or type 0 3 * * *) → Add. Once a day the Worker then asks
   Supabase one small question, which counts as use. */

const SUPABASE = "https://yqyxmisnhipnfwnnpnih.supabase.co";
// The public "publishable" key, the same one the site uses (not a secret).
const PUBLIC_KEY = "sb_publishable_uqYsaorgOskQLpO-prNq-A_svb8HNKj";
const SITES = ["https://ritika-assestment.vercel.app", "https://ritika-assessment.vercel.app"];

export default {
  // Runs on the Cron Trigger (see the top). A small read that counts as use.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(fetch(SUPABASE + "/rest/v1/settings?select=id&limit=1", {
      headers: { apikey: PUBLIC_KEY, Authorization: "Bearer " + PUBLIC_KEY }
    }).catch(() => {}));
  },

  async fetch(request) {
    const origin = request.headers.get("Origin") || "";
    const allowed = SITES.includes(origin) || /^https:\/\/ritika-[a-z0-9-]+\.vercel\.app$/.test(origin);
    const cors = {
      "Access-Control-Allow-Origin": allowed ? origin : SITES[0],
      "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD",
      "Access-Control-Allow-Headers": request.headers.get("Access-Control-Request-Headers") || "authorization, apikey, content-type, x-client-info, x-upsert, cache-control, prefer, range, accept-profile, content-profile",
      "Access-Control-Expose-Headers": "content-range, content-length, content-type, etag, x-supabase-api-version",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin"
    };
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    const url = new URL(request.url);
    const headers = new Headers(request.headers);
    headers.delete("host");
    const init = { method: request.method, headers, redirect: "manual" };
    if (request.method !== "GET" && request.method !== "HEAD") init.body = request.body;

    let res;
    try {
      res = await fetch(SUPABASE + url.pathname + url.search, init);
    } catch (e) {
      return new Response(JSON.stringify({ message: "Proxy could not reach Supabase" }), {
        status: 502, headers: { ...cors, "Content-Type": "application/json" }
      });
    }
    const out = new Response(res.body, res);
    ["access-control-allow-origin", "access-control-allow-credentials", "access-control-allow-methods",
     "access-control-allow-headers", "access-control-expose-headers"].forEach(h => out.headers.delete(h));
    Object.entries(cors).forEach(([k, v]) => out.headers.set(k, v));
    out.headers.set("Cache-Control", "no-store");
    return out;
  }
};
