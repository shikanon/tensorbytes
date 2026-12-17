# TensorBytes

让每一次大模型调用都能比较价格、追溯渠道、核对用量。

TensorBytes 是一个面向开发者和 Agent 的大模型交易平台原型。相同模型可以有多条报价，调用时明确选择渠道，网关不会静默替换供应商。当前实现覆盖选购、试用、调用、估算费用与运营管理，尚未开放资金交易。

![模型市场与厂商筛选](docs/market.png)

## 本地运行

使用 Node.js 24，无需安装第三方依赖。

```sh
git clone https://github.com/shikanon/tensorbytes.git
cd tensorbytes
npm run setup
npm start
```

打开 http://127.0.0.1:8787 。首次 setup 创建本机 config.json，重复执行不会覆盖。点击控制台，输入对应 users 条目的 key。页面仅在内存中使用平台密钥。

| 角色 | 权限 |
| --- | --- |
| user | 调用、测试、查看自己的最近 100 条记录 |
| operator | 另可查看全平台最近调用与渠道表现 |
| admin | 另可查看账号列表、暂停或恢复真实渠道 |

## 按输出类型调用

参考 [OpenRouter Quickstart](https://openrouter.ai/docs/quickstart) 的客户端接入方式。OpenAI SDK 的 base_url 设为 http://127.0.0.1:8787/api/v1，Anthropic SDK 的 base_url 设为 http://127.0.0.1:8787/api。兼容路径同时接受 /v1 和 /api/v1 前缀，使用 Bearer 平台密钥或 x-api-key。不同协议按渠道选择，不自动跨协议翻译。

配置为空时，以下请求可以直接运行。此时只开放本地模型测试调用，控制台与 MCP 仍需平台密钥。

```sh
curl 'http://127.0.0.1:8787/api/v1/models?type=image&country=US&vendor=OpenAI'
curl http://127.0.0.1:8787/api/v1/text -H 'Content-Type: application/json' -d '{"model":"gpt-6.3-astra","input":"你好"}'
```

| TensorBytes POST | 兼容或适配入口 | input 内容 | 输出 |
| --- | --- | --- | --- |
| /api/v1/text | chat/completions、responses、messages | 单轮文本 | 字符串 |
| /api/v1/image | images/generations | 画面描述 | 首张图片 URL 或 data URL |
| /api/v1/video | videos | 镜头描述 | 视频 URL 或任务对象 |
| /api/v1/audio | audio/speech、audio/music | 朗读文本或音乐提示 | 音频 URL 或 data URL |
| /api/v1/decision | decisions | 目标和独立的 choices 字段 | 选择结果与理由 |

统一请求使用 model、input 和可选的 options 对象。决策额外传 choices 字符串数组，至少两项。响应包含 type、model、local、output，若有上游信息则附带 reported_model 和 usage。多轮对话、工具和 SSE 通过原生文本协议调用。原生语音入口支持二进制返回。视频、音乐和决策采用 JSON 适配约定，异步任务仅返回提交结果，未实现轮询。非文本费用暂不自动核算。

本地目录里的型号为产品展示名称，未认证厂商可用性。国家按开发厂商归属分类，非数据驻留地。测试接口只回显文本、返回固定图片、波形短片、测试音或旋律。TensorBytes Choice 是本地决策规则，固定选择首项。本地请求不评分、不计费、不写入线上渠道指标。媒体相对地址以服务根地址解析。

## 接入真实渠道

1. 从 routes.example.json 中选择所需条目，放进 config.json 的 routes 数组。空数组进入本地测试模式，体验与抽测均不发送推理请求。
2. 核对供应商实际可用的模型 ID、API 前缀、协议和报价。api 数组的第一项决定统一接口所用协议，同一渠道只允许一种输出类型。vendor 填开发厂商，country 使用 CN 或 US。模板仅说明配置格式，示例不代表最新价格或模型可用性。下游需替换占位域名和模型 ID，并确保服务端支持表中对应的 JSON 路径，使用独立密钥。只配置可信 HTTPS 地址，密钥和请求数据将发往该地址。
3. 通过运行环境设置 env 对应的上游密钥并重启。不要把密钥写进示例文件。渠道 ID 是稳定的账单标识，切换供应商时请新建 ID。
4. 将用户平台密钥放入客户端环境变量 TB_KEY。下面以启用 gpt-direct 为例，第二条请求可能产生费用。

```sh
curl http://127.0.0.1:8787/v1/models -H "Authorization: Bearer $TB_KEY"
curl http://127.0.0.1:8787/v1/chat/completions \
  -H "Authorization: Bearer $TB_KEY" -H 'Content-Type: application/json' \
  -d '{"model":"gpt-direct","messages":[{"role":"user","content":"你好"}],"stream":true}'
```

| 入口 | 能力 |
| --- | --- |
| GET /catalog | 公开报价、渠道可用性、测试题与延迟 |
| GET /v1/models | 已配置且未暂停的渠道 ID |
| POST /v1/chat/completions | OpenAI 兼容聊天、工具调用与流式透传 |
| POST /v1/responses | Responses 原生透传 |
| POST /v1/messages | Anthropic Messages 原生透传，支持 x-api-key |
| POST /mcp | 无状态 JSON-RPC 子集，支持 initialize、ping、tools/list、tools/call，工具 compare_models |
| GET /account | 按角色展示记录 |
| POST /admin/route | 管理员发送 {"id":"gpt-direct","pause":true} 暂停渠道 |

网关把 model 从渠道 ID 映射为上游模型名，保留上游返回的模型标识。协议之间不自动转换。MCP 仅提供比价工具，尚未实现 A2A 或完整的 Agent 会话管理。

## 如何解读数据

- 官方直连标签按内置 API 基址精确匹配。下游标签表示地址未命中列表。标签无法证明权重、版本或转售授权。
- 验真页用算术、字符串反转、JSON 提取三道公开题检查行为，同时展示上游自报标识。答案可被预置，别名也可能导致标识差异。只能用来发现异常。
- 估算费用为输入和输出 token 数分别乘以每百万单价后求和，四舍五入到微元。未区分缓存、阶梯和多模态价格。流式或缺少用量时留空。SQLite 记录元数据，不保存提示词与回复正文。
- 最近 100 次渠道调用中，仅成功请求进入 P95。首包指网关收到首个流式数据块，可能仅含元数据。总耗时包含上游生成和流式转发。每个用户最多 8 个并发上游调用，超时 120 秒。

## 测试和性能

运行 npm test 执行模拟上游的集成测试。运行 node bench.js 复现本地回环基准。一次 Apple Silicon、Node 24.23.0 测试中，8 个并发客户端预热 160 次后发送 2,000 个短请求，约 8,977 请求/秒，P50 0.75 ms，P95 1.74 ms。使用进程内模拟上游、内存 SQLite，包含本地 HTTP 客户端开销，不含真实推理、外网、TLS 与磁盘持久化。不能据此推断线上容量。

## 上线前

当前仅绑定本机。正式经营前需要完成供应商授权核验、密钥托管和轮换、租户预算与限流、流式用量对账、充值退款与结算、操作审计及真实供应商压测。请勿直接暴露本机服务到公网。
