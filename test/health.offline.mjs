// 원천 장애 자동 차단(lib/health.js) 오프라인 시험: 연속 2회 원천 장애 → 차단(원천 호출 없음) → 예약 확인 성공 → 다시 열림 → 다시 장애
process.env.KV_REST_API_URL = "https://redis.test"; process.env.KV_REST_API_TOKEN = "t"; process.env.KEPCO_API_KEY = "k";
const kv = new Map(); let kepcoUp = false, kepcoCalls = 0;
globalThis.fetch = async (url, opts = {}) => {
  url = String(url);
  if (url.startsWith("https://redis.test")) {
    const [op, k, v] = JSON.parse(opts.body);
    if (op === "GET") return new Response(JSON.stringify({ result: kv.has(k) ? kv.get(k) : null }));
    if (op === "SET") { kv.set(k, v); return new Response(JSON.stringify({ result: "OK" })); }
  }
  if (url.includes("bigdata.kepco.co.kr")) {
    kepcoCalls++;
    if (!kepcoUp) return new Response("<!DOCTYPE html><html>잘못된 접근</html>", { status: 503 });
    return new Response(JSON.stringify({ data: [{ code: "100", codeNm: "주택용" }] }), { status: 200 });
  }
  throw new Error("unexpected " + url);
};
const health = await import("../lib/health.js");
const { kepcoGet } = await import("../lib/kepco.js");
const handler = (await import("../api/health.js")).default;
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "  OK  " : "  NG  ") + m); };
const call = () => kepcoGet("commonCode.do", { codeTy: "cntrCd" }, null, { timeoutMs: 1000 }).then(() => "ok", (e) => e.code);
const fresh = () => { health._test.cache.clear(); };
ok(await call() === "UPSTREAM", "1회째 원천 장애");
fresh(); let h = JSON.parse(kv.get("mm:health:kepco")); ok(h.state === "up" && h.fails === 1, "1회로는 차단 안 함");
ok(await call() === "UPSTREAM", "2회째 원천 장애");
fresh(); h = JSON.parse(kv.get("mm:health:kepco")); ok(h.state === "down" && h.history[0].state === "down", "연속 2회 → 장애(차단)");
const before = kepcoCalls; const c3 = await call();
ok(c3 === "SOURCE_DOWN" && kepcoCalls === before, "차단 중에는 원천을 부르지 않고 SOURCE_DOWN");
let res = { status() { return this; }, json(o) { this.body = o; return this; } };
fresh(); await handler({}, res); ok(res.body.kepco.state === "down" && /잘못된 접근|HTML/.test(res.body.kepco.result), "예약 확인 실패 → 장애 유지");
fresh(); res = { status() { return this; }, json(o) { this.body = o; return this; } }; await handler({}, res);
ok(/최근에 확인/.test(res.body.kepco.skipped || ""), "1시간 안에는 다시 확인하지 않음");
// 1시간 지난 것처럼
h = JSON.parse(kv.get("mm:health:kepco")); h.lastProbe = new Date(Date.now() - 7200000).toISOString(); kv.set("mm:health:kepco", JSON.stringify(h)); fresh();
kepcoUp = true; res = { status() { return this; }, json(o) { this.body = o; return this; } }; await handler({}, res);
ok(res.body.kepco.state === "up", "예약 확인 성공 → 다시 열림");
fresh(); ok(await call() === "ok", "열린 뒤 정상 호출");
kepcoUp = false; fresh(); await call(); fresh(); await call(); fresh();
h = JSON.parse(kv.get("mm:health:kepco")); ok(h.state === "down" && h.history.length >= 3, "다시 장애 → 다시 차단(이력 쌓임)");
const msg = health.downMessage("kepco", h); ok(/12시간마다/.test(msg) && /정기보고서/.test(msg), "안내 문구에 자동 확인·대체 자료");
fresh(); res = { status() { return this; }, json(o) { this.body = o; return this; } }; kv.delete("x");
console.log(`통과 ${pass} / 실패 ${fail}`); process.exit(fail ? 1 : 0);
