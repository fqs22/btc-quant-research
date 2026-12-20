// 模拟《期货上怎么小资金赚到一个亿》里的"期权彩票"策略
//
// 文章核心：小钱买虚值看涨 → 中了就把利润全梭下一次 → 两连中理论上千倍
//
// 数据：白银期货 SI=F（2000-08 → 今）、BTC-USD（2014-09 → 今），来自 Yahoo Finance
// 期权没有历史链，价格用 Black-Scholes 合成：IV = 20 日已实现波动 × 溢价系数
// 假设：无手续费/滑点、按月末收盘结算、权利金全损即归零

const UA = { 'User-Agent': 'Mozilla/5.0' };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const pct = (x, d = 1) => (x >= 0 ? '+' : '') + (x * 100).toFixed(d) + '%';
const P = (x, d = 0) => (x * 100).toFixed(d) + '%';
const num = (x, d = 2) => Number(x).toFixed(d);
const X = (x) => (x >= 100 ? x.toFixed(0) + 'x' : x.toFixed(1) + 'x');

async function yahoo(sym, start) {
  const p1 = Math.floor(Date.parse(start) / 1000), p2 = Math.floor(Date.now() / 1000);
  const u = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?period1=${p1}&period2=${p2}&interval=1d`;
  const r = await fetch(u, { headers: UA });
  const j = (await r.json()).chart.result[0];
  const q = j.indicators.quote[0], out = [];
  for (let i = 0; i < j.timestamp.length; i++) {
    if (q.close[i] == null) continue;
    out.push({ d: new Date(j.timestamp[i] * 1000).toISOString().slice(0, 10), c: q.close[i] });
  }
  return out;
}

// ── Black-Scholes ────────────────────────────────────────────────
function N(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp(-x * x / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}
const bsCall = (S, K, T, iv) => {
  if (T <= 0 || iv <= 0) return Math.max(0, S - K);
  const v = iv * Math.sqrt(T);
  const d1 = (Math.log(S / K) + 0.5 * v * v) / v, d2 = d1 - v;
  return S * N(d1) - K * N(d2);
};
function ivCall(S, K, T, prem) {
  if (prem <= Math.max(0, S - K) + 1e-12) return NaN;
  let lo = 1e-4, hi = 3;
  for (let it = 0; it < 100; it++) {
    const mid = (lo + hi) / 2;
    if (bsCall(S, K, T, mid) > prem) hi = mid; else lo = mid;
  }
  return (lo + hi) / 2;
}

// 截至第 i 根 K 线的已实现年化波动
function rvAt(px, i, ann, win = 20) {
  let s = 0, s2 = 0, c = 0;
  for (let k = i - win; k < i; k++) {
    if (k < 1) continue;
    const r = Math.log(px[k] / px[k - 1]);
    s += r; s2 += r * r; c++;
  }
  if (c < 5) return NaN;
  const mu = s / c;
  return Math.sqrt(Math.max(s2 / c - mu * mu, 0)) * Math.sqrt(ann);
}

// 规则化"彩票"：每 hold 根 K 线买一张 m 虚值看涨，持有到期按收盘结算
function buildTrades(bars, { mult, ivMult, hold, ann }) {
  const px = bars.map(b => b.c);
  const out = [];
  for (let i = 60; i + hold < px.length; i += hold) {
    const S = px[i], K = S * (1 + mult);
    const rv = rvAt(px, i, ann);
    if (!isFinite(rv)) continue;
    const iv = clamp(rv * ivMult, 0.08, 2.5);
    const prem = bsCall(S, K, hold / ann, iv);
    if (!(prem > 0)) continue;
    const payoff = Math.max(0, px[i + hold] - K);
    out.push({ i, date: bars[i].d, mult: payoff / prem, rv, iv, S, K, prem });
  }
  return out;
}

function stats(list) {
  const m = list.map(t => t.mult).sort((a, b) => a - b);
  const n = m.length;
  const mean = m.reduce((a, b) => a + b, 0) / n;
  const med = m[Math.floor(n / 2)];
  return {
    n, mean, med,
    win: m.filter(x => x > 0).length / n,
    ge2: m.filter(x => x >= 2).length / n,
    ge10: m.filter(x => x >= 10).length / n,
    ge50: m.filter(x => x >= 50).length / n,
    max: m[n - 1],
  };
}

// 全梭滚动：从每个起点开始连买 horizon 期，只要有一期归零就破产
function roll(list, horizon) {
  const out = [];
  for (let s = 0; s + horizon <= list.length; s++) {
    let cap = 1, dead = false, peak = 1, hit100 = false, hit1000 = false;
    for (let k = 0; k < horizon; k++) {
      const mu = list[s + k].mult;
      if (!(mu > 0)) { cap = 0; dead = true; break; }
      cap *= mu;
      if (cap > peak) peak = cap;
      if (cap >= 100) hit100 = true;
      if (cap >= 1000) hit1000 = true;
    }
    out.push({ cap, dead, peak, hit100, hit1000 });
  }
  const n = out.length;
  return {
    n,
    ruin: out.filter(x => x.dead).length / n,
    hit100: out.filter(x => x.hit100).length / n,
    hit1000: out.filter(x => x.hit1000).length / n,
    med: [...out].map(x => x.cap).sort((a, b) => a - b)[Math.floor(n / 2)],
    mean: out.reduce((a, b) => a + b.cap, 0) / n,
  };
}

// ── 主流程 ───────────────────────────────────────────────────────
const [ag, btc] = await Promise.all([
  yahoo('SI=F', '2000-01-01'),
  yahoo('BTC-USD', '2014-01-01'),
]);
console.log(`样本：白银 SI=F ${ag[0].d} → ${ag.at(-1).d}（${ag.length} 根）；BTC ${btc[0].d} → ${btc.at(-1).d}（${btc.length} 根）`);

// 【1】文章案例的隐含波动率
console.log('\n【1】文章案例校准：把两笔成交价反推成隐含波动率');
{
  const at = (d) => { let b = null; for (const x of ag) { if (x.d <= d) b = x; else break; } return b; };
  const FX = 245; // 元/千克 ≈ 1 USD/oz × 245（用文章两个锚点反推，仅供换算）
  const rows = [];
  const leg = (buyD, sellD, K_yuan, prem_yuan, label) => {
    const e = at(buyD), x = at(sellD);
    const T = (Date.parse(x.d) - Date.parse(e.d)) / 86400000 / 365;
    const S = e.c * FX, K = K_yuan, prem = prem_yuan;
    const iv = ivCall(S, K, T, prem);
    const payoff = Math.max(0, x.c * FX - K);
    rows.push({ label, e: e.d, x: x.d, S, K, prem, payoff, mult: payoff / prem, iv, T });
  };
  leg('2025-11-27', '2025-12-24', 14000, 56, '第一腿 ag2601c14000');
  leg('2025-12-24', '2026-01-26', 20000, 170, '第二腿 ag2602c20000');
  console.log('腿'.padEnd(22) + '买点'.padStart(12) + '标的'.padStart(9) + '行权'.padStart(9) + '权利金'.padStart(8) + '到期标的'.padStart(9) + '内在'.padStart(8) + '倍数'.padStart(7) + '隐含IV'.padStart(8));
  console.log('-'.repeat(92));
  for (const r of rows) {
    console.log(r.label.padEnd(22) + r.e.padStart(12) + Math.round(r.S).toString().padStart(9)
      + Math.round(r.K).toString().padStart(9) + Math.round(r.prem).toString().padStart(8)
      + Math.round(r.payoff + r.K).toString().padStart(9) + Math.round(r.payoff).toString().padStart(8)
      + X(r.mult).padStart(7) + pct(r.iv, 0).padStart(8));
  }
  const m1 = rows[0].mult, m2 = rows[1].mult;
  console.log(`两连中实测倍数：${X(m1)} × ${X(m2)} = ${X(m1 * m2)}，10 万 → ${(10 * m1 * m2 > 10000 ? (10 * m1 * m2 / 10000).toFixed(2) + ' 亿' : (10 * m1 * m2).toFixed(0) + ' 万')}`);
  console.log(`隐含 IV：${(rows[0].iv * 100).toFixed(0)}% → ${(rows[1].iv * 100).toFixed(0)}%（行情越涨，期权越贵）`);
  // 用模型 IV（RV20×1.15）对照文章成交价，检验定价假设是否接近真实
  {
    const px = ag.map(b => b.c);
    const idx = (d) => { let k = 0; for (let i = 0; i < ag.length; i++) if (ag[i].d <= d) k = i; return k; };
    const modelIv = (d) => rvAt(px, idx(d) + 1, 252) * 1.15;
    console.log(`模型 IV（RV20×1.15）：${(modelIv('2025-11-27') * 100).toFixed(0)}% → ${(modelIv('2025-12-24') * 100).toFixed(0)}%（对照成交隐含）`);
  }
  console.log('注：换算系数 245 为近似；过期日按文章"拿到"的日期取，实际到期日可能差几天。');
}

// 【2】规则化回测
function report(name, bars, opt) {
  console.log(`\n【2】${name}：每 ${opt.hold} 根买一张虚值看涨、到期结算（IV = RV20 × ${opt.ivMult}）`);
  console.log('虚值度'.padEnd(8) + '样本'.padStart(6) + '胜率'.padStart(7) + '均值'.padStart(7) + '中位'.padStart(7) + '≥2x'.padStart(7) + '≥10x'.padStart(7) + '≥50x'.padStart(7) + '最大'.padStart(8));
  console.log('-'.repeat(66));
  const cache = {};
  for (const m of opt.strikes) {
    const tr = buildTrades(bars, { ...opt, mult: m });
    cache[m] = tr;
    const s = stats(tr);
    console.log((`${(m * 100).toFixed(0)}% OTM`).padEnd(8) + String(s.n).padStart(6) + P(s.win, 0).padStart(7)
      + num(s.mean).padStart(7) + num(s.med).padStart(7) + P(s.ge2, 1).padStart(7) + P(s.ge10, 1).padStart(7)
      + P(s.ge50, 1).padStart(7) + (s.max >= 10 ? s.max.toFixed(0) + 'x' : num(s.max)).padStart(8));
  }
  return cache;
}
const agOpt = { strikes: [0.05, 0.08, 0.13], ivMult: 1.15, hold: 21, ann: 252 };
const btcOpt = { strikes: [0.05, 0.08, 0.13], ivMult: 1.15, hold: 30, ann: 365 };
const agCache = report('白银', ag, agOpt);
const btcCache = report('BTC', btc, btcOpt);

// 溢价系数敏感性（只跑 8% OTM）
console.log('\n【2b】溢价系数敏感性（8% OTM）：IV=RV×k 时买方期望倍数');
for (const k of [1.0, 1.15, 1.3, 1.5]) {
  const a = stats(buildTrades(ag, { ...agOpt, mult: 0.08, ivMult: k }));
  const b = stats(buildTrades(btc, { ...btcOpt, mult: 0.08, ivMult: k }));
  console.log(`  k=${k.toFixed(2)}  白银 均值 ${num(a.mean)}x ≥10x ${P(a.ge10, 1).padStart(6)}  |  BTC 均值 ${num(b.mean)}x ≥10x ${P(b.ge10, 1)}`);
}
console.log('  说明：均值 >1 表示按这个 IV 假设期权定价偏便宜（买方赚钱）；真实市场 IV 通常高于实测波动，k 越大越接近卖方有利。');

// 【3】全梭复利与破产
function rollReport(name, list) {
  console.log(`\n【3】${name}：连买 N 期的全梭复利（每期把全部资金押一张，归零即破产）`);
  console.log('期数'.padEnd(8) + '起点数'.padStart(8) + '破产率'.padStart(8) + '≥100x'.padStart(8) + '≥1000x'.padStart(9) + '中位终值'.padStart(9) + '均值终值'.padStart(9));
  console.log('-'.repeat(64));
  for (const h of [2, 6, 12, 24]) {
    const r = roll(list, h);
    console.log((`${h} 期`).padEnd(8) + String(r.n).padStart(8) + P(r.ruin, 1).padStart(8) + P(r.hit100, 2).padStart(8)
      + P(r.hit1000, 2).padStart(9) + num(r.med).padStart(9) + num(r.mean, 1).padStart(9));
  }
  // 两连大中奖的经验频率
  let c2 = 0, c10 = 0, c30 = 0;
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1].mult, b = list[i].mult;
    if (a >= 2 && b >= 2) c2++;
    if (a >= 10 && b >= 10) c10++;
    if (a >= 30 && b >= 30) c30++;
  }
  console.log(`  历史相邻两期都≥2x：${c2} 次；都≥10x：${c10} 次；都≥30x：${c30} 次（共 ${list.length - 1} 对）`);
  let best = 0, bi = -1, geArt = 0;
  for (let i = 1; i < list.length; i++) {
    const p = list[i - 1].mult * list[i].mult;
    if (p > best) { best = p; bi = i - 1; }
    if (p >= 2900) geArt++;
  }
  console.log(`  历史最大两连复合：${X(best)}（${list[bi]?.date} → ${list[bi + 1]?.date}）；≥2900x 的期数：${geArt}`);
}
rollReport('白银 8% OTM', agCache[0.08]);
rollReport('BTC 8% OTM', btcCache[0.08]);

// 【4】"命硬过三关"：期货全仓 + 杠杆，五次机会
function yangHard(name, bars, lev, target, holdMax = 250) {
  const px = bars.map(b => b.c);
  const rets = px.map((v, i) => i ? v / px[i - 1] - 1 : 0);
  const n = px.length;
  let win = 0, ruin = 0, other = 0, daysWin = [], daysRuin = [];
  for (let s = 60; s + 1 < n; s++) {
    let eq = 1, done = false;
    for (let j = s + 1; j < Math.min(n, s + 1 + holdMax); j++) {
      eq *= (1 + lev * rets[j]);
      if (eq <= 0.1) { ruin++; daysRuin.push(j - s); done = true; break; }
      if (eq >= target) { win++; daysWin.push(j - s); done = true; break; }
    }
    if (!done) other++;
  }
  const tot = win + ruin + other;
  const med = a => a.length ? a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)] : NaN;
  return { win: win / tot, ruin: ruin / tot, other: other / tot, medWin: med(daysWin), medRuin: med(daysRuin), tot };
}
console.log('\n【4】"命硬过三关"：全仓杠杆、从每个历史起点开始，看先到目标还是先爆仓');
for (const [nm, bars] of [['白银', ag], ['BTC', btc]]) {
  for (const lev of [5, 10]) {
    for (const [tg, hm] of [[2, 250], [5, 250], [50, 750], [10000, 1500]]) {
      const r = yangHard(nm, bars, lev, tg, hm);
      const p5 = 1 - Math.pow(1 - r.win, 5);
      console.log(`${nm} ${lev}x 目标${tg}倍(${hm}根窗口)：到达 ${P(r.win, 1)}（中位 ${r.medWin} 根）  爆仓 ${P(r.ruin, 1)}（中位 ${r.medRuin} 根）  `
        + `5 次机会内至少成功一次 ${P(p5, 1)}`);
    }
  }
}
console.log('注：爆仓按权益≤10%计；不含手续费、资金费与跳空滑点，实盘只会更差。');
