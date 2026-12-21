// 키 없이 도는 재현 시험: 행정구역 개편으로 폐지된 시군구코드·이름을 새 코드로 바꾸는지(2026-12-21 인천 옛 구 0건).
//   node test/rtms-region-reorg.offline.mjs
import assert from "node:assert/strict";
process.env.DATA_PORTAL_KEY = process.env.DATA_PORTAL_KEY || "offline-test-key";
const COUNT = { 28275: 368, 28290: 392, 28125: 140, 28155: 135, 28177: 351, 51110: 318, 52113: 423, 27720: 1, 11680: 90 };
const asked = [];
const SGG = [["5111000000", "강원특별자치도 춘천시"], ["5213000000", "전북특별자치도 군산시"], ["1168000000", "서울특별시 강남구"], ["1114000000", "서울특별시 중구"], ["2614000000", "부산광역시 중구"]];
globalThis.fetch = async (url) => {
  const u = new URL(url); let body;
  if (/StanReginCd/.test(u.pathname)) {
    const q = u.searchParams.get("locatadd_nm");
    const row = SGG.filter(([, n]) => n.includes(q)).map(([c, n]) => ({ region_cd: c, sgg_cd: c.slice(2, 5), umd_cd: "000", ri_cd: "00", locatadd_nm: n }));
    body = row.length ? { StanReginCd: [{ head: [{ totalCount: row.length }] }, { row }] } : { RESULT: { resultCode: "INFO-3" } };
  } else {
    const c = u.searchParams.get("LAWD_CD"); asked.push(c);
    body = { response: { header: { resultCode: "000", resultMsg: "OK" }, body: { items: "", totalCount: COUNT[c] || 0 } } };
  }
  return { status: 200, headers: new Headers(), arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(body)) };
};
const { buildServer } = await import("../lib/server.js");
const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
const server = buildServer(), client = new Client({ name: "t", version: "0" });
const [ct, st] = InMemoryTransport.createLinkedPair(); await server.connect(st); await client.connect(ct);
const deals = async (a) => { asked.length = 0; const r = await client.callTool({ name: "rtms_get_deals", arguments: { dataset: "apt_trade", from_ym: "202603", count_only: true, ...a } }); assert.ok(!r.isError, r.content[0].text); return JSON.parse(r.content[0].text); };
const find = async (region) => JSON.parse((await client.callTool({ name: "rtms_find_region", arguments: { region } })).content[0].text);

// 1) 실패 인자: 옛 인천 코드 3개 → 새 코드(제물포구는 한 번만), 합치기 안내
let r = await deals({ lawd_cd: ["28260", "28110", "28140"] });
assert.deepEqual([...asked].sort(), ["28125", "28155", "28275", "28290"]);
assert.equal(r.전체건수_원천, 368 + 392 + 140 + 135);
assert.match(r.안내.join(" "), /28260\(옛 인천 서구\) → 28275\(인천광역시 서해구\)\+28290/);
assert.match(r.안내.join(" "), /제물포구는 옛 중구/);
// 2) 이름
r = await deals({ region: "인천 서구" }); assert.equal(r.전체건수_원천, 760);
r = await deals({ region: "인천광역시 중구" }); assert.equal(r.전체건수_원천, 275);
assert.deepEqual((await find("경북 군위군")).지역.map((x) => x.코드), ["27720"]);
assert.deepEqual((await find("강원도 춘천시")).지역.map((x) => x.코드), ["51110"]);
assert.deepEqual((await find("전라북도 군산시")).지역.map((x) => x.코드), ["52130"]);
assert.deepEqual((await find("서울 중구")).지역.map((x) => x.코드), ["11140"]);
assert.equal((await find("중구")).해석, "모호");
// 3) 특별자치도·미추홀구 코드
r = await deals({ lawd_cd: ["42110", "45113", "28170", "47720"] }); assert.deepEqual([...asked].sort(), ["27720", "28177", "51110", "52113"]);
// 4) 섞인 0건 코드 알림, 정상 코드만이면 안내 없음
r = await deals({ lawd_cd: ["11680", "43710"] }); assert.match(r.안내.join(" "), /시군구코드 43710는 조회한 모든 월이 0건/);
r = await deals({ lawd_cd: ["11680"] }); assert.ok(!r.안내);
console.log("rtms-region-reorg: 통과");
process.exit(0);
