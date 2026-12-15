interface D1Result<T = unknown> {
  results: T[];
  success: boolean;
}

interface CloudflareRequest extends Request {
  cf?: { region?: string; city?: string; asOrganization?: string };
}

interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<unknown>;
}

interface D1Database {
  prepare(query: string): D1Statement;
  batch(statements: D1Statement[]): Promise<unknown[]>;
}

interface Env {
  DB: D1Database;
  ASSETS: { fetch(request: Request): Promise<Response> };
  CF_ACCESS_AUD: string;
  CF_ACCESS_TEAM_DOMAIN: string;
  RETENTION_DAYS?: string;
}

interface Identity {
  sub: string;
  email: string;
  aud: string | string[];
  iss: string;
  exp: number;
  email_verified?: boolean;
}

interface Principal {
  id: string;
  email: string;
  role: "super_admin" | "admin" | "analyst" | "viewer";
}

type AccessKey = JsonWebKey & { kid?: string };

const jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
};
const roleRank = { viewer: 0, analyst: 1, admin: 2, super_admin: 3 } as const;
let cachedKeys: { expires: number; keys: AccessKey[] } | undefined;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: jsonHeaders });
}

function fail(message: string, status = 400): Response {
  return json({ error: message }, status);
}

function decodeBase64Url(value: string): ArrayBuffer {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0)).buffer as ArrayBuffer;
}

async function accessKeys(domain: string): Promise<AccessKey[]> {
  const now = Date.now();
  if (cachedKeys && cachedKeys.expires > now) return cachedKeys.keys;
  const response = await fetch(`https://${domain}/cdn-cgi/access/certs`, {
    headers: { accept: "application/json" },
  });
  if (!response.ok) throw new Error("Unable to retrieve Cloudflare Access signing keys");
  const body = (await response.json()) as { keys?: AccessKey[] };
  if (!body.keys?.length) throw new Error("Cloudflare Access returned no signing keys");
  cachedKeys = { keys: body.keys, expires: now + 5 * 60_000 };
  return body.keys;
}

async function authenticate(request: Request, env: Env): Promise<Identity> {
  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token || !env.CF_ACCESS_AUD || !env.CF_ACCESS_TEAM_DOMAIN) {
    throw new Response("Authentication required", { status: 401 });
  }
  const parts = token.split(".");
  if (parts.length !== 3) throw new Response("Invalid identity token", { status: 401 });
  let header: { alg?: string; kid?: string };
  let claims: Identity;
  try {
    header = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[0]))) as typeof header;
    claims = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[1]))) as Identity;
  } catch {
    throw new Response("Invalid identity token", { status: 401 });
  }
  if (header.alg !== "RS256" || !header.kid) throw new Response("Invalid identity token", { status: 401 });
  const domain = env.CF_ACCESS_TEAM_DOMAIN.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const keys = await accessKeys(domain);
  const jwk = keys.find((key) => key.kid === header.kid);
  if (!jwk) throw new Response("Untrusted identity token", { status: 401 });
  const key = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    decodeBase64Url(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (
    !valid ||
    claims.iss !== `https://${domain}` ||
    !aud.includes(env.CF_ACCESS_AUD) ||
    !claims.email ||
    !claims.sub ||
    claims.exp <= Math.floor(Date.now() / 1000)
  ) {
    throw new Response("Untrusted identity token", { status: 401 });
  }
  return claims;
}

async function principal(request: Request, env: Env, minimumRole: keyof typeof roleRank): Promise<Principal> {
  const identity = await authenticate(request, env);
  const user = await env.DB.prepare(
    "SELECT id, email, role FROM users WHERE lower(email) = lower(?) AND disabled_at IS NULL",
  )
    .bind(identity.email)
    .first<Principal>();
  if (!user || !Object.hasOwn(roleRank, user.role) || roleRank[user.role] < roleRank[minimumRole]) {
    throw new Response("Insufficient permissions", { status: 403 });
  }
  return user;
}

function auditStatement(
  env: Env,
  actorId: string,
  action: string,
  targetType: string,
  targetId: string | null = null,
  details: Record<string, unknown> = {},
): D1Statement {
  return env.DB.prepare(
    "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, details_json) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(crypto.randomUUID(), actorId, action, targetType, targetId, JSON.stringify(details));
}

async function audit(
  env: Env,
  actorId: string,
  action: string,
  targetType: string,
  targetId: string | null = null,
  details: Record<string, unknown> = {},
): Promise<void> {
  await auditStatement(env, actorId, action, targetType, targetId, details).run();
}

function isIPv4(ip: string): boolean {
  const parts = ip.split(".");
  return parts.length === 4 && parts.every((part) => {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return false;
    const number = Number(part);
    return number >= 0 && number <= 255;
  });
}

function isIPv6(ip: string): boolean {
  if (!ip.includes(":") || ip.includes("%") || ip.length > 45) return false;
  const normalized = ip.toLowerCase();
  if (!/^[0-9a-f:]+$/.test(normalized) || normalized.includes(":::") || normalized.split("::").length > 2) return false;
  const compressed = normalized.includes("::");
  const groups = normalized.split(":").filter(Boolean);
  return groups.every((group) => group.length <= 4) && (compressed ? groups.length < 8 : groups.length === 8);
}

function isPublicIp(ip: string): boolean {
  if (isIPv4(ip)) {
    const [a, b, c] = ip.split(".").map(Number);
    return !(
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 0 || b === 168)) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  if (!isIPv6(ip)) return false;
  const firstGroup = ip.split(":")[0];
  if (!firstGroup || !/^[23]/.test(firstGroup)) return false;
  return !(
    /^2001:0{0,3}0:/i.test(ip) ||
    /^2001:0{0,3}2:/i.test(ip) ||
    /^2001:db8:/i.test(ip)
  );
}

function detectAgent(userAgent: string): { browser: string; operatingSystem: string; device: string } {
  const browser = /Edg\//.test(userAgent)
    ? "Edge"
    : /Firefox\//.test(userAgent)
      ? "Firefox"
      : /Chrome\//.test(userAgent)
        ? "Chrome"
        : /Safari\//.test(userAgent)
          ? "Safari"
          : "Other";
  const operatingSystem = /Windows/.test(userAgent)
    ? "Windows"
    : /Android/.test(userAgent)
      ? "Android"
      : /iPhone|iPad|iOS/.test(userAgent)
        ? "iOS"
        : /Mac OS/.test(userAgent)
          ? "macOS"
          : /Linux/.test(userAgent)
            ? "Linux"
            : "Other";
  const device = /iPad|Tablet/.test(userAgent)
    ? "Tablet"
    : /Mobile|iPhone|Android/.test(userAgent)
      ? "Mobile"
      : "Desktop";
  return { browser, operatingSystem, device };
}

async function parseBody(request: Request): Promise<Record<string, unknown>> {
  const type = request.headers.get("content-type") ?? "";
  if (!type.includes("application/json")) throw new Response("Expected application/json", { status: 415 });
  const text = await request.text();
  if (text.length > 16_384) throw new Response("Request body too large", { status: 413 });
  try {
    const body: unknown = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    return body as Record<string, unknown>;
  } catch {
    throw new Response("Invalid JSON body", { status: 400 });
  }
}

async function lookupIp(env: Env, ip: string): Promise<Record<string, unknown>> {
  const response = await fetch(`https://rdap.org/ip/${encodeURIComponent(ip)}`, {
    headers: { accept: "application/rdap+json, application/json" },
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`RDAP lookup failed (${response.status})`);
  const rdap = (await response.json()) as {
    name?: string;
    handle?: string;
    country?: string;
    startAddress?: string;
    endAddress?: string;
    entities?: Array<{ roles?: string[]; vcardArray?: [string, Array<[string, ...unknown[]]>] }>;
  };
  const organizationEntity = rdap.entities?.find((entity) =>
    entity.roles?.some((role) => role === "registrant" || role === "administrative"),
  );
  const organization = organizationEntity?.vcardArray?.[1]?.find((field) => field[0] === "org")?.[3];
  const integrations = await env.DB.prepare("SELECT provider, status FROM integrations").all<{
    provider: string;
    status: string;
  }>();
  return {
    ip,
    version: isIPv4(ip) ? "IPv4" : "IPv6",
    country: rdap.country ?? null,
    region: null,
    city: null,
    coordinates: null,
    isp: null,
    asn: null,
    rdapHandle: rdap.handle ?? null,
    organization: typeof organization === "string" ? organization : rdap.name ?? null,
    hosting: null,
    vpnOrProxy: null,
    reputation: null,
    reverseDns: null,
    dataSource: "RDAP",
    sourceRange: [rdap.startAddress, rdap.endAddress].filter(Boolean).join(" – ") || null,
    lastUpdated: new Date().toISOString(),
    integrations: integrations.results,
    notice: "IP registration data is not precise geolocation. No reputation score or location is inferred.",
  };
}

async function handleApi(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === "/api/health" && request.method === "GET") {
    return json({ status: "ok", service: "nexus", time: new Date().toISOString() });
  }

  if (path === "/api/visitor/collect" && request.method === "POST") {
    const fetchSite = request.headers.get("sec-fetch-site");
    const origin = request.headers.get("origin");
    if (fetchSite === "cross-site" || (fetchSite !== "same-origin" && origin !== url.origin)) {
      return fail("Origin not allowed", 403);
    }
    const body = await parseBody(request);
    if (body.consent !== true) return fail("Explicit analytics consent is required", 403);
    const visitorKey = typeof body.visitorKey === "string" ? body.visitorKey : "";
    const page = typeof body.page === "string" ? body.page : "";
    if (!/^[a-f0-9-]{36}$/i.test(visitorKey) || !page.startsWith("/") || page.length > 500) {
      return fail("Invalid analytics payload");
    }
    const settings = await env.DB.prepare("SELECT retention_days, collect_ip FROM privacy_settings WHERE id = 1")
      .first<{ retention_days: number; collect_ip: number }>();
    const now = new Date().toISOString();
    const sessionId = crypto.randomUUID();
    const ip = settings?.collect_ip ? request.headers.get("cf-connecting-ip") : null;
    const country = request.headers.get("cf-ipcountry");
    const cf = (request as CloudflareRequest).cf;
    const ua = detectAgent(request.headers.get("user-agent") ?? "");
    const siteOrigin = request.headers.get("origin") ?? url.origin;
    let referrer: string | null = null;
    if (typeof body.referrer === "string") {
      try {
        const parsedReferrer = new URL(body.referrer);
        if (parsedReferrer.protocol === "https:" || parsedReferrer.protocol === "http:") {
          referrer = parsedReferrer.origin;
        }
      } catch {
        referrer = null;
      }
    }
    await env.DB.prepare(
      `INSERT INTO visitor_sessions
       (id, site_id, visitor_key, public_ip, country, region, city, network_org, browser, operating_system, device, first_seen, last_seen, visit_count, referrer)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
       ON CONFLICT(site_id, visitor_key) DO UPDATE SET
         last_seen = excluded.last_seen, visit_count = visit_count + 1,
         country = COALESCE(excluded.country, country), region = COALESCE(excluded.region, region),
         city = COALESCE(excluded.city, city), public_ip = COALESCE(excluded.public_ip, public_ip)`,
    )
      .bind(
        sessionId, siteOrigin, visitorKey, ip, country, cf?.region ?? null, cf?.city ?? null,
        cf?.asOrganization ?? null, ua.browser, ua.operatingSystem, ua.device, now, now, referrer,
      )
      .run();
    const session = await env.DB.prepare("SELECT id FROM visitor_sessions WHERE site_id = ? AND visitor_key = ?")
      .bind(siteOrigin, visitorKey)
      .first<{ id: string }>();
    if (!session) return fail("Unable to record consented visit", 500);
    await env.DB.prepare("INSERT INTO visitor_page_views (id, session_id, page_path, viewed_at) VALUES (?, ?, ?, ?)")
      .bind(crypto.randomUUID(), session.id, page, now)
      .run();
    const retentionDays = settings?.retention_days ?? Number(env.RETENTION_DAYS ?? 30);
    await env.DB.prepare(
      "DELETE FROM visitor_sessions WHERE datetime(last_seen) < datetime('now', ?)",
    )
      .bind(`-${retentionDays} days`)
      .run();
    return json({ recorded: true }, 201);
  }

  if (path === "/api/visitor/withdraw" && request.method === "POST") {
    const fetchSite = request.headers.get("sec-fetch-site");
    const origin = request.headers.get("origin");
    if (fetchSite === "cross-site" || (fetchSite !== "same-origin" && origin !== url.origin)) {
      return fail("Origin not allowed", 403);
    }
    const body = await parseBody(request);
    const visitorKey = typeof body.visitorKey === "string" ? body.visitorKey : "";
    if (!/^[a-f0-9-]{36}$/i.test(visitorKey)) return fail("Invalid visitor ID");
    const siteOrigin = origin ?? url.origin;
    await env.DB.prepare("DELETE FROM visitor_sessions WHERE site_id = ? AND visitor_key = ?")
      .bind(siteOrigin, visitorKey)
      .run();
    return json({ deleted: true });
  }

  const user = await principal(request, env, "viewer");
  if (path === "/api/me" && request.method === "GET") {
    return json({ id: user.id, email: user.email, role: user.role });
  }

  if (path === "/api/dashboard" && request.method === "GET") {
    const [visitors, investigations, monitors, users, recentEvents, countries, pages, timeline] = await Promise.all([
      env.DB.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN datetime(last_seen) >= datetime('now', '-1 day') THEN 1 ELSE 0 END) AS today, SUM(CASE WHEN datetime(last_seen) >= datetime('now', '-15 minute') THEN 1 ELSE 0 END) AS active FROM visitor_sessions").first(),
      env.DB.prepare("SELECT COUNT(*) AS total FROM ip_investigations").first(),
      env.DB.prepare("SELECT COUNT(*) AS total FROM monitoring_targets WHERE enabled = 1").first(),
      user.role === "super_admin" || user.role === "admin"
        ? env.DB.prepare("SELECT COUNT(*) AS total FROM users WHERE disabled_at IS NULL").first()
        : Promise.resolve({ total: null }),
      roleRank[user.role] >= roleRank.admin
        ? env.DB.prepare("SELECT id, action, target_type, target_id, created_at FROM audit_logs ORDER BY created_at DESC LIMIT 8").all()
        : Promise.resolve({ results: [] }),
      env.DB.prepare("SELECT COALESCE(country, 'Unknown') AS label, COUNT(*) AS value FROM visitor_sessions GROUP BY country ORDER BY value DESC LIMIT 5").all(),
      env.DB.prepare("SELECT page_path AS label, COUNT(*) AS value FROM visitor_page_views GROUP BY page_path ORDER BY value DESC LIMIT 5").all(),
      env.DB.prepare("SELECT strftime('%m-%d %H:00', viewed_at) AS time, COUNT(*) AS visits FROM visitor_page_views WHERE datetime(viewed_at) >= datetime('now', '-24 hours') GROUP BY strftime('%Y-%m-%d %H', viewed_at) ORDER BY strftime('%Y-%m-%d %H', viewed_at)").all(),
    ]);
    return json({ visitors, investigations, monitors, users, recentEvents: recentEvents.results, countries: countries.results, pages: pages.results, timeline: timeline.results });
  }

  if (path === "/api/ip/lookup" && request.method === "POST") {
    if (roleRank[user.role] < roleRank.analyst) return fail("Insufficient permissions", 403);
    const body = await parseBody(request);
    const ip = typeof body.ip === "string" ? body.ip.trim() : "";
    if (!isPublicIp(ip)) return fail("Enter a valid public IPv4 or IPv6 address");
    try {
      const result = await lookupIp(env, ip);
      await audit(env, user.id, "ip.lookup", "ip", ip);
      return json(result);
    } catch (error) {
      return fail(error instanceof Error ? error.message : "IP lookup failed", 502);
    }
  }

  if (path === "/api/investigations" && request.method === "GET") {
    if (roleRank[user.role] < roleRank.analyst) return fail("Insufficient permissions", 403);
    const rows = await env.DB.prepare(
      "SELECT i.id, i.ip_address, i.notes, i.created_at, i.updated_at, u.email AS created_by FROM ip_investigations i JOIN users u ON u.id = i.created_by ORDER BY i.updated_at DESC LIMIT 100",
    ).all();
    return json({ investigations: rows.results });
  }

  if (path === "/api/investigations" && request.method === "POST") {
    if (roleRank[user.role] < roleRank.analyst) return fail("Insufficient permissions", 403);
    const body = await parseBody(request);
    const ip = typeof body.ip === "string" ? body.ip.trim() : "";
    const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 10_000) : "";
    if (!isPublicIp(ip)) return fail("A valid public IP address is required");
    const result = await lookupIp(env, ip);
    const id = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO ip_investigations (id, created_by, ip_address, source_json, notes) VALUES (?, ?, ?, ?, ?)",
      )
        .bind(id, user.id, ip, JSON.stringify(result), notes),
      auditStatement(env, user.id, "ip.investigation.create", "ip_investigation", id, { ip }),
    ]);
    return json({ id, ip, notes, result }, 201);
  }

  if (path === "/api/visitors" && request.method === "GET") {
    if (roleRank[user.role] < roleRank.admin) return fail("Administrator permission required", 403);
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 25));
    const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);
    const country = url.searchParams.get("country");
    const query = url.searchParams.get("q")?.slice(0, 100);
    let sql = "SELECT s.*, (SELECT GROUP_CONCAT(page_path, ', ') FROM visitor_page_views v WHERE v.session_id = s.id) AS pages FROM visitor_sessions s WHERE 1=1";
    const values: unknown[] = [];
    if (country) { sql += " AND country = ?"; values.push(country); }
    if (query) { sql += " AND (public_ip LIKE ? OR city LIKE ? OR visitor_key LIKE ?)"; values.push(`%${query}%`, `%${query}%`, `%${query}%`); }
    sql += " ORDER BY last_seen DESC LIMIT ? OFFSET ?";
    values.push(limit, offset);
    const rows = await env.DB.prepare(sql).bind(...values).all();
    return json({ visitors: rows.results, limit, offset });
  }

  if (path.startsWith("/api/visitors/") && request.method === "DELETE") {
    if (roleRank[user.role] < roleRank.admin) return fail("Administrator permission required", 403);
    const id = path.slice("/api/visitors/".length);
    if (!/^[a-f0-9-]{36}$/i.test(id)) return fail("Invalid visitor ID");
    await env.DB.batch([
      env.DB.prepare("DELETE FROM visitor_sessions WHERE id = ?").bind(id),
      auditStatement(env, user.id, "visitor.delete", "visitor_session", id),
    ]);
    return json({ deleted: true });
  }

  if (path === "/api/integrations" && request.method === "GET") {
    return json({ integrations: (await env.DB.prepare("SELECT provider, configured, last_checked, status FROM integrations").all()).results });
  }

  if (path === "/api/privacy" && request.method === "GET") {
    if (roleRank[user.role] < roleRank.admin) return fail("Administrator permission required", 403);
    const settings = await env.DB.prepare("SELECT retention_days, collect_ip, updated_at FROM privacy_settings WHERE id = 1").first();
    return json({ settings });
  }

  if (path === "/api/privacy" && request.method === "PUT") {
    if (roleRank[user.role] < roleRank.super_admin) return fail("Super-administrator permission required", 403);
    const body = await parseBody(request);
    const days = Number(body.retentionDays);
    if (!Number.isInteger(days) || days < 1 || days > 365 || typeof body.collectIp !== "boolean") {
      return fail("Retention must be 1–365 days and collectIp must be boolean");
    }
    const statements = [
      env.DB.prepare(
        "UPDATE privacy_settings SET retention_days = ?, collect_ip = ?, updated_by = ?, updated_at = datetime('now') WHERE id = 1",
      )
        .bind(days, body.collectIp ? 1 : 0, user.id),
      env.DB.prepare("DELETE FROM visitor_sessions WHERE datetime(last_seen) < datetime('now', ?)").bind(`-${days} days`),
    ];
    if (!body.collectIp) {
      statements.push(env.DB.prepare("UPDATE visitor_sessions SET public_ip = NULL WHERE public_ip IS NOT NULL"));
    }
    statements.push(auditStatement(env, user.id, "privacy.update", "privacy_settings", "1", { retentionDays: days, collectIp: body.collectIp }));
    await env.DB.batch(statements);
    return json({ updated: true });
  }

  if (path === "/api/export/visitors" && request.method === "GET") {
    if (roleRank[user.role] < roleRank.admin) return fail("Administrator permission required", 403);
    const rows = await env.DB.prepare(
      "SELECT id, public_ip, country, region, city, network_org, browser, operating_system, device, first_seen, last_seen, visit_count, referrer FROM visitor_sessions ORDER BY last_seen DESC LIMIT 5000",
    ).all<Record<string, unknown>>();
    const headers = ["id", "public_ip", "country", "region", "city", "network_org", "browser", "operating_system", "device", "first_seen", "last_seen", "visit_count", "referrer"];
    const escape = (value: unknown) => {
      let text = String(value ?? "");
      if (/^[\t\r ]*[=+\-@]/.test(text)) text = `'${text}`;
      return `"${text.replaceAll('"', '""')}"`;
    };
    const csv = [headers.join(","), ...rows.results.map((row) => headers.map((header) => escape(row[header])).join(","))].join("\n");
    await audit(env, user.id, "visitor.export", "visitor_session", null, { rowCount: rows.results.length });
    return new Response(csv, {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="nexus-visitors.csv"', "cache-control": "no-store" },
    });
  }

  return fail("Not found", 404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith("/api/")) return await handleApi(request, env);
      const response = await env.ASSETS.fetch(request);
      const headers = new Headers(response.headers);
      headers.set(
        "content-security-policy",
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
      );
      headers.set("x-content-type-options", "nosniff");
      headers.set("x-frame-options", "DENY");
      headers.set("referrer-policy", "strict-origin-when-cross-origin");
      headers.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    } catch (error) {
      if (error instanceof Response) return json({ error: await error.text() }, error.status);
      console.error("NEXUS request failed", error);
      return fail("Internal server error", 500);
    }
  },
  async scheduled(_controller: unknown, env: Env): Promise<void> {
    const settings = await env.DB.prepare("SELECT retention_days FROM privacy_settings WHERE id = 1")
      .first<{ retention_days: number }>();
    const days = Math.min(365, Math.max(1, settings?.retention_days ?? Number(env.RETENTION_DAYS ?? 30)));
    await env.DB.prepare("DELETE FROM visitor_sessions WHERE datetime(last_seen) < datetime('now', ?)")
      .bind(`-${days} days`)
      .run();
  },
};
