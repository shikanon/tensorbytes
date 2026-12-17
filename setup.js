import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
const users = ["user", "operator", "admin"].map((role) => ({
  role,
  id: role,
  key: "tb_" + randomBytes(32).toString("hex"),
}));
writeFileSync("config.json", JSON.stringify({ users, routes: [] }, null, 2), {
  flag: "wx",
  mode: 0o600,
});
console.log("角色密钥已写入 config.json，请勿分享或提交。");
