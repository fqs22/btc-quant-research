// 200 日均线 + 止损：止损到底救了什么，又毁了什么
// 用法：node btc_stoploss_test.mjs

const SYM = 'BTC-USD';
const FEE = 0.0005, FUND = 0.0002;

async function fetchDaily(sym) {
  const p1 = Math.floor(Date.UTC(2013, 0, 1) / 1000), p2 = Math.floor(Date.now() / 1000);
  const u = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?period1=${p1}&period2=${p2}&interval=1d`;
  const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  const res = (await r.json()).chart.result[0], q = res.indicators.quote[0];
  const out = [];
  for (let i = 0; i < res.timestamp.length; i++)
    if (q.close[i] != null) out.push({ d: new Date(res.timestamp[i] * 1000).toISOString().slice(0, 10), c: q.close[i] });
  return out;
}
const pct = (x, d = 1) => (x >= 0 ? '+' : '') + (x * 100).toFixed(d) + '%';
const money = x => Math.abs(x) >= 1e4 ? '¥' + (x / 1e4).toFixed(1) + '万' : '¥' + Math.round(x).toLocaleString();

function maArr(px, n) {
  const o = new Float64Array(px.length).fill(NaN); let s = 0;
  for (let i = 0; i < px.length; i++) { s += px[i]; if (i >= n) s -= px[i - n]; if (i >= n - 1) o[i] = s / n; }
  return o;
}

// stopPct: 从进场价回撤多少（价格口径）触发止损，0=不止损
// trailPct: 从持仓期最高价回撤多少触发移动止损，0=不用
// reentry: 'immediate' | 'cross' | number(冷却天数)
function sim(px, ma, i0, i1, lev, stopPct = 0, trailPct = 0, reentry = 'immediate') {
  let eq = 1, peakEq = 1, mdd = 0;
  let pos = 0, entryPx = 0, peakPx = 0, armed = true, cool = 0;
  let nTrades = 0, stopCount = 0;
  for (let i = Math.max(i0, 1); i <= i1; i++) {
    // 当日持仓（来自前一日收盘的决策）
    const r = px[i] / px[i - 1] - 1;
    if (pos !== 0) { eq *= 1 + r * pos; eq -= Math.abs(pos) * FUND; }
    if (eq <= 0.001) { eq = 0; break; }

    // 收盘时决定明日仓位
    const p = px[i], m = ma[i], above = p > m;
    if (cool > 0) cool--;
    if (!armed && !above) armed = true;

    let target;
    const base = (armed && cool === 0 && above) ? lev : 0;

    if (pos !== 0) {
      let forceOut = false, stoppedOrTrailed = false;
      if (!above) forceOut = true;
      else if (stopPct > 0 && p / entryPx - 1 <= -stopPct) { forceOut = true; stoppedOrTrailed = true; }
      else if (trailPct > 0 && p / peakPx - 1 <= -trailPct) { forceOut = true; stoppedOrTrailed = true; }
      if (forceOut) {
        target = 0;
        if (stoppedOrTrailed) {
          stopCount++;
          armed = (reentry === 'immediate');
          if (typeof reentry === 'number') cool = reentry;
        } else armed = true;
      } else target = pos;
    } else {
      target = base;
      if (target !== 0) { entryPx = p; peakPx = p; }
    }

    if (target !== pos) {
      eq -= Math.abs(target - pos) * FEE;
      if (pos === 0 && target !== 0) nTrades++;
    }
    pos = target;
    if (pos !== 0 && p > peakPx) peakPx = p;

    if (eq > peakEq) peakEq = eq;
    mdd = Math.min(mdd, eq / peakEq - 1);
  }
  const days = i1 - Math.max(i0, 1) + 1, years = days / 365.25;
  return { eq, cagr: eq > 0 ? eq ** (1 / years) - 1 : -1, mdd, years, stopCount, nTrades };
}

// 打印某窗口内 2 倍杠杆在"不同止损"下的逐笔
async function main() {
  const all = await fetchDaily(SYM);
  const px = all.map(b => b.c), ma = maArr(px, 200);

  const W = [
    ['最近两年', '2024-11-29', '2026-11-29'],
    ['全样本 6.9年', '2020-01-01', '2026-11-29'],
  ];

  for (const [label, from, to] of W) {
    const i0 = all.findIndex(b => b.d >= from), i1 = all.findLastIndex(b => b.d <= to);
    console.log('\n' + '='.repeat(100));
    console.log(`【${label}】2 倍杠杆，不同止损方式\n`);
    console.log('止损方式'.padEnd(26) + '总收益'.padStart(11) + '年化'.padStart(11) +
      '最大回撤'.padStart(11) + '止损次数'.padStart(10) + '交易数'.padStart(9) + '¥5,000变'.padStart(13));
    console.log('-'.repeat(100));

    const rows = [
      ['无止损（基准）', 0, 0, 'immediate'],
      ['价格止损 5%', 0.05, 0, 'immediate'],
      ['价格止损 8%', 0.08, 0, 'immediate'],
      ['价格止损 10%', 0.10, 0, 'immediate'],
      ['价格止损 15%', 0.15, 0, 'immediate'],
      ['价格止损 20%', 0.20, 0, 'immediate'],
      ['价格止损 25%', 0.25, 0, 'immediate'],
      ['移动止损 10%', 0, 0.10, 'immediate'],
      ['移动止损 15%', 0, 0.15, 'immediate'],
      ['移动止损 20%', 0, 0.20, 'immediate'],
      ['价格止损15%+需重新穿越', 0.15, 0, 'cross'],
      ['价格止损15%+冷却10天', 0.15, 0, 10],
    ];
    for (const [nm, sp, tp, re] of rows) {
      const s = sim(px, ma, i0, i1, 2, sp, tp, re);
      console.log(nm.padEnd(26) + pct(s.eq - 1, 0).padStart(11) + pct(s.cagr).padStart(11) +
        pct(s.mdd).padStart(11) + String(s.stopCount).padStart(10) +
        String(s.nTrades).padStart(9) + money(5000 * s.eq).padStart(13));
    }
  }

  // 专项：第一笔那 101 天，止损会在哪天、哪个价位出场
  console.log('\n' + '='.repeat(100));
  console.log('【专项】2024-11-29 进场（$97,462）→ 2025-03-10 出场（$78,532），这 101 天里止损会怎么走\n');
  const i0 = all.findIndex(b => b.d >= '2024-11-29');
  const entry = px[i0];
  console.log('止损线'.padEnd(12) + '触发日'.padStart(14) + '触发价'.padStart(12) +
    '省下的跌幅'.padStart(12) + '2倍省下'.padStart(11) + '之后价格走势');
  console.log('-'.repeat(100));
  for (const sp of [0.05, 0.08, 0.10, 0.15, 0.20]) {
    const line = entry * (1 - sp);
    let hit = -1;
    for (let i = i0; i < Math.min(i0 + 120, px.length); i++) if (px[i] <= line) { hit = i; break; }
    if (hit < 0) { console.log(`${(sp * 100 + '%').padEnd(12)}未触发`); continue; }
    // 触发后 30 天内的最高价（看会不会错过反弹）
    const after = px.slice(hit, Math.min(hit + 30, px.length));
    const maxAfter = Math.max(...after);
    console.log(((sp * 100).toFixed(0) + '%').padEnd(12) + all[hit].d.padStart(14) +
      ('$' + Math.round(px[hit]).toLocaleString()).padStart(12) +
      pct(-sp).padStart(12) + pct(-sp * 2).padStart(11) +
      `  30日内最高 $${Math.round(maxAfter).toLocaleString()}（${pct(maxAfter / px[hit] - 1)}）`);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
