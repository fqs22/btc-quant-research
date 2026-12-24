// 100 倍杠杆 + 窄止损「赌方向」的实测
//
// 规则：逐仓 100x，1 张 = 0.01 BTC；在采样 K 线收盘价市价开仓（taker 0.05%）
//       做多：止损 -0.3%、止盈 +3%；做空镜像
// 数据：Binance BTCUSDT 现货 1m K 线，2024-12-24 → 2026-12-24（首次运行自动下载并缓存到 .cache/）
// 口径：
//   - 同 1 分钟同时触及止损和止盈 → 基准按「先止损」（保守），另给乐观口径
//   - 逐仓 100x 强平距离 ≈ 0.55% = 1/100 - 0.05% 开仓费 - 0.40% 维持保证金（估算，用标记价格）
//   - 跳空越过止损/强平价按开盘价（止损再加滑点）；止盈按开盘价
//   - 资金费默认不计；敏感性一节用 Binance 资金费费率代理（OKX 同为 8h 结算，数值接近）

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const BASE = Date.parse('2024-12-24T00:00:00Z');
const CACHE_DIR = new URL('../.cache/', import.meta.url);
const BARS_CACHE = new URL('btc_1m_20241224.json', CACHE_DIR);
const FUND_CACHE = new URL('btc_funding_20241224.json', CACHE_DIR);

const QTY = 0.01, LEV = 100, MMR = 0.004, TAKER = 0.0005, MAKER = 0.0002;
const LIQ = 1 / LEV - TAKER - MMR; // 0.55%
const FX = 7.8, START_HKD = 1000, START_USD = START_HKD / FX;
const SAMPLE_MS = 30 * 60000;      // 每 30 分钟一个入场点
const RUN_STEP_MS = 4 * 3600000;   // 账户模拟每 4 小时一个起点

const P = (x, d = 1) => (x * 100).toFixed(d) + '%';
const R3 = (x) => (x >= 0 ? '+' : '') + x.toFixed(3) + 'R';
const pad = (s, n) => String(s).padStart(n);
const padE = (s, n) => String(s).padEnd(n);
const med = (a) => a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : NaN;
const pctile = (a, q) => a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * q))] : NaN;

// ── 数据 ───────────────────────────────────────────────────────────
async function fetchBars() {
  const now = Date.now(), STEP = 1000 * 60000;
  const pages = Math.ceil((now - BASE) / STEP);
  console.log(`首次运行：从 Binance 下载 BTCUSDT 1m K 线（${pages} 页，约 1 分钟）…`);
  const out = [];
  let next = 0;
  const worker = async () => {
    while (next < pages) {
      const k = next++;
      const st = BASE + k * STEP, et = st + STEP - 1;
      for (let a = 0; ; a++) {
        try {
          const r = await fetch(`https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1m&startTime=${st}&endTime=${et}&limit=1000`);
          if (!r.ok) throw new Error('http ' + r.status);
          const j = await r.json();
          for (const x of j) out.push([+x[0], +x[1], +x[2], +x[3], +x[4]]);
          break;
        } catch (e) {
          if (a >= 6) throw e;
          await new Promise(r => setTimeout(r, 500 * (a + 1)));
        }
      }
    }
  };
  await Promise.all(Array.from({ length: 5 }, worker));
  const closed = out.filter(x => x[0] >= BASE && x[0] + STEP <= now).sort((a, b) => a[0] - b[0]);
  mkdirSync(CACHE_DIR, { recursive: true });
  writeFileSync(BARS_CACHE, JSON.stringify(closed));
  return closed;
}

async function fetchFunding() {
  if (process.env.SKIP_FUNDING) return null;
  try {
    const j = JSON.parse(readFileSync(FUND_CACHE, 'utf8'));
    return { t: Float64Array.from(j.map(x => x[0])), r: Float64Array.from(j.map(x => x[1])) };
  } catch { /* 继续下载 */ }
  try {
    const now = Date.now(), out = [];
    let st = BASE;
    while (st < now) {
      const r = await fetch(`https://fapi.binance.com/fapi/v1/fundingRate?symbol=BTCUSDT&startTime=${st}&limit=1000`);
      if (!r.ok) break;
      const j = await r.json();
      if (!Array.isArray(j) || !j.length) break;
      for (const x of j) out.push([+x.fundingTime, +x.fundingRate]);
      const last = +j.at(-1).fundingTime;
      if (last < st) break;
      st = last + 1;
    }
    out.sort((a, b) => a[0] - b[0]);
    mkdirSync(CACHE_DIR, { recursive: true });
    writeFileSync(FUND_CACHE, JSON.stringify(out));
    return { t: Float64Array.from(out.map(x => x[0])), r: Float64Array.from(out.map(x => x[1])) };
  } catch (e) {
    console.log('（资金费数据拉取失败，跳过资金费敏感性：' + e.message + '）');
    return null;
  }
}

function toBars(raw) {
  raw.sort((a, b) => a[0] - b[0]);
  const rows = [];
  let prev = -1;
  for (const x of raw) { if (x[0] === prev) continue; prev = x[0]; rows.push(x); }
  const n = rows.length;
  const b = { n, t: new Float64Array(n), o: new Float64Array(n), h: new Float64Array(n), l: new Float64Array(n), c: new Float64Array(n) };
  for (let i = 0; i < n; i++) { const x = rows[i]; b.t[i] = x[0]; b.o[i] = x[1]; b.h[i] = x[2]; b.l[i] = x[3]; b.c[i] = x[4]; }
  b.missing = Math.round((b.t[n - 1] - b.t[0]) / 60000) + 1 - n;
  return b;
}

// ── 单笔交易模拟 ──────────────────────────────────────────────────
function upperBound(arr, x) {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= x) lo = m + 1; else hi = m; }
  return lo;
}

function simTrade(b, i, dir, p) {
  const entry = b.c[i];
  const sl = entry * (1 - dir * p.sl);
  const tp = entry * (1 + dir * p.tp);
  const liq = entry * (1 - dir * p.liq);
  const end = Math.min(b.n - 1, i + p.maxBars);
  const margin = QTY * entry / p.lev;
  let outcome = 'timeout', exit = b.c[end], jExit = end, ambig = false;

  for (let j = i + 1; j <= end; j++) {
    const o = b.o[j], h = b.h[j], l = b.l[j];
    if (dir === 1 ? o <= liq : o >= liq) { outcome = 'liq'; exit = liq; jExit = j; break; }
    if (dir === 1 ? o <= sl : o >= sl) { outcome = 'sl'; exit = o - dir * entry * p.slip; jExit = j; break; }
    if (dir === 1 ? o >= tp : o <= tp) { outcome = 'tp'; exit = o; jExit = j; break; }
    const hitSL = dir === 1 ? l <= sl : h >= sl;
    const hitTP = dir === 1 ? h >= tp : l <= tp;
    if (hitSL && hitTP) ambig = true;
    if (hitSL && (p.conservative || !hitTP)) { outcome = 'sl'; exit = sl - dir * entry * p.slip; jExit = j; break; }
    if (hitTP) { outcome = 'tp'; exit = tp; jExit = j; break; }
  }

  let R;
  if (outcome === 'liq') {
    R = -1;
  } else {
    const pnl = dir * (exit - entry) * QTY - p.fee * QTY * (entry + exit);
    R = pnl / margin;
  }
  if (p.funding && outcome !== 'liq') {
    const ft = p.funding.t, fr = p.funding.r;
    let k = upperBound(ft, b.t[i]), s = 0;
    while (k < ft.length && ft[k] <= b.t[jExit]) { s += fr[k]; k++; }
    R -= dir * s * p.lev; // 多头付正费率，空头收
  }
  return { outcome, R, bars: jExit - i, ambig, entry, exit, jExit, tEntry: b.t[i], dir };
}

function summarize(trades) {
  const n = trades.length;
  const cnt = { tp: 0, sl: 0, liq: 0, timeout: 0 };
  let sumR = 0, amb = 0, winR = 0, winN = 0, lossR = 0, lossN = 0;
  const holds = [];
  for (const t of trades) {
    cnt[t.outcome]++; sumR += t.R; if (t.ambig) amb++;
    holds.push(t.bars);
    if (t.R > 0) { winR += t.R; winN++; } else { lossR += t.R; lossN++; }
  }
  const avgWin = winN ? winR / winN : 0;
  const avgLoss = lossN ? -lossR / lossN : 0;
  holds.sort((a, b) => a - b);
  return {
    n, cnt, win: cnt.tp / n, meanR: sumR / n, avgWin, avgLoss,
    breakeven: avgLoss / (avgWin + avgLoss),
    medHold: holds[Math.floor(n * 0.5)], p90Hold: holds[Math.floor(n * 0.9)],
    amb: n ? amb / n : 0,
  };
}

// ── 主流程 ───────────────────────────────────────────────────────
const raw = (() => { try { return JSON.parse(readFileSync(BARS_CACHE, 'utf8')); } catch { return null; } })();
const b = toBars(raw ?? await fetchBars());

const firstClose = b.c[0], lastClose = b.c[b.n - 1];
let hi = -Infinity, lo = Infinity;
for (let i = 0; i < b.n; i++) { if (b.h[i] > hi) hi = b.h[i]; if (b.l[i] < lo) lo = b.l[i]; }

const iso = (ms) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + 'Z';
console.log(`样本：Binance BTCUSDT 1m，${iso(b.t[0])} → ${iso(b.t[b.n - 1])}，共 ${b.n.toLocaleString()} 根（缺失 ${b.missing} 分钟）`);
console.log(`价格：${firstClose.toLocaleString()} → ${lastClose.toLocaleString()} 美元（区间最高 ${hi.toLocaleString()} / 最低 ${lo.toLocaleString()}）`);

const entryIdx = [];
for (let i = 0; i < b.n - 1; i++) if (b.t[i] % SAMPLE_MS === 0) entryIdx.push(i);
const marginHKD = (px) => QTY * px / LEV * FX; // 1 张在 100x 下的保证金（港币）
console.log(`入场点：每 30 分钟一个（:00 / :30 UTC），共 ${entryIdx.length.toLocaleString()} 个；多空各算一次`);
console.log(`规则：逐仓 100x，1 张 = 0.01 BTC（当前价 1 张保证金 ≈ HK$${marginHKD(lastClose).toFixed(1)}）；止损 -0.3% 止盈 +3%；吃单 0.05%×2；同分钟同时触及按先止损`);
console.log(`逐仓强平距离假设 ≈ ${P(LIQ, 2)}（1/100 − 0.05% 开仓费 − 0.40% 维持保证金），0.3% 止损在强平之前`);

const base = { sl: 0.003, tp: 0.03, fee: TAKER, slip: 0, lev: LEV, liq: LIQ, conservative: true, maxBars: 14 * 1440 };

// 【1】基准：0.3% 止损 / 3% 止盈
const longTr = entryIdx.map(i => simTrade(b, i, 1, base));
const shortTr = entryIdx.map(i => simTrade(b, i, -1, base));
const bothTr = longTr.concat(shortTr);

console.log('\n【1】基准规则结果（100x，SL -0.3%，TP +3%，taker 0.05%×2）');
console.log(padE('方向', 10) + pad('样本', 8) + pad('止盈率', 8) + pad('止损率', 8) + pad('强平', 7) + pad('超时', 7)
  + pad('平均盈利', 10) + pad('平均亏损', 10) + pad('实际胜率', 10) + pad('打平胜率', 10) + pad('每笔期望R', 11) + pad('每笔期望HK$', 11) + pad('中位持仓', 10));
console.log('-'.repeat(118));
for (const [name, tr] of [['做多', longTr], ['做空', shortTr], ['多空各半', bothTr]]) {
  const s = summarize(tr);
  console.log(padE(name, 10) + pad(s.n.toLocaleString(), 8) + pad(P(s.win, 2), 8) + pad(P(s.cnt.sl / s.n, 2), 8)
    + pad(P(s.cnt.liq / s.n, 2), 7) + pad(P(s.cnt.timeout / s.n, 2), 7)
    + pad(R3(s.avgWin), 10) + pad(R3(-s.avgLoss), 10) + pad(P(s.win, 2), 10) + pad(P(s.breakeven, 2), 10)
    + pad(R3(s.meanR), 11) + pad((s.meanR * marginHKD(lastClose)).toFixed(2), 11) + pad(s.medHold + ' 分', 10));
}
{
  const s = summarize(bothTr);
  console.log(`同分钟同时触及止损和止盈的比例：${P(s.amb, 2)}（基准按先止损；若按先止盈，见敏感性）`);
  console.log(`持仓时间：中位 ${s.medHold} 分钟，90 分位 ${s.p90Hold} 分钟`);
  console.log(`读法：每笔风险 1R = 保证金（当前价约 HK$${marginHKD(lastClose).toFixed(1)}）。止盈约 +${s.avgWin.toFixed(2)}R，止损约 -${s.avgLoss.toFixed(2)}R；`);
  console.log(`      实际止盈率 ${P(s.win, 2)} ${s.win >= s.breakeven ? '≥' : '<'} 打平胜率 ${P(s.breakeven, 2)}，每笔期望 ${R3(s.meanR)}（= 每笔亏 HK$${Math.abs(s.meanR * marginHKD(lastClose)).toFixed(2)}）`);
}

// 【2】成本与口径敏感性（多空各半）
console.log('\n【2】成本与口径敏感性（多空各半，SL -0.3%，TP +3%）');
console.log(padE('口径', 34) + pad('止盈率', 8) + pad('每笔期望R', 11) + pad('每笔期望HK$', 11) + pad('打平胜率', 10));
console.log('-'.repeat(76));
const variants = [
  ['无手续费、无滑点（理想）', { fee: 0, slip: 0 }],
  ['挂单 maker 0.02%×2', { fee: MAKER, slip: 0 }],
  ['吃单 taker 0.05%×2（基准）', { fee: TAKER, slip: 0 }],
  ['吃单 + 止损滑点 0.05%', { fee: TAKER, slip: 0.0005 }],
  ['吃单 + 止损滑点 0.10%', { fee: TAKER, slip: 0.001 }],
  ['同分钟冲突按先止盈（乐观）', { fee: TAKER, slip: 0, optimistic: true }],
];
for (const [name, o] of variants) {
  const p = { ...base, ...o };
  if (o.optimistic) p.conservative = false;
  const tr = entryIdx.map(i => simTrade(b, i, 1, p)).concat(entryIdx.map(i => simTrade(b, i, -1, p)));
  const s = summarize(tr);
  console.log(padE(name, 34) + pad(P(s.win, 2), 8) + pad(R3(s.meanR), 11) + pad((s.meanR * marginHKD(lastClose)).toFixed(2), 11) + pad(P(s.breakeven, 2), 10));
}

// 【3】止损/止盈网格（多空各半，taker 0.05%×2，先止损）
console.log('\n【3】止损 × 止盈 网格（多空各半，taker 0.05%×2，先止损；格内：止盈率 / 每笔期望R）');
{
  const sls = [0.002, 0.003, 0.004, 0.005], tps = [0.01, 0.02, 0.03, 0.05];
  console.log(padE('止损\\止盈', 12) + tps.map(t => pad(P(t, 0), 22)).join(''));
  console.log('-'.repeat(100));
  for (const sl of sls) {
    let line = padE(P(sl, 1) + ' 止损', 12);
    for (const tp of tps) {
      const p = { ...base, sl, tp };
      const tr = entryIdx.map(i => simTrade(b, i, 1, p)).concat(entryIdx.map(i => simTrade(b, i, -1, p)));
      const s = summarize(tr);
      line += pad(P(s.win, 1) + ' / ' + R3(s.meanR), 22);
    }
    console.log(line);
  }
  console.log(`注：止损上限取 0.5%，因为 ${P(LIQ, 2)} 就会强平（强平 = 亏光全部保证金）。`);
  console.log('    止损越窄，手续费占止损距离的比例越高（0.2% 止损时来回 0.1% 手续费 = 止损幅度的一半）。');
}

// 【4】分时段（半年）
console.log('\n【4】分时段：每半年（多空各半）');
console.log(padE('区间', 18) + pad('样本', 8) + pad('止盈率', 8) + pad('做多期望R', 11) + pad('做空期望R', 11) + pad('各半期望R', 11));
console.log('-'.repeat(68));
{
  const bucket = (t) => { const d = new Date(t.tEntry); return d.getUTCFullYear() + '-H' + (d.getUTCMonth() < 6 ? '1' : '2'); };
  const keys = [...new Set(bothTr.map(bucket))].sort();
  for (const k of keys) {
    const l = longTr.filter(t => bucket(t) === k);
    const s = shortTr.filter(t => bucket(t) === k);
    const sl = summarize(l), ss = summarize(s);
    const all = summarize(l.concat(s));
    console.log(padE(k, 18) + pad(all.n.toLocaleString(), 8) + pad(P(all.win, 2), 8) + pad(R3(sl.meanR), 11) + pad(R3(ss.meanR), 11) + pad(R3(all.meanR), 11));
  }
}

// 【5】资金费敏感性
const fund = await fetchFunding();
if (fund && fund.t.length) {
  const meanRate = fund.r.reduce((a, v) => a + v, 0) / fund.r.length;
  const pos = fund.r.filter(v => v > 0).length / fund.r.length;
  const p = { ...base, funding: fund };
  const tr = entryIdx.map(i => simTrade(b, i, 1, p)).concat(entryIdx.map(i => simTrade(b, i, -1, p)));
  const s = summarize(tr);
  console.log(`\n【5】资金费敏感性（用 Binance BTCUSDT 资金费费率代理，${fund.t.length} 次结算，均值 ${P(meanRate, 4)}/8h，正费率占 ${P(pos, 0)}）`);
  console.log(`多空各半：止盈率 ${P(s.win, 2)}，每笔期望 ${R3(s.meanR)}（不含资金费为 ${R3(summarize(bothTr).meanR)}）`);
  console.log('注：仅持仓跨过结算时刻（UTC 00:00 / 08:00 / 16:00）才收取资金费；OKX 实际费率与币安略有差异。');
}

// 【6】1000 港币账户模拟
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function runSeq(b, startIdx, nTrades, p, mode, seed) {
  const rnd = rng(seed);
  let equity = START_USD;
  let i = startIdx;
  const eq = [equity];
  let ruinedAt = null, endReason = 'completed';
  for (let k = 0; k < nTrades; k++) {
    if (i >= b.n - 1) { endReason = 'data'; break; }
    const dir = rnd() < 0.5 ? 1 : -1;
    const entry = b.c[i];
    const marginUsd = QTY * entry / LEV;
    const entryFee = p.fee * QTY * entry;
    const contracts = mode === 'fixed' ? 1 : Math.floor(equity / (marginUsd + entryFee));
    if (contracts < 1 || equity < marginUsd + entryFee) { ruinedAt = k; endReason = 'ruined'; break; }
    const tr = simTrade(b, i, dir, p);
    equity += contracts * tr.R * marginUsd;
    if (equity < 0) equity = 0;
    eq.push(equity);
    if (tr.jExit >= b.n - 1) { endReason = 'data'; break; }
    i = tr.jExit;
  }
  return { eq, ruinedAt, endReason };
}
{
  const starts = [];
  for (let i = 0; i < b.n - 1; i++) if (b.t[i] % RUN_STEP_MS === 0) starts.push(i);
  const HORIZONS = [20, 50, 100];
  const HKD = (usd) => usd * FX;

  console.log(`\n【6】1000 港币账户模拟（HK$${START_HKD} ≈ US$${START_USD.toFixed(1)}；每 4 小时取一个起点、随机方向 50/50、一笔结束用同一根收盘立刻开下一笔；基准费率 taker 0.05%）`);

  // 策略 A：每次固定 1 张（保证金 ≈ 38–77 港币）
  const runsA = starts.map(s => runSeq(b, s, 100, base, 'fixed', s + 1));
  console.log('\n策略 A：每次只开 1 张（当前价保证金 ≈ HK$' + marginHKD(lastClose).toFixed(0) + '）');
  console.log(padE('笔数', 8) + pad('起点数', 8) + pad('中位余额', 10) + pad('均值余额', 10) + pad('P10', 9) + pad('P90', 9)
    + pad('亏损概率', 9) + pad('腰斩(<500)', 12) + pad('翻倍(≥2000)', 13) + pad('破产', 8));
  console.log('-'.repeat(98));
  for (const h of HORIZONS) {
    const vals = [], ruined = [];
    let ruin = 0, valid = 0;
    for (const r of runsA) {
      const done = r.eq.length - 1;
      if (r.endReason === 'ruined' && r.ruinedAt < h) { vals.push(r.eq.at(-1)); ruin++; valid++; continue; }
      if (done < h) continue;
      const e = HKD(r.eq[h]);
      vals.push(e); valid++;
      if (e < marginHKD(lastClose) + 2) ruin++;
    }
    vals.sort((a, x) => a - x);
    const mean = vals.reduce((a, x) => a + x, 0) / vals.length;
    console.log(padE(h + ' 笔', 8) + pad(valid, 8) + pad(Math.round(pctile(vals, 0.5)), 10) + pad(Math.round(mean), 10)
      + pad(Math.round(pctile(vals, 0.1)), 9) + pad(Math.round(pctile(vals, 0.9)), 9)
      + pad(P(vals.filter(x => x < START_HKD).length / valid, 1), 9)
      + pad(P(vals.filter(x => x < START_HKD / 2).length / valid, 1), 12)
      + pad(P(vals.filter(x => x >= START_HKD * 2).length / valid, 2), 13)
      + pad(P(ruin / valid, 1), 8));
  }

  // 策略 B：每笔把全部资金押上（按最大可开张数，100x 全仓）
  const runsB = starts.map(s => runSeq(b, s, 100, base, 'allin', s + 1));
  console.log('\n策略 B：每笔全押（全部资金按 100x 开最大张数，起始约 ' + Math.floor(START_USD / (QTY * lastClose / LEV + TAKER * QTY * lastClose)) + ' 张）');
  console.log(padE('笔数', 8) + pad('起点数', 8) + pad('中位余额', 10) + pad('均值余额', 10) + pad('P90', 9)
    + pad('破产率', 9) + pad('翻倍(≥2000)', 13));
  console.log('-'.repeat(80));
  for (const h of HORIZONS) {
    const vals = [];
    let ruin = 0, valid = 0;
    for (const r of runsB) {
      const done = r.eq.length - 1;
      if (r.endReason === 'ruined' && r.ruinedAt < h) { vals.push(HKD(r.eq.at(-1))); ruin++; valid++; continue; }
      if (done < h) continue;
      vals.push(HKD(r.eq[h])); valid++;
      if (r.endReason === 'ruined' && r.ruinedAt === h) {/* 之后才破产，不计 */}
    }
    const mean = vals.reduce((a, x) => a + x, 0) / vals.length;
    console.log(padE(h + ' 笔', 8) + pad(valid, 8) + pad(Math.round(pctile(vals, 0.5)), 10) + pad(Math.round(mean), 10)
      + pad(Math.round(pctile(vals, 0.9)), 9) + pad(P(ruin / valid, 1), 9)
      + pad(P(vals.filter(x => x >= START_HKD * 2).length / valid, 2), 13));
  }
  const ruinTrades = runsB.filter(r => r.ruinedAt !== null).map(r => r.ruinedAt + 1);
  console.log(`策略 B：破产（余额不够再开 1 张）的起点共 ${ruinTrades.length}/${runsB.length}；破产前坚持笔数中位 ${med(ruinTrades)} 笔（最长 ${Math.max(...ruinTrades)} 笔）`);
  console.log('注：两张表都只统计能在 2 年样本内跑完指定笔数的起点；策略 A 的「破产」指余额已不够开 1 张（约 HK$40）。');
}
