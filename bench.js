import { app } from "./server.js";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
const key = randomBytes(24).toString("hex");
process.env.BENCH_LOCAL = "fake";
const users = Array.from({ length: 8 }, (_, i) => ({
  id: String(i),
  role: "user",
  key: key + i,
}));
const routes = [
  {
    id: "local",
    model: "mock",
    base: "https://mock.invalid/v1",
    vendor: "local",
    env: "BENCH_LOCAL",
    api: ["chat"],
    input: 1,
    output: 2,
  },
];
const server = app({ users, routes }, ":memory:", async () =>
  Response.json({ usage: { prompt_tokens: 10, completion_tokens: 20 } }),
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
async function run(count) {
  const samples = [],
    start = performance.now();
  await Promise.all(
    users.map(async (user) => {
      for (let i = 0; i < count; i++) {
        const t = performance.now();
        const res = await fetch(
          "http://127.0.0.1:" + server.address().port + "/v1/chat/completions",
          {
            method: "POST",
            headers: {
              authorization: "Bearer " + user.key,
              "content-type": "application/json",
            },
            body: JSON.stringify({
              model: "local",
              messages: [{ role: "user", content: "hi" }],
            }),
          },
        );
        if (!res.ok) throw Error(String(res.status));
        await res.json();
        samples.push(performance.now() - t);
      }
    }),
  );
  const seconds = (performance.now() - start) / 1000;
  samples.sort((a, b) => a - b);
  return {
    requests: samples.length,
    rps: Math.round(samples.length / seconds),
    p50ms: samples[Math.ceil(samples.length * 0.5) - 1],
    p95ms: samples[Math.ceil(samples.length * 0.95) - 1],
  };
}
try {
  await run(20);
  console.log(await run(250));
} finally {
  server.close();
}
