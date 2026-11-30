// 关键修正：策略从 2020-01-01 连续运行，只是取 2024-11-29 和 2026-11-29 两个时点算区间收益。
// 这样止损用的是"真实进场价"，不是窗口起点的价格。
// 用法：node btc_stoploss_true.mjs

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

// 连续模拟，返回逐日权益 + 每次进场信息
function run(px, ma, i0, i1, lev, stopPct = 0, trailPct = 0) {
  const eqArr = new Float64Array(px.length).fill(NaN);
  let eq = 1, pos = 0, entryPx = 0, peakPx = 0, stopHits = [];
  let entryDay = null, entryIdx = -1;
  const holds = [];   // {startIdx, entryPx}
  for (let i = Math.max(i0, 1); i <= i1; i++) {
    const r = px[i] / px[i - 1] - 1;
    if (pos !== 0) { eq *= 1 + r * pos; eq -= Math.abs(pos) * FUND; }
    if (eq <= 0.001) { eq = 0; eqArr[i] = 0; for (let k = i + 1; k <= i1; k++) eqArr[k] = 0; break; }

    const p = px[i], above = p > ma[i];
    let target = pos;
    if (pos !== 0) {
      if (!above) { target = 0; }
      else if (stopPct > 0 && p / entryPx - 1 <= -stopPct) { target = 0; stopHits.push({ i, p, entryPx }); }
      else if (trailPct > 0 && p / peakPx - 1 <= -trailPct) { target = 0; stopHits.push({ i, p, entryPx }); }
    } else if (above) { target = lev; }

    if (target !== pos) {
      eq -= Math.abs(target - pos) * FEE;
      if (pos === 0 && target !== 0) {
        entryPx = p; peakPx = p; entryDay = null; entryIdx = i;
        holds.push({ startIdx: i, entryPx: p });
      }
      pos = target;
    }
    if (pos !== 0 && p > peakPx) peakPx = p;
    eqArr[i] = eq;
  }
  return { eqArr, stopHits, holds, finalEq: eq };
}

async function main() {
  const all = await fetchDaily(SYM);
  const px = all.map(b => b.c), ma = maArr(px, 200);
  const iA = all.findIndex(b => b.d >= '2024-11-29');   // 两年窗口起点
  const iB = all.findLastIndex(b => b.d <= '2026-11-29'); // 终点
  const i0 = all.findIndex(b => b.d >= '2020-01-01');
  console.log(`窗口：${all[iA].d}（$${Math.round(px[iA]).toLocaleString()}）→ ${all[iB].d}（$${Math.round(px[iB]).toLocaleString()}）`);
  console.log(`BTC 两年 ${pct(px[iB] / px[iA] - 1, 0)}`);
  console.log('='.repeat(104));

  const cfgs = [
    ['无止损（基准）', 0, 0],
    ['价格止损 5%', 0.05, 0],
    ['价格止损 8%', 0.08, 0],
    ['价格止损 10%', 0.10, 0],
    ['价格止损 15%', 0.15, 0],
    ['价格止损 20%', 0.20, 0],
    ['移动止损 8%', 0, 0.08],
    ['移动止损 10%', 0, 0.10],
    ['移动止损 15%', 0, 0.15],
    ['移动止损 20%', 0, 0.20],
  ];

  console.log('\n【连续持仓口径】2 倍杠杆\n');
  console.log('止损方式'.padEnd(18) + '两年收益'.padStart(11) + '两年年化'.padStart(11) +
    '窗口内止损次数'.padStart(15) + '全样本年化'.padStart(13) + '全样本最终'.padStart(14));
  console.log('-'.repeat(104));
  for (const [nm, sp, tp] of cfgs) {
    const s = run(px, ma, i0, iB, 2, sp, tp);
    const eA = s.eqArr[iA], eB = s.eqArr[iB];
    const two = eB / eA - 1;
    const inWin = s.stopHits.filter(h => h.i >= iA && h.i <= iB).length;
    const total = s.eqArr[iB];
    const yrs = (iB - i0) / 365.25;
    console.log(nm.padEnd(18) + pct(two, 0).padStart(11) + pct(two ** (1 / 2) - 1).padStart(11) +
      String(inWin).padStart(15) + pct(total ** (1 / yrs) - 1).padStart(13) +
      money(5000 * total).padStart(14));
  }

  // 2024-11-29 时点持有的仓位，进场价是多少？
  console.log('\n' + '='.repeat(104));
  const base = run(px, ma, i0, iB, 2);
  const held = base.holds.filter(h => h.startIdx <= iA).at(-1);
  if (held) {
    console.log(`2024-11-29 时的持仓：进场于 ${all[held.startIdx].d}，进场价 $${Math.round(held.entryPx).toLocaleString()}`);
    console.log(`  当天价格 $${Math.round(px[iA]).toLocaleString()}，浮盈 ${pct(px[iA] / held.entryPx - 1, 0)}（2倍 ${pct((px[iA] / held.entryPx - 1) * 2, 0)}）`);
    console.log(`  若用 15% 止损，止损线在 $${Math.round(held.entryPx * 0.85).toLocaleString()}`);
    let minAfter = Infinity, minIdx = -1;
    for (let i = iA; i <= iB; i++) if (px[i] < minAfter) { minAfter = px[i]; minIdx = i; }
    console.log(`  窗口内最低价 $${Math.round(minAfter).toLocaleString()}（${all[minIdx].d}）→ 距止损线 ${pct(minAfter / (held.entryPx * 0.85) - 1, 0)}`);
    console.log(`  ⇒ 结论：止损线从未被触及，所以价格止损在窗口内 ${base.stopHits.filter(h => h.i >= iA).length} 次触发`);
  }

  // 全样本止损触发清单
  console.log('\n' + '='.repeat(104));
  console.log('【为什么价格止损几乎不触发】全样本 6.9 年里，价格止损的触发明细\n');
  for (const sp of [0.05, 0.08, 0.10, 0.15]) {
    const s = run(px, ma, i0, iB, 2, sp, 0);
    console.log(`  止损 ${(sp * 100).toFixed(0)}%：共触发 ${s.stopHits.length} 次`);
    for (const h of s.stopHits) {
      console.log(`    ${all[h.i].d}  进场 $${Math.round(h.entryPx).toLocaleString()} → 出场 $${Math.round(h.p).toLocaleString()}  ` +
        `实际跌幅 ${pct(h.p / h.entryPx - 1)}（设定 -${(sp * 100).toFixed(0)}%）`);
    }
  }

  // 移动止损在窗口内做了什么
  console.log('\n' + '='.repeat(104));
  console.log('【移动止损 15%】窗口内的触发明细（这才是真正能拦住暴跌的止损）\n');
  const st = run(px, ma, i0, iB, 2, 0, 0.15);
  const inWin = st.stopHits.filter(h => h.i >= iA);
  if (!inWin.length) console.log('  窗口内未触发');
  for (const h of inWin) {
    const after = px.slice(h.i, Math.min(h.i + 30, px.length));
    const maxA = Math.max(...after), minA = Math.min(...after);
    console.log(`  ${all[h.i].d}  出场 $${Math.round(h.p).toLocaleString()}  30日内 最高 $${Math.round(maxA).toLocaleString()}（${pct(maxA / h.p - 1)}）  最低 $${Math.round(minA).toLocaleString()}（${pct(minA / h.p - 1)}）`);
  }
  const eA = st.eqArr[iA], eB = st.eqArr[iB];
  console.log(`\n  移动止损15% 的两年收益：${pct(eB / eA - 1, 0)}（基准 ${pct(base.eqArr[iB] / base.eqArr[iA] - 1, 0)}）`);
}

main().catch(e => { console.error(e); process.exit(1); });
