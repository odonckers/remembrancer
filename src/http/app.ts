import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { z, ZodError } from "zod";
import type { Ctx } from "../context.js";
import { BadRequest, CHANNEL_KINDS, Forbidden, LimitReached, NotFound, type Caller } from "../domain.js";
import type { Person } from "../services/accounts.js";
import { verifyLedger } from "../services/ledger.js";
import { VERSION } from "../version.js";
import { handleMcp } from "./mcp.js";
import { RateLimiter } from "./rate-limit.js";

type Env = { Variables: { person: Person | null; caller: Caller } };

/** Path IDs are UUIDs. Anything else is simply not found. */
function idParam(c: Context): string {
  const id = c.req.param("id");
  if (!id || !z.string().uuid().safeParse(id).success) throw new NotFound();
  return id;
}

const publicDir = join(dirname(fileURLToPath(import.meta.url)), "public");

export function createApp(ctx: Ctx) {
  const app = new Hono<Env>();
  const limiter = new RateLimiter({ capacity: 120, refillPerSecond: 4 });
  const signupLimiter = new RateLimiter({ capacity: 5, refillPerSecond: 1 / 60 });

  app.use("*", secureHeaders());
  app.use("/v1/*", bodyLimit({ maxSize: 1024 * 1024 }));

  app.onError((err, c) => {
    if (err instanceof NotFound) return c.json({ error: "not_found" }, 404);
    if (err instanceof Forbidden) return c.json({ error: "forbidden", message: err.message }, 403);
    if (err instanceof LimitReached) return c.json({ error: "plan_limit", message: err.message }, 402);
    if (err instanceof BadRequest) return c.json({ error: "bad_request", message: err.message }, 400);
    if (err instanceof ZodError) return c.json({ error: "bad_request", issues: err.issues }, 400);
    if (err instanceof SyntaxError) return c.json({ error: "bad_request", message: "invalid JSON" }, 400);
    console.error(err);
    return c.json({ error: "internal" }, 500);
  });

  const bearer = (c: Context) => c.req.header("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? null;

  /** Accepts an agent token (rmb_agent_…) or a person's session token (rmb_session_…). */
  const authAny = async (c: Context<Env>, next: () => Promise<void>) => {
    const token = bearer(c);
    if (!token) return c.json({ error: "unauthorized" }, 401, { "WWW-Authenticate": 'Bearer realm="remembrancer"' });
    if (!limiter.take(token)) return c.json({ error: "rate_limited" }, 429);
    if (token.startsWith("rmb_agent_")) {
      const caller = await ctx.accounts.callerForAgentToken(token);
      if (!caller) return c.json({ error: "unauthorized" }, 401);
      c.set("person", null);
      c.set("caller", caller);
    } else {
      const person = await ctx.accounts.personForSession(token);
      if (!person) return c.json({ error: "unauthorized" }, 401);
      c.set("person", person);
      c.set("caller", ctx.accounts.callerForPerson(person));
    }
    await next();
  };
  /** Management routes take a person's session only: agents can't change their own grants. */
  const authPerson = async (c: Context<Env>, next: () => Promise<void>) => {
    const token = bearer(c);
    const person = token?.startsWith("rmb_session_") ? await ctx.accounts.personForSession(token) : null;
    if (!person) return c.json({ error: "unauthorized" }, 401);
    if (!limiter.take(token!)) return c.json({ error: "rate_limited" }, 429);
    c.set("person", person);
    await next();
  };
  const me = (c: Context<Env>) => c.get("person") as Person;

  app.get("/healthz", async (c) => {
    await ctx.db.query("select 1");
    return c.json({ ok: true });
  });

  app.get("/v1/meta", async (c) =>
    c.json({
      name: "remembrancer",
      version: VERSION,
      mode: ctx.config.mode,
      signup_open: await ctx.accounts.signupAllowed(),
      billing_enabled: ctx.billing.enabled,
    }),
  );

  // ---- accounts ----
  app.post("/v1/auth/signup", async (c) => {
    const ip = c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
    if (!signupLimiter.take(ip)) return c.json({ error: "rate_limited" }, 429);
    const body = z.object({ email: z.string().email(), password: z.string(), name: z.string().min(1).max(100) }).parse(await c.req.json());
    const out = await ctx.accounts.signup(body);
    return c.json({ token: out.sessionToken, person_id: out.personId, tenant_id: out.tenantId, private_channel_id: out.channelId }, 201);
  });
  app.post("/v1/auth/login", async (c) => {
    const body = z.object({ email: z.string(), password: z.string() }).parse(await c.req.json());
    if (!signupLimiter.take(`login:${body.email.toLowerCase()}`)) return c.json({ error: "rate_limited" }, 429);
    return c.json({ token: await ctx.accounts.login(body.email, body.password) });
  });
  app.post("/v1/auth/logout", authPerson, async (c) => {
    await ctx.accounts.logout(bearer(c)!);
    return c.body(null, 204);
  });
  app.get("/v1/me", authPerson, (c) => c.json(me(c)));

  // ---- management (people only) ----
  app.get("/v1/principals", authPerson, async (c) => c.json(await ctx.accounts.listPrincipals(me(c))));
  app.post("/v1/principals", authPerson, async (c) => {
    const b = z.object({ kind: z.enum(["person", "agent"]), display_name: z.string().min(1).max(100) }).parse(await c.req.json());
    return c.json({ id: await ctx.accounts.createPrincipal(me(c), { kind: b.kind, displayName: b.display_name }) }, 201);
  });

  app.get("/v1/channels", authAny, async (c) => {
    const caller = c.get("caller");
    const all = (await ctx.accounts.listChannels(caller.tenantId)) as { member_ids: string[] }[];
    // Agents see only channels their person is in.
    return c.json(c.get("person") ? all : all.filter((ch) => ch.member_ids.includes(caller.personId)));
  });
  app.post("/v1/channels", authPerson, async (c) => {
    const b = z
      .object({ name: z.string().min(1).max(100), kind: z.enum(CHANNEL_KINDS), member_ids: z.array(z.string().uuid()).default([]) })
      .parse(await c.req.json());
    return c.json({ id: await ctx.accounts.createChannel(me(c), { name: b.name, kind: b.kind, memberIds: b.member_ids }) }, 201);
  });
  app.put("/v1/channels/:id/members", authPerson, async (c) => {
    const b = z.object({ member_ids: z.array(z.string().uuid()) }).parse(await c.req.json());
    await ctx.accounts.setChannelMembers(me(c), idParam(c), b.member_ids);
    return c.body(null, 204);
  });

  app.put("/v1/resource-access", authPerson, async (c) => {
    const b = z
      .object({ resource_server: z.string().min(1), resource_id: z.string().min(1), principal_ids: z.array(z.string().uuid()) })
      .parse(await c.req.json());
    await ctx.accounts.setResourceAccess(me(c), { resourceServer: b.resource_server, resourceId: b.resource_id, principalIds: b.principal_ids });
    return c.body(null, 204);
  });

  app.get("/v1/grants", authPerson, async (c) => c.json(await ctx.accounts.listGrants(me(c))));
  app.post("/v1/grants", authPerson, async (c) => {
    const b = z
      .object({
        agent_id: z.string().uuid(),
        person_id: z.string().uuid().optional(),
        default_channel_id: z.string().uuid().optional(),
        authorization_details: z.unknown().optional(),
        expires_in_days: z.number().int().min(1).max(3650).optional(),
      })
      .parse(await c.req.json());
    const g = await ctx.accounts.issueGrant(me(c), {
      agentId: b.agent_id, personId: b.person_id, defaultChannelId: b.default_channel_id,
      details: b.authorization_details, expiresInDays: b.expires_in_days,
    });
    return c.json({ id: g.id, token: g.token, authorization_details: g.details }, 201);
  });
  app.delete("/v1/grants/:id", authPerson, async (c) => {
    await ctx.accounts.revokeGrant(me(c), idParam(c));
    return c.body(null, 204);
  });

  // ---- owner review ----
  app.get("/v1/admin/memories", authPerson, async (c) =>
    c.json(await ctx.memories.listForOwner(me(c).tenantId, {
      status: c.req.query("status"), limit: Number(c.req.query("limit") ?? 50), offset: Number(c.req.query("offset") ?? 0),
    })),
  );
  app.post("/v1/admin/memories/:id/promote", authPerson, async (c) => {
    await ctx.memories.promote(me(c).tenantId, me(c).id, idParam(c));
    return c.body(null, 204);
  });
  app.delete("/v1/admin/memories/:id", authPerson, async (c) =>
    c.json(await ctx.memories.deleteAsOwner(me(c).tenantId, me(c).id, idParam(c), c.req.query("reason"))),
  );
  app.get("/v1/admin/decisions", authPerson, async (c) => c.json(await ctx.memories.decisions(me(c).tenantId, Number(c.req.query("limit") ?? 50))));
  app.get("/v1/admin/ledger/verify", authPerson, async (c) => {
    const broken = await verifyLedger(ctx.db, me(c).tenantId);
    return c.json({ intact: broken === null, first_broken_seq: broken });
  });
  app.get("/v1/admin/export", authPerson, async (c) => {
    c.header("content-disposition", 'attachment; filename="remembrancer-export.json"');
    return c.json({ exported_at: new Date().toISOString(), version: VERSION, memories: await ctx.memories.exportAll(me(c).tenantId) });
  });

  // ---- memory (agents and people) ----
  app.post("/v1/memories", authAny, async (c) => c.json(await ctx.memories.remember(c.get("caller"), await c.req.json()), 201));
  app.post("/v1/recall", authAny, async (c) => c.json(await ctx.memories.recall(c.get("caller"), await c.req.json())));
  app.delete("/v1/memories/:id", authAny, async (c) =>
    c.json(await ctx.memories.forget(c.get("caller"), { id: idParam(c), channel_id: c.req.query("channel_id"), reason: c.req.query("reason") })),
  );

  // ---- MCP ----
  app.all("/mcp", authAny, async (c) => handleMcp(ctx, c.get("caller"), c.req.raw));

  // ---- billing ----
  app.get("/v1/billing", authPerson, async (c) => c.json(await ctx.billing.status(me(c).tenantId)));
  app.post("/v1/billing/checkout", authPerson, async (c) => {
    const b = z.object({ plan: z.enum(["pro", "team"]) }).parse(await c.req.json());
    const [p] = await ctx.db.query<{ email: string | null }>("select email from principal where id = $1", [me(c).id]);
    return c.json(await ctx.billing.checkout(me(c).tenantId, p?.email ?? null, b.plan));
  });
  app.post("/v1/billing/portal", authPerson, async (c) => c.json(await ctx.billing.portal(me(c).tenantId)));
  app.post("/v1/billing/webhook", async (c) => {
    const sig = c.req.header("stripe-signature");
    if (!sig) return c.json({ error: "missing signature" }, 400);
    try {
      return c.json(await ctx.billing.webhook(await c.req.text(), sig));
    } catch (err) {
      if (err instanceof BadRequest) throw err;
      return c.json({ error: "invalid signature" }, 400);
    }
  });

  // ---- dashboard ----
  const indexHtml = readFileSync(join(publicDir, "index.html"), "utf8");
  app.get("/", (c) => c.html(indexHtml));

  return app;
}
