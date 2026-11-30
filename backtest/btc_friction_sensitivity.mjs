// 这套策略对"实盘误差"到底敏感不敏感？
// 逐个拆开：滑点 / 资金费 / 信号延迟 / 假信号
// 用法：node btc_friction_sensitivity.mjs

const SYM = 'BTC-USD';
const START = '2020-01-01';
const MA_N = 200;
const CAP = 5000;
const STOP = 0.10;

async function fetchDaily(sym) {
  const p1 = Math.floor(Date.UTC(2013, 0, 1) / 1000);
  const p2 = Math.floor(Date.now() / 1000);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?period1=${p1}&period2=${p2}&interval=1d`;
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  const res = (await r.json()).chart.result[0];
  const q = res.indicators.quote[0];
  const out = [];
  for (let i = 0; i < res.timestamp.length; i++) {
    if (q.close[i] == null) continue;
    out.push({
      d: new Date(res.timestamp[i] * 1000).toISOString().slice(0, 10),
      o: q.open[i] ?? q.close[i], c: q.close[i],
      h: q.high[i] ?? q.close[i], l: q.low[i] ?? q.close[i],
    });
  }
  return out;
}

const pct = (x, d = 1) => (x >= 0 ? '+' : '') + (x * 100).toFixed(d) + '%';
const money = x => '¥' + Math.round(x).toLocaleString('en-US');

function ma(arr, n) {
  const out = new Array(arr.length).fill(null);
  let s = 0;
  for (let i = 0; i < arr.length; i++) {
    s += arr[i];
    if (i >= n) s -= arr[i - n];
    if (i >= n - 1) out[i] = s / n;
  }
  return out;
}

function run(bars, { lev = 2, slip = 0.0005, funding = 0.0002, delay = 1, useStop = true, useFund = true }) {
  const closes = bars.map(b => b.c);
  const m = ma(closes, MA_N);
  let eq = 1, peak = 1, mdd = 0;
  let pos = 0, entryPx = 0, stopLevel = 0, cooldown = 0;
  let nTrades = 0, wins = 0, stops = 0, frictionTotal = 0;
  const curve = [];

  for (let i = 1; i < bars.length; i++) {
    const b = bars[i], prev = bars[i - 1];
    const sIdx = i - delay;
    const sigOn = sIdx >= 0 && m[sIdx] != null && closes[sIdx] > m[sIdx];

    if (pos !== 0) {
      let exitPx = null;
      const liqPx = entryPx * (1 - 1 / lev);
      if (useStop && b.l < stopLevel) { exitPx = b.o < stopLevel ? b.o : stopLevel; stops++; }
      if (exitPx === null && b.l <= liqPx) exitPx = liqPx;
      if (exitPx !== null) {
        eq *= 1 + (exitPx / prev.c - 1) * lev;
        if (useFund) { const f = lev * funding; eq -= f; frictionTotal += f; }
        const sl = lev * slip; eq -= sl; frictionTotal += sl;
        const r = (exitPx / entryPx - 1) * lev;
        nTrades++; if (r > 0) wins++;
        cooldown = stopLevel; pos = 0; stopLevel = 0;
        if (eq <= 0.001) { eq = 0; curve.push({ d: b.d, eq, peak }); break; }
      } else {
        eq *= 1 + (b.c / prev.c - 1) * lev;
        if (useFund) { const f = lev * funding; eq -= f; frictionTotal += f; }
        if (eq <= 0.001) { eq = 0; curve.push({ d: b.d, eq, peak }); break; }
      }
    }

    if (pos === 0 && eq > 0) {
      const canEnter = cooldown === 0 || b.c > cooldown;
      if (canEnter && sigOn) {
        pos = lev; entryPx = b.c; stopLevel = b.c * (1 - STOP);
        const sl = lev * slip; eq -= sl; frictionTotal += sl;
        cooldown = 0;
      }
    } else if (pos !== 0 && !sigOn) {
      const sl = lev * slip; eq -= sl; frictionTotal += sl;
      const r = (b.c / entryPx - 1) * lev;
      nTrades++; if (r > 0) wins++;
      pos = 0; stopLevel = 0; cooldown = 0;
    }

    if (eq > peak) peak = eq;
    const dd = eq / (peak || 1e-9) - 1;
    if (dd < mdd) mdd = dd;
    curve.push({ d: b.d, eq, peak });
  }

  const yrs = (new Date(bars.at(-1).d) - new Date(bars[0].d)) / (365.25 * 86400000);
  const cagr = eq > 0 ? eq ** (1 / yrs) - 1 : -1;
  return { eq, cagr, mdd, nTrades, wins, stops, frictionTotal, yrs };
}

async function main() {
  const all = await fetchDaily(SYM);
  const bars = all.filter(x => x.d >= START);
  console.log(`区间 ${bars[0].d} → ${bars.at(-1).d}   ${bars.length} 日   ~${((new Date(bars.at(-1).d) - new Date(bars[0].d)) / (365.25 * 86400000)).toFixed(1)} 年`);
  console.log(`基准：2 倍 + 止损 + 手续费 0.05%/边 + 资金费 0.02%/日 + 信号延迟 1 日`);
  console.log(`基准结果：${money(CAP * run(bars, {}).eq)}\n`);

  // 1) 滑点灵敏度
  console.log('='.repeat(80));
  console.log('一、滑点灵敏度（每边额外成本，按名义持仓）');
  console.log('='.repeat(80));
  console.log('每边滑点'.padEnd(12) + '年化'.padStart(10) + '最终'.padStart(14) + '相比基准'.padStart(12));
  console.log('-'.repeat(80));
  const base = run(bars, { slip: 0 }).eq;
  for (const s of [0, 0.0001, 0.0005, 0.001, 0.002, 0.005]) {
    const r = run(bars, { slip: s });
    const label = s === 0 ? '0（无摩擦）' : (s * 100).toFixed(2) + '%';
    console.log(label.padEnd(12) + (r.eq > 0 ? pct(r.cagr) : '归零').padStart(10) +
      money(CAP * r.eq).padStart(14) + ((r.eq / base - 1) * 100).toFixed(0).padStart(11) + '%');
  }

  // 2) 资金费灵敏度
  console.log('\n' + '='.repeat(80));
  console.log('二、资金费灵敏度（每日多头费率，按名义持仓，2 倍杠杆即 ×2）');
  console.log('='.repeat(80));
  console.log('每日费率'.padEnd(12) + '折年化'.padStart(10) + '年化'.padStart(10) + '最终'.padStart(14) + '相比基准'.padStart(12));
  console.log('-'.repeat(80));
  for (const f of [0, 0.0001, 0.0002, 0.0003, 0.0005, 0.001]) {
    const r = run(bars, { funding: f });
    console.log(((f * 100).toFixed(3) + '%').padEnd(12) + (f * 365 * 2 * 100).toFixed(1).padStart(9) + '%' +
      (r.eq > 0 ? pct(r.cagr) : '归零').padStart(10) + money(CAP * r.eq).padStart(14) +
      ((r.eq / base - 1) * 100).toFixed(0).padStart(11) + '%');
  }

  // 3) 信号延迟
  console.log('\n' + '='.repeat(80));
  console.log('三、信号延迟灵敏度（看到收盘价后，隔几天才成交）');
  console.log('='.repeat(80));
  console.log('延迟'.padEnd(12) + '年化'.padStart(10) + '最终'.padStart(14) + '相比基准'.padStart(12));
  console.log('-'.repeat(80));
  for (const d of [0, 1, 2, 3, 5, 7]) {
    const r = run(bars, { delay: d });
    const label = d === 0 ? '当日收盘成交（不可能）' : d + ' 日';
    console.log(label.padEnd(12) + (r.eq > 0 ? pct(r.cagr) : '归零').padStart(10) +
      money(CAP * r.eq).padStart(14) + ((r.eq / base - 1) * 100).toFixed(0).padStart(11) + '%');
  }

  // 4) 汇总：真实世界组合
  console.log('\n' + '='.repeat(80));
  console.log('四、真实世界组合（滑点 + 偏高资金费 + 延迟 1 日）');
  console.log('='.repeat(80));
  const cases = [
    ['理想回测（无滑点无资金费）', { slip: 0, funding: 0, useFund: false }],
    ['乐观（滑点0.05%，资金费0.01%/日）', { slip: 0.0005, funding: 0.0001 }],
    ['中性（滑点0.10%，资金费0.02%/日）', { slip: 0.001, funding: 0.0002 }],
    ['现实（滑点0.15%，资金费0.03%/日）', { slip: 0.0015, funding: 0.0003 }],
    ['悲观（滑点0.30%，资金费0.05%/日）', { slip: 0.003, funding: 0.0005 }],
  ];
  console.log('情景'.padEnd(34) + '年化'.padStart(10) + '最大回撤'.padStart(10) + '最终'.padStart(14) + '累计摩擦'.padStart(11));
  console.log('-'.repeat(80));
  for (const [name, p] of cases) {
    const r = run(bars, p);
    console.log(name.padEnd(34) + (r.eq > 0 ? pct(r.cagr) : '归零').padStart(10) +
      pct(r.mdd).padStart(10) + money(CAP * r.eq).padStart(14) +
      ('-' + (r.frictionTotal * 100).toFixed(0) + '%').padStart(11));
  }

  // 5) 关键：摩擦总成本拆解
  const rPos = run(bars, { slip: 0.0015, funding: 0.0003, useFund: true });
  const rNoFund = run(bars, { slip: 0.0015, funding: 0, useFund: false });
  console.log('\n' + '='.repeat(80));
  console.log('五、拆解：现实情景下，哪种摩擦最贵');
  console.log('='.repeat(80));
  console.log(`仅滑点 0.15%/边，无资金费        ${money(CAP * rNoFund.eq)}  （${rNoFund.nTrades} 笔交易）`);
  console.log(`仅资金费 0.03%/日（22%/年×2倍）   ${money(CAP * run(bars, { slip: 0, funding: 0.0003 }).eq)}`);
  console.log(`两者都有                          ${money(CAP * rPos.eq)}`);
  console.log(`\n滑点总成本 ≈ ${((1 - rNoFund.eq / base) * 100).toFixed(0)}% 的最终权益`);
  console.log(`资金费总成本 ≈ ${((1 - run(bars, { slip: 0, funding: 0.0003 }).eq / base) * 100).toFixed(0)}% 的最终权益`);
  console.log(`\n注意：${rPos.nTrades} 笔交易 / ${rPos.yrs.toFixed(1)} 年 = 每年 ${(rPos.nTrades / rPos.yrs).toFixed(1)} 笔`);
  console.log(`胜率 ${pct(rPos.wins / rPos.nTrades, 0)}（${rPos.wins}/${rPos.nTrades}）`);
}

main().catch(e => { console.error(e); process.exit(1); });
