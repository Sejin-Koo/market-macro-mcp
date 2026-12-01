// market-macro-mcp / api/health.js
// 원천 장애 예약 확인(vercel.json crons — 12시간마다, 2026-12-01 사용자 결정). 장애 상태인 원천만 가벼운 호출 1회로 확인해
// 성공하면 정상으로 되돌린다(lib/health.js). 정상 상태면 원천을 부르지 않는다. 같은 원천은 1시간 안에 다시 확인하지 않으므로
// 누가 이 주소를 불러도 원천 호출은 시간당 1회를 넘지 않는다(인증 없음 — 바꾸는 것은 장애→정상 판정뿐).
import * as health from "../lib/health.js";
import { kepcoGetRaw } from "../lib/kepco.js";

export default async function handler(req, res) {
  const out = {};
  try {
    out.kepco = await health.probe("kepco", async () => {
      const r = await kepcoGetRaw("commonCode.do", { codeTy: "cntrCd" }, null, { timeoutMs: 20000 });
      if (!r || r.notFound || !(r.data.length || r.total.length)) throw new Error("코드표가 비어 있음");
    });
  } catch (e) {
    out.kepco = { error: String(e.message || e) };
  }
  console.log(`[health] ${JSON.stringify(out)}`);
  res.status(200).json(out);
}
