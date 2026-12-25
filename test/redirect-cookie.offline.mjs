// 쿠키를 심고 같은 주소로 돌려보내는 사이트를 읽는지. 실행: node test/redirect-cookie.offline.mjs
import http from "node:http";
import assert from "node:assert";
import { httpGet } from "../lib/common.js";
const other = http.createServer((q, r) => r.end("other:" + (q.headers.cookie || "없음"))).listen(0, "127.0.0.1");
const s = http.createServer((q, r) => {
  if (q.url === "/loop") { r.writeHead(302, { Location: "/loop" }); return r.end(); }
  if (q.url === "/away") { r.writeHead(302, { Location: `http://127.0.0.1:${other.address().port}/`, "Set-Cookie": "A=1" }); return r.end(); }
  if (/A=1/.test(q.headers.cookie || "")) return r.end("ok");
  r.writeHead(302, { Location: q.url, "Set-Cookie": "A=1; Path=/; HttpOnly" }); r.end();
}).listen(0, "127.0.0.1");
await new Promise((r) => s.on("listening", r));
const b = `http://127.0.0.1:${s.address().port}`;
assert.equal((await httpGet(b + "/x?a=1")).text, "ok");
assert.equal((await httpGet(b + "/away")).text, "other:없음");
await assert.rejects(httpGet(b + "/loop"), /이동이 너무 많이/);
s.close(); other.close(); console.log("redirect-cookie: 통과"); process.exit(0);
