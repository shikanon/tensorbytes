export const paths = {
  chat: "/v1/chat/completions",
  messages: "/v1/messages",
  responses: "/v1/responses",
  image: "/v1/images/generations",
  video: "/v1/videos",
  speech: "/v1/audio/speech",
  music: "/v1/audio/music",
  decision: "/v1/decisions",
};
export const types = {
  text: ["chat", "messages", "responses"],
  image: ["image"],
  video: ["video"],
  audio: ["speech", "music"],
  decision: ["decision"],
};
export const units = {
  text: "百万 tokens",
  image: "张",
  video: "秒",
  speech: "千字符",
  music: "首",
  decision: "次",
};
const providers = [
  ["Anthropic", "US", "messages", "Claude Fable 5.2", "Claude Opus 5.5"],
  ["OpenAI", "US", "chat", "GPT-6.3 Astra", "GPT-6.2 Sol"],
  ["Google", "US", "chat", "Gemini 4 Neon", "Gemini 4 Carbon"],
  ["DeepSeek", "CN", "chat", "DeepSeek"],
  ["阿里巴巴", "CN", "chat", "Qwen"],
  ["月之暗面", "CN", "chat", "Kimi"],
  ["智谱", "CN", "chat", "GLM"],
  ["字节跳动", "CN", "chat", "豆包"],
  ["OpenAI", "US", "image", "GPT Image 2.6"],
  ["Google", "US", "image", "Nano Banana 3"],
  ["字节跳动", "CN", "image", "Seedream 5.5"],
  ["字节跳动", "CN", "video", "Seedance 2.5", "Seedance 2.0"],
  ["快手", "CN", "video", "Kling 4.5 Preview"],
  ["阿里巴巴", "CN", "video", "HappyWan"],
  ["Sand AI", "CN", "video", "MAGI-2"],
  ["字节跳动", "CN", "speech", "Seed-TTS 3.0"],
  ["Google", "US", "speech", "Gemini 3.8 Flash TT"],
  ["Suno", "US", "music", "Suno"],
  ["Google", "US", "music", "Google Lyria"],
  ["ElevenLabs", "US", "music", "Eleven Music"],
  ["MiniMax", "CN", "music", "MiniMax Music"],
  ["TensorBytes", "local", "decision", "TensorBytes Choice"],
];
export const typeOf = (api) =>
  Object.keys(types).find((t) => types[t].includes(api));
export const localRoutes = providers.flatMap(
  ([vendor, country, format, ...names]) =>
    names.map((model) => ({
      id:
        model === "豆包" ? "doubao" : model.toLowerCase().replaceAll(" ", "-"),
      model,
      vendor,
      country,
      base: "https://local.invalid/v1",
      api:
        format === "chat" && vendor === "OpenAI"
          ? ["chat", "responses"]
          : [format],
      input: 0,
      output: 0,
    })),
);
export function adapt(type, b, r) {
  if (typeof b.input !== "string" || !b.input.trim() || b.input.length > 64000)
    return;
  const api = r.api[0],
    { model, input, options = {} } = b;
  if (
    !options ||
    Array.isArray(options) ||
    typeof options !== "object" ||
    options.stream
  )
    return;
  const body = { ...options, model };
  if (type === "decision") {
    if (
      !Array.isArray(b.choices) ||
      b.choices.length < 2 ||
      b.choices.length > 50 ||
      !b.choices.every((x) => typeof x === "string" && x.trim())
    )
      return;
    return { ...body, input, choices: b.choices };
  }
  if (["chat", "messages"].includes(api))
    return {
      max_tokens: 512,
      ...body,
      messages: [{ role: "user", content: input }],
    };
  return {
    ...body,
    [["speech", "responses"].includes(api) ? "input" : "prompt"]: input,
  };
}
export function normalize(type, out) {
  if (type === "text")
    return (
      out.choices?.[0]?.message?.content ??
      out.content?.[0]?.text ??
      out.output?.find((x) => x.type === "message")?.content?.[0]?.text ??
      out
    );
  if (type === "image" && out.data?.[0]?.b64_json)
    return { url: "data:image/png;base64," + out.data[0].b64_json };
  return out.data?.[0] ?? out;
}
function tone(music) {
  const size = 32000,
    buf = Buffer.alloc(44 + 2 * size);
  buf.write("RIFF");
  buf.writeUInt32LE(buf.length - 8, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16000, 24);
  buf.writeUInt32LE(32000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(size * 2, 40);
  for (let i = 0; i < size; i++) {
    const f = music
      ? [262, 330, 392, 523, 494, 392, 330, 262][Math.floor(i / 4000)]
      : 440;
    buf.writeInt16LE(
      Math.round(
        7200 *
          Math.sin((2 * Math.PI * f * i) / 16000) *
          Math.sin((Math.PI * (i % 4000)) / 4000),
      ),
      44 + i * 2,
    );
  }
  return buf;
}
export function mock(api, b, r) {
  const text = "本地回显 · " + (b.messages?.at(-1)?.content ?? b.input ?? "");
  const model = r.model;
  switch (api) {
    case "chat":
      return {
        model,
        object: "chat.completion",
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: text },
            finish_reason: "stop",
          },
        ],
      };
    case "messages":
      return {
        model,
        type: "message",
        role: "assistant",
        content: [{ type: "text", text }],
      };
    case "responses":
      return {
        model,
        output: [
          {
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text }],
          },
        ],
      };
    case "image":
      return { data: [{ url: "/landscape.svg" }] };
    case "video":
      return { status: "completed", url: "/wave.webm" };
    case "decision":
      return {
        choice: b.choices[0],
        reason: "本地规则固定返回第一项，仅用于检查数据格式。",
      };
    default:
      return tone(api === "music");
  }
}
