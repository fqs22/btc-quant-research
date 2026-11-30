// 2020-01 至今：BTC 趋势 + 杠杆 + 止损，¥5,000 起步能做到多少
// 数据：Yahoo BTC-USD 日线，信号滞后 1 日，无前视
// 用法：node btc_2020_leverage.mjs

const SYM = 'BTC-USD';
const START = '2020-01-01';
const FEE = 0.0005;      // 单边 0.05%（按名义）
const FUNDING = 0.0002;  // 多头每日资金费 0.02%（按名义）
const MA_N = 200;
const STOP = 0.10;       // 价格回撤 10% 止损
const CAP = 5000;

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

function run(bars, { lev, useStop = true, useCost = true, useFund = true }) {
  const closes = bars.map(b => b.c);
  const m = ma(closes, MA_N);
  let eq = 1, peak = 1, mdd = 0;
  let pos = 0, entryPx = 0, stopLevel = 0, cooldownLevel = 0;
  const trades = []; let cur = null, liquidations = 0, ruin = false;
  const curve = [];

  for (let i = 1; i < bars.length; i++) {
    const b = bars[i], prev = bars[i - 1];
    const sigOn = m[i - 1] != null && closes[i - 1] > m[i - 1];

    if (pos !== 0) {
      let exitPx = null, type = null;
      const liqPx = entryPx * (1 - 1 / lev);
      if (useStop && b.l < stopLevel) { exitPx = b.o < stopLevel ? b.o : stopLevel; type = 'stop'; }
      if (exitPx === null && b.l <= liqPx) { exitPx = liqPx; type = 'liquidated'; liquidations++; }
      if (exitPx !== null) {
        eq *= 1 + (exitPx / prev.c - 1) * lev;
        if (useFund) eq -= lev * FUNDING;
        if (useCost) eq -= lev * FEE;
        cur.ret = (exitPx / entryPx - 1) * lev;
        cur.date_exit = b.d; cur.type = type;
        trades.push(cur); cur = null;
        cooldownLevel = stopLevel; pos = 0; stopLevel = 0;
        if (type === 'liquidated' || eq <= 0.001) { eq = 0; ruin = true; }
      } else {
        eq *= 1 + (b.c / prev.c - 1) * lev;
        if (useFund) eq -= lev * FUNDING;
        if (eq <= 0.001) { eq = 0; ruin = true; pos = 0; }
      }
    }

    if (!ruin && pos === 0) {
      const canEnter = cooldownLevel === 0 || b.c > cooldownLevel;
      if (canEnter && sigOn) {
        pos = lev; entryPx = b.c; stopLevel = b.c * (1 - STOP);
        if (useCost) eq -= lev * FEE;
        cur = { date_entry: b.d, entry: entryPx }; cooldownLevel = 0;
      }
    } else if (!ruin && pos !== 0 && !sigOn) {
      if (useCost) eq -= lev * FEE;
      cur.ret = (b.c / entryPx - 1) * lev; cur.date_exit = b.d; cur.type = 'trend';
      trades.push(cur); cur = null;
      pos = 0; stopLevel = 0; cooldownLevel = 0;
    }

    if (eq > peak) peak = eq;
    const dd = eq / (peak || 1e-9) - 1;
    if (dd < mdd) mdd = dd;
    curve.push({ d: b.d, eq, peak });
  }

  const years = (new Date(bars.at(-1).d) - new Date(bars[0].d)) / (365.25 * 86400000);
  const cagr = eq > 0 ? eq ** (1 / years) - 1 : -1;
  const wins = trades.filter(t => t.ret > 0), losses = trades.filter(t => t.ret <= 0);

  let trough = { d: '', eq: 1e9, peakEq: 0 };
  for (const p of curve) if (p.eq < trough.eq && p.eq / p.peak - 1 <= mdd + 1e-9) { trough = { d: p.d, eq: p.eq, peakEq: p.peak }; }

  return {
    years, cagr, mdd, finalEq: eq, ruin, liquidations,
    nTrades: trades.length, winRate: trades.length ? wins.length / trades.length : 0,
    avgWin: wins.length ? wins.reduce((a, b) => a + b.ret, 0) / wins.length : 0,
    avgLoss: losses.length ? losses.reduce((a, b) => a + b.ret, 0) / losses.length : 0,
    stops: trades.filter(t => t.type === 'stop').length, trades, curve, trough,
  };
}

async function main() {
  const all = await fetchDaily(SYM);
  const bars = all.filter(x => x.d >= START);
  console.error(`区间 ${bars[0].d} → ${bars.at(-1).d}  ${bars.length} 日`);

  const bh = bars.at(-1).c / bars[0].c;
  const yrs = (new Date(bars.at(-1).d) - new Date(bars[0].d)) / (365.25 * 86400000);
  console.log(`\n【基准】买入持有 1 倍：${bars[0].d} 价格 $${bars[0].c.toFixed(0)} → $${bars.at(-1).c.toFixed(0)}`);
  console.log(`       总收益 ${pct(bh - 1, 0)}，年化 ${pct(bh ** (1 / yrs) - 1)}，¥5,000 → ${money(CAP * bh)}`);

  console.log('\n' + '='.repeat(104));
  console.log('趋势（200日均线）+ 止损10% + 手续费 + 资金费   起点 2020-01-01，本金 ¥5,000');
  console.log('='.repeat(104));
  console.log('杠杆'.padEnd(8) + '年化'.padStart(9) + '最大回撤'.padStart(10) + '交易数'.padStart(7) +
    '胜率'.padStart(7) + '止损'.padStart(6) + '爆仓'.padStart(6) + '   ¥5,000 →');
  console.log('-'.repeat(104));
  for (const lev of [1, 1.5, 2, 3, 5, 10]) {
    const r = run(bars, { lev });
    console.log(
      (lev + 'x').padEnd(8) + (r.ruin ? '归零' : pct(r.cagr)).padStart(9) +
      pct(r.mdd).padStart(10) + String(r.nTrades).padStart(7) + pct(r.winRate, 0).padStart(7) +
      String(r.stops).padStart(6) + String(r.liquidations).padStart(6) + '   ' +
      (r.ruin ? '¥0（爆仓）' : money(CAP * r.finalEq))
    );
  }

  console.log('\n' + '='.repeat(104));
  console.log('对照组：同样杠杆，但不设止损');
  console.log('='.repeat(104));
  console.log('杠杆'.padEnd(8) + '年化'.padStart(9) + '最大回撤'.padStart(10) + '爆仓'.padStart(6) + '   ¥5,000 →');
  console.log('-'.repeat(104));
  for (const lev of [1, 2, 3, 5, 10]) {
    const r = run(bars, { lev, useStop: false });
    console.log((lev + 'x').padEnd(8) + (r.ruin ? '归零' : pct(r.cagr)).padStart(9) +
      pct(r.mdd).padStart(10) + String(r.liquidations).padStart(6) + '   ' +
      (r.ruin ? '¥0（爆仓）' : money(CAP * r.finalEq)));
  }

  // 逐年：1x / 2x / 3x
  const series = { 1: run(bars, { lev: 1 }), 2: run(bars, { lev: 2 }), 3: run(bars, { lev: 3 }) };
  console.log('\n' + '='.repeat(104));
  console.log('逐年收益（含止损与成本）');
  console.log('='.repeat(104));
  console.log('年份'.padEnd(8) + '1倍'.padStart(12) + '2倍'.padStart(12) + '3倍'.padStart(12) + '   BTC现货');
  console.log('-'.repeat(104));

  const yearly = {};
  for (const [lev, res] of Object.entries(series)) {
    const map = new Map();
    for (let i = 1; i < res.curve.length; i++) {
      const y = res.curve[i].d.slice(0, 4);
      const a = res.curve[i - 1].eq, b = res.curve[i].eq;
      if (!map.has(y)) map.set(y, { a, b }); else map.get(y).b = b;
    }
    yearly[lev] = map;
  }
  const ye = new Map();
  for (const b of bars) ye.set(b.d.slice(0, 4), b.c);
  const ys = [...ye.keys()].sort();

  for (const y of ys) {
    const cells = ['1', '2', '3'].map(lev => {
      const m = yearly[lev].get(y);
      if (!m || m.a <= 0) return '—';
      return pct(m.b / m.a - 1, 0);
    });
    const i = ys.indexOf(y);
    const spot = i > 0 ? pct(ye.get(y) / ye.get(ys[i - 1]) - 1, 0) : '—';
    console.log(y.padEnd(8) + cells[0].padStart(12) + cells[1].padStart(12) + cells[2].padStart(12) + '   ' + spot);
  }

  // 2 倍的路径：年末账户余额
  console.log('\n' + '='.repeat(104));
  console.log('2 倍杠杆的真实路径：每年末 ¥5,000 变成多少');
  console.log('='.repeat(104));
  const c2 = series[2].curve;
  const yend = new Map();
  for (const p of c2) yend.set(p.d.slice(0, 4), p.eq);
  for (const [y, e] of yend) {
    const bar = '█'.repeat(Math.max(0, Math.min(40, Math.round(Math.log10(Math.max(e, 1e-9)) * 10 + 40))));
    console.log(`${y}  ${money(CAP * e).padStart(14)}  ${bar}`);
  }

  const r2 = series[2];
  console.log(`\n2 倍杠杆最深回撤 ${pct(r2.mdd)}：从 ${money(CAP * r2.trough.peakEq)} 跌到 ${money(CAP * r2.trough.eq)}（${r2.trough.d}）`);
  console.log(`2 倍杠杆最终：${money(CAP * r2.finalEq)}，年化 ${pct(r2.cagr)}，共 ${r2.nTrades} 笔交易，胜率 ${pct(r2.winRate, 0)}`);
  console.log(`平均盈利 ${pct(r2.avgWin, 0)}，平均亏损 ${pct(r2.avgLoss)}，止损出场 ${r2.stops} 次`);

  // 如果 2020 年只投一次、不交易
  console.log('\n' + '='.repeat(104));
  console.log('对比：如果不做任何交易，只是 2020-01 买入并持有（1 倍）');
  console.log(`      ¥5,000 → ${money(CAP * bh)}（${pct(bh - 1, 0)}）`);
  console.log('='.repeat(104));
}

main().catch(e => { console.error(e); process.exit(1); });
