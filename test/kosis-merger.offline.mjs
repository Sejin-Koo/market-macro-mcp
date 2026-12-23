// 키 없이 도는 재현 시험: 광주·전남 통합 옛 코드(2026-12-23 결함 탐색).
//   node test/kosis-merger.offline.mjs
// 실패 인자 {org_id:"101", tbl_id:"DT_1B040A3", prd_se:"M", start:"202611", objL1:"29170", items:"T20"} —
// 옛 코드는 202606까지만 있어 오류 없이 0건이었다. 같은 표의 새 코드(12300)를 함께 불러야 한다.
import assert from "node:assert/strict";
process.env.KOSIS_API_KEY = process.env.KOSIS_API_KEY || "offline-test-key";

const ITM = [
  { OBJ_ID: "ITEM", OBJ_ID_SN: "0", ITM_ID: "T20", ITM_NM: "총인구수", UNIT_NM: "명" },
  { OBJ_ID: "A", OBJ_ID_SN: "1", OBJ_NM: "행정구역(시군구)별", ITM_ID: "12", ITM_NM: "전남광주통합특별시" },
  { OBJ_ID: "A", OBJ_ID_SN: "1", OBJ_NM: "행정구역(시군구)별", ITM_ID: "12300", ITM_NM: "북구", UP_ITM_ID: "12" },
  { OBJ_ID: "A", OBJ_ID_SN: "1", OBJ_NM: "행정구역(시군구)별", ITM_ID: "12130", ITM_NM: "여수시", UP_ITM_ID: "12" },
  { OBJ_ID: "A", OBJ_ID_SN: "1", OBJ_NM: "행정구역(시군구)별", ITM_ID: "26320", ITM_NM: "북구", UP_ITM_ID: "26" },
  { OBJ_ID: "A", OBJ_ID_SN: "1", OBJ_NM: "행정구역(시군구)별", ITM_ID: "29", ITM_NM: "광주광역시" },
  { OBJ_ID: "A", OBJ_ID_SN: "1", OBJ_NM: "행정구역(시군구)별", ITM_ID: "29170", ITM_NM: "북구", UP_ITM_ID: "29" },
  { OBJ_ID: "A", OBJ_ID_SN: "1", OBJ_NM: "행정구역(시군구)별", ITM_ID: "46", ITM_NM: "전라남도" },
  { OBJ_ID: "A", OBJ_ID_SN: "1", OBJ_NM: "행정구역(시군구)별", ITM_ID: "46130", ITM_NM: "여수시", UP_ITM_ID: "46" },
];
const PRD = [{ PRD_SE: "월", STRT_PRD_DE: "201101", END_PRD_DE: "202611" }];
const TBL = [{ TBL_NM: "행정구역(시군구)별, 성별 인구수" }];
const ERR30 = { err: "30", errMsg: "데이터가 존재하지 않습니다." };
const NAME = Object.fromEntries(ITM.map((x) => [x.ITM_ID, x.ITM_NM]));

let lastObjL1 = null;
globalThis.fetch = async (url) => {
  const u = new URL(url);
  const type = u.searchParams.get("type");
  let body;
  if (type === "ITM") body = ITM;
  else if (type === "PRD") body = PRD;
  else if (type === "TBL") body = TBL;
  else {
    lastObjL1 = u.searchParams.get("objL1");
    const s = u.searchParams.get("startPrdDe") || "202611";
    const e = u.searchParams.get("endPrdDe") || s;
    const rows = [];
    for (const c of lastObjL1.split(" ")) {
      for (let p = +s; p <= +e; p++) {
        const ps = String(p);
        if (+ps.slice(4) > 12 || +ps.slice(4) < 1) continue;
        const isNew = c.startsWith("12");
        if (isNew ? ps < "202607" : ps >= "202607") continue; // 옛 코드는 06까지, 새 코드는 07부터
        rows.push({ PRD_DE: ps, ITM_ID: "T20", ITM_NM: "총인구수", C1: c, C1_NM: NAME[c], C1_OBJ_NM: "행정구역(시군구)별", DT: "416139", UNIT_NM: "명", TBL_NM: TBL[0].TBL_NM });
      }
    }
    body = rows.length ? rows : ERR30;
  }
  const buf = new TextEncoder().encode(JSON.stringify(body));
  return { status: 200, arrayBuffer: async () => buf };
};

const { getData } = await import("../lib/kosis.js");
const base = { orgId: "101", tblId: "DT_1B040A3", prdSe: "M", items: ["T20"] };

// 1) 실패 인자 그대로 — 새 코드 12300을 함께 불러 202611 값이 나온다
const r1 = await getData({ ...base, start: "202611", levels: [["29170"]] }, null);
assert.equal(lastObjL1, "29170 12300");
assert.equal(r1.행.length, 1);
assert.equal(r1.행[0]._코드.objL1, "12300");
assert.ok(r1.notes.some((n) => /29170\(옛 광주광역시 북구\) → 12300\(전남광주통합특별시 북구\)/.test(n)));

// 2) 202605~11 — 옛 코드 05·06 + 새 코드 07~11, 빠진 달 없음
const r2 = await getData({ ...base, start: "202605", end: "202611", levels: [["29170"]] }, null);
assert.deepEqual(r2.행.map((x) => x.시점), ["202605", "202606", "202607", "202608", "202609", "202610", "202611"]);

// 3) 통합 전 기간뿐이면 바꾸지 않는다
await getData({ ...base, start: "202601", end: "202606", levels: [["29170"]] }, null);
assert.equal(lastObjL1, "29170");

// 4) 시도 코드(29)는 12를 붙이지 않고 안내만
const r4 = await getData({ ...base, start: "202611", levels: [["29"]] }, null);
assert.equal(lastObjL1, "29");
assert.ok(r4.notes.some((n) => /시도 합계는 통합 전까지만/.test(n)));

// 5) 다른 지역·ALL·이미 새 코드를 준 경우는 그대로
await getData({ ...base, start: "202611", levels: [["26320"]] }, null);
assert.equal(lastObjL1, "26320");
await getData({ ...base, start: "202611", levels: [["ALL"]] }, null);
assert.equal(lastObjL1, "ALL");
await getData({ ...base, start: "202611", levels: [["29170", "12300"]] }, null);
assert.equal(lastObjL1, "29170 12300");

// 6) 전남 시 코드와 recent
const r6 = await getData({ ...base, recent: 1, levels: [["46130"]] }, null);
assert.equal(lastObjL1, "46130 12130");
assert.ok(r6.notes.some((n) => /46130\(옛 전라남도 여수시\) → 12130/.test(n)));

console.log("kosis-merger offline: ok");
