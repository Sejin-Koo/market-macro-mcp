// market-macro-mcp / lib/health.js
//
// 원천 장애 자동 차단(2026-12-01 사용자 결정 — 한전만 적용).
// 한전 전력데이터 개방포털은 장애가 잦고 복구에 며칠씩 걸린다(2026-11-23~ HTTP 503 '잘못된 접근').
// 장애 중에도 도구를 부르면 매번 재시도·대기(최대 수십 초) 끝에 같은 실패가 나므로,
//   ① 원천 장애로 끝난 호출이 연달아 DOWN_AFTER번이면 '장애'로 바꾸고
//   ② 장애 동안에는 원천을 부르지 않고 바로 SOURCE_DOWN 안내를 돌려주며
//   ③ 예약 실행(api/health.js, 12시간마다)이 가벼운 확인 호출을 해 성공하면 '정상'으로 되돌린다.
// 정상 호출이 한 번이라도 성공하면 연속 실패 수는 0으로 돌아간다.
// 상태는 Upstash Redis(KV_REST_API_URL·KV_REST_API_TOKEN — 업무 에이전트 중계 서버와 같은 저장소) 키 mm:health:<원천>에 둔다.
// 저장소 환경변수가 없으면 아무것도 하지 않는다(종전과 같이 동작).

const DOWN_AFTER = Number(process.env.HEALTH_DOWN_AFTER || 2);
const CACHE_MS = 30000; // 같은 함수 인스턴스 안에서 상태를 30초 기억(호출마다 Redis를 부르지 않게)
const HISTORY_MAX = 20;
const OUTAGE_CODES = new Set(["UPSTREAM", "TIMEOUT", "EMPTY_BODY"]);

const SOURCES = {
  kepco: {
    name: "한국전력 전력데이터 개방포털",
    alt: "한국전력공사 정기보고서(분기·반기·사업보고서, 전자공시)의 용도별 판매량·판매단가, KOSIS 에너지 통계(한국전력공사 판매전력량 등), 한전 전력통계월보",
  },
};

function redisConf() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ""), token } : null;
}

async function redis(cmd) {
  const c = redisConf();
  if (!c) return null;
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 3000);
  try {
    const r = await fetch(c.url, { method: "POST", headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" }, body: JSON.stringify(cmd), signal: ac.signal });
    const j = await r.json();
    return j.result;
  } catch (e) {
    console.log(`[health] Redis 실패: ${e.message}`);
    return null;
  } finally {
    clearTimeout(t);
  }
}

const key = (src) => `mm:health:${src}`;
const cache = new Map();

function blank() { return { state: "up", since: null, fails: 0, lastFail: null, lastOk: null, lastProbe: null, lastProbeResult: null, history: [] }; }

export async function getHealth(src, { fresh = false } = {}) {
  if (!redisConf()) return null;
  const c = cache.get(src);
  if (!fresh && c && Date.now() - c.at < CACHE_MS) return c.h;
  const raw = await redis(["GET", key(src)]);
  let h = blank();
  if (raw) { try { h = { ...blank(), ...JSON.parse(raw) }; } catch (e) { /* 새로 */ } }
  cache.set(src, { at: Date.now(), h });
  return h;
}

async function save(src, h) {
  cache.set(src, { at: Date.now(), h });
  await redis(["SET", key(src), JSON.stringify(h)]);
}

function transit(h, state, why) {
  const at = new Date().toISOString();
  h.history = [{ state, at, why: String(why || "").slice(0, 160) }, ...(h.history || [])].slice(0, HISTORY_MAX);
  h.state = state;
  h.since = at;
}

/** 원천을 부르기 전에. 장애 상태면 {down:true, h}. */
export async function gate(src) {
  const h = await getHealth(src);
  return h && h.state === "down" ? { down: true, h } : { down: false, h };
}

/** 원천 호출이 성공했을 때. */
export async function markOk(src, why = "정상 응답") {
  if (!redisConf()) return;
  const h0 = await getHealth(src);
  if (h0 && h0.state === "up" && !h0.fails && h0.lastOk && Date.now() - new Date(h0.lastOk).getTime() < 3600000) return; // 정상이면 Redis를 다시 읽지 않음
  const h = await getHealth(src, { fresh: true });
  if (!h) return;
  const changed = h.state !== "up";
  if (!changed && !h.fails) { // 정상 상태에서 매번 쓰지 않게: 마지막 성공 시각만 1시간에 한 번
    if (!h.lastOk || Date.now() - new Date(h.lastOk).getTime() > 3600000) { h.lastOk = new Date().toISOString(); await save(src, h); }
    return;
  }
  if (changed) transit(h, "up", why);
  h.fails = 0;
  h.lastOk = new Date().toISOString();
  await save(src, h);
}

/** 원천 호출이 실패했을 때. 원천 장애(연결·5xx·시간 초과)만 센다 — 잘못된 인자·키·한도는 세지 않는다. */
export async function markFail(src, err) {
  if (!redisConf() || !err || !OUTAGE_CODES.has(err.code)) return;
  const h = await getHealth(src, { fresh: true });
  if (!h) return;
  h.fails = (h.fails || 0) + 1;
  h.lastFail = new Date().toISOString();
  if (h.state !== "down" && h.fails >= DOWN_AFTER) transit(h, "down", err.message);
  await save(src, h);
}

/** 장애 중 안내 문구(SOURCE_DOWN). */
export function downMessage(src, h) {
  const s = SOURCES[src] || { name: src, alt: "다른 공식 자료" };
  const kst = (iso) => (iso ? new Date(new Date(iso).getTime() + 9 * 3600000).toISOString().slice(0, 16).replace("T", " ") : "-");
  return `${s.name} 원천 장애 중입니다(${kst(h.since)}부터, 서버가 12시간마다 자동으로 확인해 복구되면 바로 다시 열림${h.lastProbe ? ` — 마지막 확인 ${kst(h.lastProbe)}` : ""}). ` +
    `지금은 이 도구로 조회할 수 없으니 다시 부르지 말고, 대체 자료(${s.alt})로 답하세요.`;
}

/** 예약 확인(api/health.js)에서. probeFn이 성공하면 정상으로, 실패하면 장애 유지·기록. */
export async function probe(src, probeFn, { onlyIfDown = true, minGapMs = 3600000 } = {}) {
  if (!redisConf()) return { skipped: "저장소 없음" };
  const h = await getHealth(src, { fresh: true });
  if (onlyIfDown && h.state !== "down") return { skipped: "정상 상태 — 확인 안 함", state: h.state };
  if (h.lastProbe && Date.now() - new Date(h.lastProbe).getTime() < minGapMs) return { skipped: "최근에 확인함", state: h.state, lastProbe: h.lastProbe };
  h.lastProbe = new Date().toISOString();
  try {
    await probeFn();
    h.lastProbeResult = "ok";
    transit(h, "up", "예약 확인 성공");
    h.fails = 0;
    h.lastOk = h.lastProbe;
  } catch (e) {
    h.lastProbeResult = String(e.message || e).slice(0, 200);
  }
  await save(src, h);
  return { state: h.state, lastProbe: h.lastProbe, result: h.lastProbeResult };
}

export function healthEnabled() { return !!redisConf(); }
export const _test = { blank, transit, OUTAGE_CODES, key, cache };
