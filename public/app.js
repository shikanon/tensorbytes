const $ = (s) => document.querySelector(s),
  view = $("#view"),
  dialog = $("dialog");
const esc = (v) =>
  String(v)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
let key = "",
  data,
  me,
  tab = "market",
  selected;
const c = $("canvas"),
  ctx = c.getContext("2d");
c.width = 1100;
c.height = 460;
for (let j = 0; j < 44; j++) {
  ctx.beginPath();
  for (let i = 0; i < 165; i++) {
    const x = i * 7,
      y =
        235 +
        j * 6 +
        Math.sin(i / 22 + j / 18) * 70 -
        220 * Math.exp(-((i - 103 + j * 0.7) ** 2) / 600);
    ctx.lineTo(x, y);
  }
  ctx.strokeStyle = "rgba(127,255,183," + (0.85 - j * 0.016) + ")";
  ctx.lineWidth = 1.6;
  ctx.stroke();
}
async function request(path, body) {
  const res = await fetch(path, {
    method: body ? "POST" : "GET",
    headers: {
      ...(key ? { authorization: "Bearer " + key } : {}),
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const v = await res.json();
  if (!res.ok) throw Error(v.error.message);
  return v;
}
async function refresh() {
  data = await request("/catalog");
  $("#mode").textContent = data.local
    ? "●  本地测试  /  不计费"
    : "●  渠道市场  /  运营方报价";
}
const table = (headers, rows) =>
  '<div class="box"><table><thead><tr>' +
  headers.map((x) => "<th>" + x + "</th>").join("") +
  "</tr></thead><tbody>" +
  rows
    .map((r) => "<tr>" + r.map((v) => "<td>" + v + "</td>").join("") + "</tr>")
    .join("") +
  "</tbody></table></div>";
const labels = {
  text: "文本",
  image: "图片",
  video: "视频",
  audio: "语音",
  decision: "决策",
};
const countries = { US: "美国", CN: "中国", local: "本地", unknown: "未标注" };
const kind = (r) =>
  r.type === "audio"
    ? r.api[0] === "music"
      ? "音乐"
      : "语音合成"
    : labels[r.type];
let mode = "text",
  filters = {};
function chips(id, title, values, current) {
  return (
    '<div class="chips" id="' +
    id +
    '"><span>' +
    title +
    "</span>" +
    Object.entries(values)
      .map(
        ([k, v]) =>
          '<button class="' +
          (current === k ? "on" : "") +
          '" data-value="' +
          esc(k) +
          '">' +
          esc(v) +
          "</button>",
      )
      .join("") +
    "</div>"
  );
}
function market() {
  const group = data.routes.filter((r) => r.type === mode);
  const vendors = Object.fromEntries(group.map((r) => [r.vendor, r.vendor]));
  const nations = Object.fromEntries(
    group.map((r) => [r.country, countries[r.country] || r.country]),
  );
  view.innerHTML =
    '<div class="row"><h2>模型市场 <small id="count"></small></h2><input id="search" placeholder="搜索模型、厂商或 ID" aria-label="搜索"><select id="channel" aria-label="渠道"><option>全部渠道</option><option>官方直连</option><option>下游渠道</option></select><select id="sort" aria-label="排序"><option>默认排序</option><option>输入价最低</option><option>输出价最低</option><option>延迟最低</option></select></div>' +
    '<div class="filters">' +
    chips("type", "输出类型", labels, mode) +
    chips("vendor", "厂商", { "": "全部", ...vendors }, filters.vendor || "") +
    chips(
      "country",
      "国家",
      { "": "全部", ...nations },
      filters.country || "",
    ) +
    (mode === "audio"
      ? chips(
          "format",
          "音频类型",
          { "": "全部", speech: "语音合成", music: "音乐" },
          filters.format || "",
        )
      : "") +
    '</div><div id="list"></div><p>单价为人民币，文本按百万 tokens 计。P95 取最近 100 次调用中的成功样本。国家按厂商归属标注，与服务部署位置无关。</p>';
  const q = $("#search"),
    sort = $("#sort"),
    channel = $("#channel");
  channel.hidden = sort.hidden = data.local;
  function draw() {
    const rows = group.filter(
      (r) =>
        Object.entries(filters).every(
          ([k, v]) => !v || (k === "format" ? r.api.includes(v) : r[k] === v),
        ) &&
        [r.model, r.id, r.vendor]
          .join(" ")
          .toLowerCase()
          .includes(q.value.toLowerCase().trim()) &&
        (!channel.selectedIndex || r.direct === (channel.selectedIndex === 1)),
    );
    const field = ["", "input", "output", "p95"][sort.selectedIndex];
    if (field)
      rows.sort((a, b) =>
        field !== "p95" && a.unit !== b.unit
          ? a.unit.localeCompare(b.unit)
          : (a[field] ?? Infinity) - (b[field] ?? Infinity),
      );
    $("#count").textContent = rows.length + " 个渠道";
    const heading = ["模型", "厂商 / 国家", "输出", "计价单位", "协议", "操作"];
    if (!data.local)
      heading.splice(2, 3, "渠道", "输入 / 输出单价", "P95 耗时");
    $("#list").innerHTML = rows.length
      ? table(
          heading,
          rows.map((r) => [
            "<i>" + esc(r.vendor[0]) + "</i><b>" + esc(r.model) + "</b>",
            esc(r.vendor) + " · " + esc(countries[r.country] || r.country),
            ...(data.local
              ? [
                  "<em>" + kind(r) + "</em>",
                  esc(r.unit),
                  esc(r.api.join(" / ")),
                ]
              : [
                  r.direct ? "官方直连" : "下游渠道",
                  (r.type === "text" ? "¥" + r.input + " / " : "") +
                    "¥" +
                    r.output +
                    " / " +
                    esc(r.unit),
                  r.p95 == null ? "—" : r.p95 + " ms",
                ]),
            r.ready
              ? '<button data-route="' + esc(r.id) + '">体验 ↗</button>'
              : r.paused
                ? "已暂停"
                : "未配置",
          ]),
        )
      : "<article>没有符合条件的渠道，请调整筛选条件。</article>";
  }
  q.oninput = sort.onchange = channel.onchange = draw;
  view.querySelectorAll(".chips").forEach(
    (el) =>
      (el.onclick = (e) => {
        const v = e.target.dataset.value;
        if (v === undefined) return;
        if (el.id === "type") {
          mode = v;
          filters = {};
          selected = undefined;
          market();
          return;
        }
        filters[el.id] = v;
        el.querySelectorAll("button").forEach((b) =>
          b.classList.toggle("on", b === e.target),
        );
        draw();
      }),
  );
  draw();
}
function bodyFor(r, input) {
  const b = { model: r.id, input };
  if (r.type === "decision") b.choices = ["方案 A", "方案 B"];
  if (r.api[0] === "speech") b.options = { voice: "alloy" };
  return b;
}
function picker(test = false) {
  const routes = data.routes.filter((r) => !test || r.type === "text");
  return (
    '<select id="picker" aria-label="选择模型">' +
    routes
      .map(
        (r) =>
          '<option value="' +
          esc(r.id) +
          '" ' +
          (selected === r.id ||
          (!selected && r === routes.find((x) => x.type === mode))
            ? "selected"
            : "") +
          ">" +
          kind(r) +
          " · " +
          esc(r.model) +
          " / " +
          esc(r.id) +
          "</option>",
      )
      .join("") +
    "</select>"
  );
}
const current = () => data.routes.find((r) => r.id === $("#picker").value);
function lab(test) {
  view.innerHTML =
    "<article><h2>" +
    (test ? "模型验真 · 文本抽测" : "在线体验") +
    "</h2><p>" +
    (data.local
      ? "本地测试 · 文本回显，媒体使用固定素材，语音使用测试音。不会请求厂商或计费。"
      : "请求将发送到所选渠道，可能产生费用。") +
    "</p>" +
    picker(test) +
    '<div id="panel"></div></article>';
  const pick = $("#picker");
  function render() {
    const r = current();
    if (!r) return ($("#panel").textContent = "暂无可用模型");
    $("#panel").innerHTML =
      (test
        ? "<p>对照返回标识和三道题的答案，结果不能证明模型身份。</p><ol>" +
          data.probes.map(([q]) => "<li>" + esc(q) + "</li>").join("") +
          "</ol>"
        : '<textarea placeholder="' +
          {
            text: "输入问题",
            image: "描述希望生成的画面",
            video: "描述场景和镜头运动",
            audio: kind(r) === "音乐" ? "描述曲风、乐器和节奏" : "输入朗读文本",
            decision: "描述决策目标",
          }[r.type] +
          '"></textarea>' +
          (r.type === "decision"
            ? '<textarea id="choices" placeholder="每行一个候选项">方案 A\n方案 B</textarea>'
            : "") +
          (r.api[0] === "speech"
            ? '<input id="voice" value="alloy" aria-label="音色"> '
            : "")) +
      '<button id="send" class="green">' +
      (test ? "开始抽测" : "发送") +
      '</button><pre>等待请求</pre><div id="media"></div>';
    const btn = $("#send"),
      out = $("#panel pre"),
      media = $("#media");
    btn.onclick = async () => {
      if (!data.local && !key) return dialog.showModal();
      if (test && data.local)
        return (out.textContent =
          "本地接口不参与评分。请配置真实文本渠道后再进行抽测。");
      const cases = test ? data.probes : [[$("textarea").value.trim()]];
      if (!cases[0][0]) return (out.textContent = "请填写输入内容");
      btn.disabled = pick.disabled = true;
      out.textContent = "";
      media.replaceChildren();
      try {
        for (const [input, answer] of cases) {
          const body = bodyFor(r, input);
          if (body.choices)
            body.choices = $("#choices")
              .value.split("\n")
              .map((x) => x.trim())
              .filter(Boolean);
          if (body.options) body.options.voice = $("#voice").value;
          const start = performance.now();
          const v = await request("/api/v1/" + r.type, body);
          if (test) {
            out.textContent +=
              (String(v.output).trim() === answer ? "答案一致" : "答案不符") +
              " · " +
              (v.reported_model === r.model ? "标识一致" : "标识不同或缺失") +
              " · " +
              Math.round(performance.now() - start) +
              " ms\n" +
              v.output +
              "\n";
            continue;
          }
          const url = v.output?.url;
          if (
            typeof url === "string" &&
            /^(https:\/\/|\/(?!\/)|data:(image|audio|video)\/)/.test(url) &&
            ["audio", "video", "image"].includes(r.type)
          ) {
            const el = document.createElement(
              r.type === "image" ? "img" : r.type,
            );
            el.controls = true;
            el.src = url;
            media.append(el);
            out.textContent = data.local
              ? "本地测试素材 · " + kind(r)
              : "已返回 " + kind(r);
          } else
            out.textContent =
              typeof v.output === "string"
                ? v.output
                : JSON.stringify(v.output, null, 2);
        }
      } catch (e) {
        out.textContent += e.message;
      } finally {
        btn.disabled = pick.disabled = false;
      }
    };
  }
  pick.onchange = render;
  render();
}
function docs() {
  view.innerHTML =
    "<article><h2>API 接入</h2><p>TensorBytes 按输出类型调用，model 填渠道 ID。使用平台密钥鉴权。本地测试可省略 Authorization。</p>" +
    picker() +
    "<h3>TensorBytes API</h3><pre></pre><h3>兼容接口</h3><pre></pre><p>OpenAI 客户端的 base_url 使用 /api/v1，Claude 客户端使用 /api。兼容接口采用对应协议的原生请求体。MCP 工具 compare_models 可通过 /mcp 查询渠道。</p></article>";
  function update() {
    const r = current();
    if (!r) return;
    const [a, b] = view.querySelectorAll("pre");
    a.textContent =
      "curl " +
      location.origin +
      "/api/v1/" +
      r.type +
      (data.local ? "" : ' -H "Authorization: Bearer $TB_KEY"') +
      ' -H "Content-Type: application/json" -d ' +
      "'" +
      JSON.stringify(bodyFor(r, "Hello")) +
      "'";
    b.textContent =
      "GET /api/v1/models?type=" +
      r.type +
      "\n" +
      r.api.map((api) => "POST /api" + data.paths[api]).join("\n");
  }
  $("#picker").onchange = update;
  update();
}
async function account() {
  me = await request("/account");
  await refresh();
  view.innerHTML =
    '<article><div class="row"><h2>' +
    { user: "用户中心", operator: "官方运营后台", admin: "超级管理员后台" }[
      me.role
    ] +
    " · " +
    esc(me.id) +
    '</h2><button id="logout">退出</button></div>' +
    (me.users
      ? "<p>账号与角色 · " +
        me.users.map((u) => esc(u.id) + " / " + u.role).join("，") +
        "</p>"
      : "") +
    (me.role === "user"
      ? ""
      : table(
          ["渠道", "调用样本", "首包 P95", "状态"],
          data.routes.map((r) => [
            r.id,
            r.n,
            r.first == null ? "—" : r.first + " ms",
            me.role === "admin" && !data.local
              ? '<button data-pause="' +
                r.id +
                '">' +
                (r.paused ? "恢复" : "暂停") +
                "</button>"
              : r.ready
                ? "可用"
                : "未启用",
          ]),
        )) +
    "<h3>最近 100 次调用</h3>" +
    (me.logs.length
      ? table(
          ["时间", "账号", "渠道", "状态", "耗时", "输入 / 输出", "估算费用"],
          me.logs.map((l) => [
            new Date(l.at).toLocaleString(),
            esc(l.uid),
            esc(l.rid),
            l.code,
            l.ms + " ms",
            l.tin == null ? "—" : l.tin + " / " + l.tout,
            l.cost == null ? "待核算" : "¥ " + (l.cost / 1e6).toFixed(6),
          ]),
        )
      : "暂无调用") +
    "</article>";
  $("#logout").onclick = () => {
    key = "";
    me = null;
    show("market");
  };
}
async function show(t) {
  tab = t;
  $("#hero").hidden = t !== "market";
  document
    .querySelectorAll("nav button")
    .forEach((b) => b.classList.toggle("on", b.dataset.tab === t));
  if (t === "market") {
    await refresh();
    market();
  } else if (t === "account") await account();
  else if (t === "docs") docs();
  else lab(t === "test");
}
document.onclick = async (e) => {
  const { tab: t, route, pause } = e.target.dataset;
  if (t) show(t);
  if (route) {
    selected = route;
    show("lab");
  }
  if (pause) {
    await request("/admin/route", {
      id: pause,
      pause: !data.routes.find((r) => r.id === pause).paused,
    });
    await account();
  }
};
$("#account").onclick = () => (key ? show("account") : dialog.showModal());
$("#cancel").onclick = () => dialog.close();
$("form").onsubmit = async (e) => {
  e.preventDefault();
  key = $("dialog input").value.trim();
  try {
    await request("/account");
    dialog.close();
    $("form").reset();
    $("#err").textContent = "";
    if (!["lab", "test"].includes(tab)) await show("account");
  } catch (e) {
    key = "";
    $("#err").textContent = e.message;
  }
};
await show("market");
