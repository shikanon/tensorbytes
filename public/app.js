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
      authorization: "Bearer " + key,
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
  $("#mode").textContent = data.demo
    ? "●  演示市场  /  示例价格与延迟"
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
function market() {
  view.innerHTML =
    '<div class="row"><h2>模型报价</h2><input placeholder="搜索模型或供应商" aria-label="搜索"><select aria-label="渠道"><option>全部渠道</option><option>官方直连</option><option>下游渠道</option></select><select aria-label="排序"><option>默认排序</option><option>输入价最低</option><option>输出价最低</option><option>延迟最低</option></select></div><div id="list"></div><p>价格单位为人民币 / 百万 tokens。P95 耗时取每个渠道最近 100 次调用中的成功样本，含流式完整耗时。官方直连按配置地址标注。</p>';
  const [type, sort] = view.querySelectorAll("select"),
    q = view.querySelector("input");
  function draw() {
    const rows = data.routes.filter(
      (r) =>
        (r.model + " " + r.vendor + " " + r.id)
          .toLowerCase()
          .includes(q.value.toLowerCase()) &&
        (!type.selectedIndex || r.direct === (type.selectedIndex === 1)),
    );
    const field = ["", "input", "output", "p95"][sort.selectedIndex];
    if (field)
      rows.sort((a, b) => (a[field] ?? Infinity) - (b[field] ?? Infinity));
    $("#list").innerHTML = rows.length
      ? table(
          ["模型 / 供应商", "渠道", "输入价", "输出价", "P95 耗时", "操作"],
          rows.map((r) => [
            "<i>" +
              esc(r.vendor[0]) +
              "</i><b>" +
              esc(r.model) +
              "</b> · " +
              esc(r.vendor),
            r.direct ? "<em>官方直连</em>" : '<em class="alt">下游渠道</em>',
            "¥ " + r.input.toFixed(2),
            "¥ " + r.output.toFixed(2),
            r.p95 == null ? "—" : r.p95 + " ms",
            r.ready || data.demo
              ? '<button data-route="' + r.id + '">体验 ↗</button>'
              : r.paused
                ? "已暂停"
                : "未配置",
          ]),
        )
      : "<p>没有匹配的渠道</p>";
  }
  q.oninput = type.onchange = sort.onchange = draw;
  draw();
}
function lab(test) {
  view.innerHTML =
    "<article><h2>" +
    (test ? "模型验真 · 行为抽测" : "在线体验") +
    "</h2><p>" +
    (test
      ? "将依次请求 3 次，核对返回的模型标识和答案。标识可以伪造，通过测试无法证明真实身份。"
      : "向选定渠道发送单轮文本请求。") +
    (data.demo
      ? " 演示模式仅预览流程，不调用真实模型。"
      : " 将使用平台密钥调用上游，可能产生费用。") +
    "</p><select>" +
    data.routes
      .map(
        (r) =>
          '<option value="' +
          r.id +
          '">' +
          esc(r.model) +
          " / " +
          r.id +
          "</option>",
      )
      .join("") +
    "</select>" +
    (test
      ? "<ol>" +
        data.probes.map(([q]) => "<li>" + esc(q) + "</li>").join("") +
        "</ol>"
      : '<textarea placeholder="输入问题…"></textarea>') +
    ' <button class="green">' +
    (test ? "开始抽测" : "发送") +
    "</button><pre>等待请求</pre></article>";
  const pick = view.querySelector("select"),
    btn = view.querySelector("button"),
    out = view.querySelector("pre");
  if (selected) pick.value = selected;
  btn.onclick = async () => {
    const r = data.routes.find((r) => r.id === pick.value);
    if (!data.demo && !key) return dialog.showModal();
    const cases = test ? data.probes : [[$("textarea").value.trim()]];
    if (!cases[0][0]) return (out.textContent = "请输入问题");
    btn.disabled = pick.disabled = true;
    out.textContent = data.demo ? "模拟演示 · 无实测结果\n" : "请求中…\n";
    try {
      for (const [q, answer] of cases) {
        if (data.demo) {
          out.textContent += test
            ? "预期答案 " + answer + "\n"
            : "已收到「" + q + "」。配置真实渠道后可查看模型回答。";
          continue;
        }
        const native = r.api.includes("messages"),
          responses = !native && !r.api.includes("chat"),
          start = performance.now();
        const v = await request(
          "/v1/" +
            (native
              ? "messages"
              : responses
                ? "responses"
                : "chat/completions"),
          {
            model: r.id,
            ...(responses
              ? { input: q, max_output_tokens: 512 }
              : { messages: [{ role: "user", content: q }], max_tokens: 512 }),
          },
        );
        const text =
          v.choices?.[0]?.message?.content ??
          v.content?.[0]?.text ??
          v.output?.find((x) => x.type === "message")?.content?.[0]?.text ??
          "";
        out.textContent +=
          (test
            ? (text.trim() === answer
                ? "答案一致"
                : "答案不符，预期 " + answer) + " · "
            : "") +
          Math.round(performance.now() - start) +
          " ms · " +
          (v.model === r.model ? "标识一致" : "标识不同或缺失") +
          " (" +
          (v.model || "—") +
          ")\n" +
          text +
          "\n\n";
      }
    } catch (e) {
      out.textContent += e.message;
    } finally {
      btn.disabled = pick.disabled = false;
    }
  };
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
            me.role === "admin" && !data.demo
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
  else if (t === "docs") {
    view.innerHTML =
      "<article><h2>API 接入</h2><p>使用平台密钥，model 填写渠道 ID。MCP 客户端连接 /mcp，调用 compare_models 比价。</p><pre></pre>" +
      table(
        ["渠道 ID", "模型", "协议"],
        data.routes.map((r) => [r.id, esc(r.model), esc(r.api.join(" / "))]),
      ) +
      "</article>";
    $("pre").textContent =
      "curl " +
      location.origin +
      '/v1/models -H "Authorization: Bearer $TB_KEY"\n\nPOST /v1/chat/completions · /v1/responses · /v1/messages';
  } else lab(t === "test");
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
