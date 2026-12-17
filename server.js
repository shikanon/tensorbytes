import { createServer } from "node:http";
import { readFileSync, existsSync, mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { once } from "node:events";
import { pathToFileURL } from "node:url";
const read = (p) => JSON.parse(readFileSync(p));
import {
  paths,
  types,
  typeOf,
  localRoutes,
  units,
  adapt,
  mock,
  normalize,
} from "./modalities.js";
const examples = read("routes.example.json");
const direct = new Set(examples.slice(0, 5).map((r) => r.base));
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
 CREATE INDEX IF NOT EXISTS per_route ON calls(rid); CREATE INDEX IF NOT EXISTS history ON calls(uid,at);
 CREATE TABLE IF NOT EXISTS disabled(id TEXT PRIMARY KEY);`);
  const paused = (id) =>
    !!db.prepare("SELECT id FROM disabled WHERE id=?").get(id);
  const local = !routes.length;
  if (local) routes = localRoutes;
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
      !/^[-\w.]+(\/[-\w.]+)?$/.test(r.id) ||
      !r.model ||
      !r.vendor ||
      !Array.isArray(r.api) ||
      !r.api.every((a) => typeOf(a) === typeOf(r.api[0])) ||
      !r.api?.length ||
      !r.api.every((a) => Object.hasOwn(paths, a)) ||
      ![r.input, r.output].every((v) => Number.isFinite(v) && v >= 0)
    )
      throw Error("Invalid route");
  }
  const available = (r) => (local || !!process.env[r.env]) && !paused(r.id);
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
      const type = typeOf(api[0]);
      const country =
        routes[i].country ??
        {
          OpenAI: "US",
          Anthropic: "US",
          Google: "US",
          DeepSeek: "CN",
          Alibaba: "CN",
        }[vendor] ??
        "unknown";
      return {
        type,
        country,
        unit: units[type] ?? units[api[0]],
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
        p95: p95("ms"),
        first: p95("first"),
      };
    });
  }
  const active = new Map();
  return createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const path = url.pathname.replace(/^\/api\/v1\//, "/v1/");
    const filtered = () =>
      catalog().filter((r) =>
        ["type", "country", "vendor"].every(
          (k) => !url.searchParams.has(k) || r[k] === url.searchParams.get(k),
        ),
      );
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; media-src 'self' blob: data: https:; img-src 'self' data: https:; frame-ancestors 'none'; base-uri 'none'",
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
        ["/", "/app.js", "/style.css", "/wave.webm", "/landscape.svg"].includes(
          path,
        )
      ) {
        res.setHeader(
          "Content-Type",
          {
            "/": "text/html",
            "/wave.webm": "video/webm",
            "/landscape.svg": "image/svg+xml",
            "/app.js": "text/javascript",
            "/style.css": "text/css",
          }[path] + "; charset=utf-8",
        );
        return res.end(
          readFileSync("public" + (path === "/" ? "/index.html" : path)),
        );
      }
      if (path === "/catalog")
        return json({ local, routes: filtered(), probes, paths });
      const u =
        local &&
        !req.headers.authorization &&
        !req.headers["x-api-key"] &&
        path.startsWith("/v1/")
          ? { id: "local-guest", role: "user" }
          : keys.get(
              req.headers.authorization?.replace(/^Bearer /, "") ||
                req.headers["x-api-key"],
            );
      if (!u) fail(401, "需要有效的平台密钥");
      if (path === "/v1/models")
        return json({
          object: "list",
          local,
          data: filtered()
            .filter((r) => r.ready)
            .map((r) => ({
              id: r.id,
              object: "model",
              owned_by: r.vendor,
              name: r.model,
              country: r.country,
              type: r.type,
              api: r.api,
              unit: r.unit,
            })),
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
          local ||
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
                  "List models, vendors, output units, prices in CNY and latency in ms",
                inputSchema: { type: "object", properties: {} },
              },
            ],
          });
        if (b.method === "tools/call" && b.params?.name === "compare_models")
          return rpc({
            content: [
              {
                type: "text",
                text: JSON.stringify({ local, routes: catalog() }),
              },
            ],
          });
        return json({
          jsonrpc: "2.0",
          id: b.id,
          error: { code: -32601, message: "Unknown method or tool" },
        });
      }
      const type = Object.keys(types).find((t) => path === "/v1/" + t);
      const r = routes.find((r) => r.id === b.model);
      const api = type
        ? r?.api[0]
        : Object.keys(paths).find((k) => paths[k] === path);
      if (
        !api ||
        !r ||
        !available(r) ||
        !r.api.includes(api) ||
        (type && typeOf(api) !== type)
      )
        fail(400, "渠道不可用或协议不匹配");
      if (type) {
        b = adapt(type, b, r);
        if (!b) fail(400, "请检查 input、options 或 choices");
      }
      if (
        api === "decision" &&
        (!Array.isArray(b.choices) || b.choices.length < 2)
      )
        fail(400, "需要候选项");
      if (b.stream && (local || !types.text.includes(api)))
        fail(400, "此路径不支持流式请求");
      function respond(out) {
        if (Buffer.isBuffer(out)) {
          if (!type) {
            res.writeHead(200, { "Content-Type": "audio/wav" });
            return res.end(out);
          }
          out = { url: "data:audio/wav;base64," + out.toString("base64") };
        }
        return json(
          type
            ? {
                type,
                model: r.id,
                local,
                reported_model: out.model,
                output: normalize(type, out),
                usage: out.usage,
              }
            : out,
        );
      }
      if (local) {
        res.setHeader("X-TensorBytes-Source", "local");
        return respond(mock(api, b, r));
      }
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
        const upstream = await transport(r.base + paths[api].slice(3), {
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
        if (!upstream.ok) {
          code = upstream.status;
          await upstream.body?.cancel();
          fail(code >= 400 ? code : 502, "上游请求失败");
        }
        const mime = upstream.headers.get("content-type")?.split(";")[0] || "";
        const audio =
          typeOf(api) === "audio" &&
          (mime.startsWith("audio/") || mime === "application/octet-stream");
        if (audio && type) {
          const bytes = Buffer.from(await upstream.arrayBuffer());
          respond({
            url:
              "data:" +
              (mime.startsWith("audio/") ? mime : "audio/mpeg") +
              ";base64," +
              bytes.toString("base64"),
          });
        } else if (b.stream || audio) {
          res.writeHead(200, {
            "Content-Type": audio ? mime : "text/event-stream",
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
          respond(out);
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
          tin === null || typeOf(api) !== "text"
            ? null
            : Math.round(tin * r.input + tout * r.output),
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
