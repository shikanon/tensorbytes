import test from "node:test";
import assert from "node:assert/strict";
import { app } from "./server.js";
import { once } from "node:events";
const users = ["user", "operator", "admin", "other"].map((id) => ({
  role: id === "other" ? "user" : id,
  id,
  key: id.repeat(25),
}));
process.env.TEST_PROVIDER = "fixture";
const routes = [
  {
    id: "abc",
    model: "real",
    base: "https://unit.example/v1",
    env: "TEST_PROVIDER",
    input: 2,
    output: 4,
    vendor: "Mock",
    api: ["chat", "messages", "responses"],
  },
];
async function setup(t) {
  const server = app({ users, routes }, ":memory:", async (url, opts) => {
    const body = JSON.parse(opts.body);
    assert.equal(body.model, "real");
    assert.equal(opts.redirect, "error");
    if (url.endsWith("messages"))
      assert.equal(opts.headers["x-api-key"], "fixture");
    else assert.equal(opts.headers.authorization, "Bearer fixture");
    if (body.stream) return new Response("data: [DONE]\n\n");
    if (body.bad) return new Response("private", { status: 429 });
    return Response.json({
      model: "real",
      usage: { input_tokens: 3, output_tokens: 4 },
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return (path, body, i = 0) =>
    fetch("http://127.0.0.1:" + server.address().port + path, {
      method: body ? "POST" : "GET",
      headers: { authorization: "Bearer " + users[i]?.key },
      body: body ? JSON.stringify(body) : undefined,
    });
}
test("native APIs, cost and tenant isolation", async (t) => {
  const call = await setup(t);
  for (const path of ["chat/completions", "responses", "messages"])
    assert.equal((await call("/v1/" + path, { model: "abc" })).status, 200);
  const logs = (await (await call("/account")).json()).logs;
  assert.equal(logs.length, 3);
  assert.equal(logs[0].cost, 22);
  assert.equal((await (await call("/account", null, 3)).json()).logs.length, 0);
  assert.equal((await call("/account", null, 4)).status, 401);
});
test("only admin can suspend a route", async (t) => {
  const call = await setup(t);
  for (const i of [0, 1, 2])
    assert.equal(
      (await call("/admin/route", { id: "abc", pause: true }, i)).status,
      i === 2 ? 200 : 403,
    );
  assert.equal((await call("/v1/messages", { model: "abc" })).status, 400);
});
test("streams preserve bytes and omit unknown costs", async (t) => {
  const call = await setup(t);
  assert.equal(
    await (await call("/v1/responses", { model: "abc", stream: true })).text(),
    "data: [DONE]\n\n",
  );
  const [entry] = (await (await call("/account")).json()).logs;
  assert.equal(entry.cost, null);
  assert.ok(entry.first !== null);
});
test("provider errors are redacted", async (t) => {
  const call = await setup(t);
  const r = await call("/v1/messages", { model: "abc", bad: true });
  assert.equal(r.status, 429);
  assert.doesNotMatch(await r.text(), /private/);
});
test("MCP catalog does not expose provider configuration", async (t) => {
  const call = await setup(t);
  const r = await call("/mcp", {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "compare_models" },
  });
  const value = (await r.json()).result.content[0].text;
  assert.match(value, /abc/);
  assert.doesNotMatch(value, /fixture|unit.example|TEST_PROVIDER/);
});

async function listen(t, server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return (path, b, auth = false) =>
    fetch("http://127.0.0.1:" + server.address().port + "/api/v1/" + path, {
      method: b ? "POST" : "GET",
      headers: auth ? { "x-api-key": users[0].key } : {},
      body: JSON.stringify(b),
    });
}
test("local catalog covers each output and supports combined filters", async (t) => {
  const call = await listen(t, app());
  const { data } = await (await call("models")).json();
  assert.equal(data.length, 26);
  const subset = await (
    await call("models?type=image&country=US&vendor=OpenAI")
  ).json();
  assert.deepEqual(
    subset.data.map((x) => x.name),
    ["GPT Image 2.6"],
  );
  for (const r of data) {
    const res = await call(r.type, {
      model: r.id,
      input: "test",
      choices: ["A", "B"],
    });
    const body = await res.json();
    assert.equal(body.type, r.type);
    assert.equal(body.local, true);
    assert.ok(body.output);
  }
  assert.equal(
    (await call("image", { model: "suno", input: "test" })).status,
    400,
  );
  assert.equal(
    (await call("decision", { model: "tensorbytes-choice", input: "test" }))
      .status,
    400,
  );
});
test("native local paths return protocol-specific payloads", async (t) => {
  const call = await listen(t, app());
  const b = { messages: [{ role: "user", content: "hello" }] };
  assert.match(
    (await (await call("messages", { ...b, model: "claude-opus-5.5" })).json())
      .content[0].text,
    /hello/,
  );
  assert.match(
    (
      await (
        await call("chat/completions", { ...b, model: "gpt-6.3-astra" })
      ).json()
    ).choices[0].message.content,
    /hello/,
  );
  assert.equal(
    (
      await call("audio/speech", { input: "hello", model: "seed-tts-3.0" })
    ).headers.get("content-type"),
    "audio/wav",
  );
});
test("authenticated adapter forwards input and wraps media", async (t) => {
  const formats = ["image", "speech", "video", "music", "decision", "messages"];
  const mapped = formats.map((id) => ({ ...routes[0], id, api: [id] }));
  const call = await listen(
    t,
    app({ users, routes: mapped }, ":memory:", async (url, options) => {
      const b = JSON.parse(options.body);
      assert.equal(b.model, "real");
      assert.equal(b.messages?.[0]?.content ?? b.input ?? b.prompt, "hello");
      if (url.endsWith("/speech"))
        return new Response("audio", {
          headers: { "Content-Type": "audio/mpeg" },
        });
      if (url.endsWith("/messages"))
        return Response.json({ content: [{ text: "ok" }] });
      return Response.json({ url: "https://unit.example/file" });
    }),
  );
  assert.equal((await call("models")).status, 401);
  for (const [model, type] of Object.entries({
    speech: "audio",
    music: "audio",
    video: "video",
    image: "image",
    decision: "decision",
    messages: "text",
  })) {
    const v = await (
      await call(type, { model, input: "hello", choices: ["1", "2"] }, true)
    ).json();
    assert.equal(v.local, false);
    assert.equal(
      v.output.url ?? v.output,
      model === "speech"
        ? "data:audio/mpeg;base64,YXVkaW8="
        : model === "messages"
          ? "ok"
          : "https://unit.example/file",
    );
  }
});
