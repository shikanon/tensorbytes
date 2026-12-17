import { createServer } from "node:http";
import { readFileSync, existsSync, mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { once } from "node:events";
import { pathToFileURL } from "node:url";
const read = (p) => JSON.parse(readFileSync(p));
const paths = {
  chat: "/v1/chat/completions",
  responses: "/v1/responses",
  messages: "/v1/messages",
};
const examples = read("routes.example.json");
const direct = new Set(examples.slice(0, -1).map((r) => r.base));
const probes = [
  ["仅输出 173 + 269 的结果", "442"],
  ["Reverse the ASCII string b7F9q. Reply only with the result.", "q9F7b"],
  ['仅返回以下 JSON 对象中 k 的值 {"k":"T8r2"}', "T8r2"],
];
function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}
export function app(
  { users = [], routes = [] } = {},
  file = ":memory:",
  transport = fetch,
) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS calls(uid TEXT,rid TEXT,at INTEGER,code INTEGER,ms INTEGER,first INTEGER,tin INTEGER,tout INTEGER,cost INTEGER);
 CREATE INDEX IF NOT EXISTS history ON calls(uid,at);
 CREATE TABLE IF NOT EXISTS disabled(id TEXT PRIMARY KEY);`);
  const paused = (id) =>
    !!db.prepare("SELECT id FROM disabled WHERE id=?").get(id);
  const demo = !routes.length;
  if (demo) routes = examples;
  const keys = new Map();
  for (const u of users) {
    if (
      !u.id ||
      !u.key ||
      u.key.length < 24 ||
      keys.has(u.key) ||
      !["user", "operator", "admin"].includes(u.role)
    )
      throw Error("Invalid user");
    keys.set(u.key, u);
  }
  if (new Set(users.map((u) => u.id)).size !== users.length)
    throw Error("Duplicate user");
  if (new Set(routes.map((r) => r.id)).size !== routes.length)
    throw Error("Duplicate route");
  for (const r of routes) {
    const url = new URL(r.base);
    if (
      url.protocol !== "https:" ||
      url.search ||
      url.hash ||
      url.username ||
      url.password ||
      !/^[-\w.]+$/.test(r.id) ||
      !r.model ||
      !r.api?.length ||
      !r.api.every((a) => Object.hasOwn(paths, a)) ||
      ![r.input, r.output].every((v) => Number.isFinite(v) && v >= 0)
    )
      throw Error("Invalid route");
  }
  const available = (r) => !demo && !!process.env[r.env] && !paused(r.id);
  function catalog() {
    return routes.map(({ id, model, vendor, input, output, api, base }, i) => {
      const logs = db
        .prepare(
          "SELECT ms,first,code FROM calls WHERE rid=? ORDER BY rowid DESC LIMIT 100",
        )
        .all(id);
      const p95 = (k) => {
        const a = logs
          .filter((x) => x.code === 200 && x[k] != null)
          .map((x) => x[k])
          .sort((a, b) => a - b);
        return a[Math.ceil(a.length * 0.95) - 1] ?? null;
      };
      return {
        id,
        model,
        vendor,
        input,
        output,
        api,
        direct: direct.has(base),
        ready: available(routes[i]),
        paused: paused(id),
        n: logs.length,
        p95: demo ? [420, 198, 277, 223, 581, 342][i] : p95("ms"),
        first: p95("first"),
      };
    });
  }
  const active = new Map();
  return createServer(async (req, res) => {
    const path = req.url.split("?")[0];
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; frame-ancestors 'none'; base-uri 'none'",
    );
    res.setHeader("Cache-Control", "no-store");
    const json = (v, s = 200) => {
      res.writeHead(s, { "Content-Type": "application/json" });
      res.end(JSON.stringify(v));
    };
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    let release;
    try {
      if (
        req.method === "GET" &&
        ["/", "/app.js", "/style.css"].includes(path)
      ) {
        res.setHeader(
          "Content-Type",
          {
            "/": "text/html",
            "/app.js": "text/javascript",
            "/style.css": "text/css",
          }[path] + "; charset=utf-8",
        );
        return res.end(
          readFileSync("public" + (path === "/" ? "/index.html" : path)),
        );
      }
      if (path === "/catalog") return json({ demo, routes: catalog(), probes });
      const u = keys.get(
        req.headers.authorization?.replace(/^Bearer /, "") ||
          req.headers["x-api-key"],
      );
      if (!u) fail(401, "需要有效的平台密钥");
      if (path === "/v1/models")
        return json({
          object: "list",
          data: routes
            .filter(available)
            .map((r) => ({ id: r.id, object: "model", owned_by: r.vendor })),
        });
      if (path === "/account") {
        const own = u.role === "user";
        return json({
          id: u.id,
          role: u.role,
          users:
            u.role === "admin"
              ? users.map(({ id, role }) => ({ id, role }))
              : undefined,
          logs: db
            .prepare(
              "SELECT * FROM calls " +
                (own ? "WHERE uid=?" : "") +
                " ORDER BY rowid DESC LIMIT 100",
            )
            .all(...(own ? [u.id] : [])),
        });
      }
      if (req.method !== "POST") fail(405, "POST required");
      const chunks = [];
      let n = 0;
      for await (const c of req) {
        if ((n += c.length) > 2e6) fail(413, "Payload too large");
        chunks.push(c);
      }
      let b;
      try {
        b = JSON.parse(Buffer.concat(chunks));
      } catch {
        fail(400, "Invalid JSON");
      }
      if (!b || typeof b !== "object" || Array.isArray(b))
        fail(400, "Invalid request");
      if (path === "/admin/route") {
        if (u.role !== "admin") fail(403, "仅超级管理员可操作");
        if (
          demo ||
          !routes.some((r) => r.id === b.id) ||
          typeof b.pause !== "boolean"
        )
          fail(400, "Invalid route");
        db.prepare(
          b.pause
            ? "INSERT OR IGNORE INTO disabled VALUES(?)"
            : "DELETE FROM disabled WHERE id=?",
        ).run(b.id);
        return json({ ok: true });
      }
      const rpc = (result) => json({ jsonrpc: "2.0", id: b.id, result });
      if (path === "/mcp") {
        if (b.method === "initialize")
          return rpc({
            protocolVersion: "2025-03-26",
            capabilities: { tools: {} },
            serverInfo: { name: "tensorbytes", version: "0.1.0" },
          });
        if (b.method === "notifications/initialized") {
          res.writeHead(202);
          return res.end();
        }
        if (b.method === "ping") return rpc({});
        if (b.method === "tools/list")
          return rpc({
            tools: [
              {
                name: "compare_models",
                description:
                  "List prices per million tokens in CNY and latency in ms",
                inputSchema: { type: "object", properties: {} },
              },
            ],
          });
        if (b.method === "tools/call" && b.params?.name === "compare_models")
          return rpc({
            content: [
              {
                type: "text",
                text: JSON.stringify({ demo, routes: catalog() }),
              },
            ],
          });
        return json({
          jsonrpc: "2.0",
          id: b.id,
          error: { code: -32601, message: "Unknown method or tool" },
        });
      }
      const api = Object.keys(paths).find((k) => paths[k] === path);
      if (!api) fail(404, "Unknown API");
      const r = routes.find((r) => r.id === b.model);
      if (!r || !available(r) || !r.api.includes(api))
        fail(400, "渠道不可用或协议不匹配");
      if ((active.get(u.id) || 0) >= 8) fail(429, "并发超限");
      active.set(u.id, (active.get(u.id) || 0) + 1);
      release = () => active.set(u.id, active.get(u.id) - 1);
      const start = performance.now(),
        elapsed = () => Math.round(performance.now() - start);
      let code = 502,
        first = null,
        tin = null,
        tout = null;
      try {
        const secret = process.env[r.env];
        const upstream = await transport(r.base + path.slice(3), {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(120000),
          ]),
          headers: {
            "content-type": "application/json",
            ...(api === "messages"
              ? { "x-api-key": secret, "anthropic-version": "2023-06-01" }
              : { authorization: "Bearer " + secret }),
          },
          body: JSON.stringify({ ...b, model: r.model }),
        });
        if (upstream.status !== 200) {
          code = upstream.status;
          await upstream.body?.cancel();
          fail(code >= 400 ? code : 502, "上游请求失败");
        }
        if (b.stream) {
          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "X-Accel-Buffering": "no",
          });
          for await (const chunk of upstream.body) {
            first ??= elapsed();
            if (!res.write(chunk))
              await once(res, "drain", { signal: controller.signal });
          }
          res.end();
        } else {
          const out = await upstream.json(),
            usage = out.usage || {};
          const a = usage.prompt_tokens ?? usage.input_tokens,
            z = usage.completion_tokens ?? usage.output_tokens;
          if ([a, z].every((x) => Number.isSafeInteger(x) && x >= 0)) {
            tin = a;
            tout = z;
          }
          json(out);
        }
        code = 200;
      } finally {
        db.prepare("INSERT INTO calls VALUES(?,?,?,?,?,?,?,?,?)").run(
          u.id,
          r.id,
          Date.now(),
          controller.signal.aborted && code !== 200 ? 499 : code,
          elapsed(),
          first,
          tin,
          tout,
          tin === null ? null : Math.round(tin * r.input + tout * r.output),
        );
      }
    } catch (e) {
      if (res.headersSent) res.destroy();
      else
        json(
          { error: { message: e.status ? e.message : "网关请求失败" } },
          e.status || 502,
        );
    } finally {
      release?.();
    }
  }).on("close", () => db.close());
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  mkdirSync("data", { recursive: true });
  const port = Number(process.env.PORT || 8787);
  app(
    existsSync("config.json") ? read("config.json") : {},
    "data/usage.sqlite",
  ).listen(port, "127.0.0.1", () => console.log("http://127.0.0.1:" + port));
}
