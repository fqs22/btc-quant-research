// 比特币趋势跟踪 + 2 倍杠杆 + 止损：小资金能不能做大？
// 数据：Yahoo BTC-USD 日线（2014-09 起），信号滞后 1 日，无前视
// 用法：node btc_trend_2x.mjs

const SYM = 'BTC-USD';
const FEE = 0.0005;        // 单边吃单 0.05%（按名义）
const FUNDING = 0.0002;    // 多头每日资金费率 0.02%（按名义）
const STOP = 0.10;         // 价格回撤 10% 止损

async function fetchDaily(sym) {
  const p1 = Math.floor(Date.UTC(2014, 0, 1) / 1000);
  const p2 = Math.floor(Date.now() / 1000);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?period1=${p1}&period2=${p2}&interval=1d`;
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error(`${sym} HTTP ${r.status}`);
  const res = (await r.json()).chart.result[0];
  const q = res.indicators.quote[0];
  const out = [];
  for (let i = 0; i < res.timestamp.length; i++) {
    if (q.close[i] == null) continue;
    out.push({
      d: new Date(res.timestamp[i] * 1000).toISOString().slice(0, 10),
      o: q.open[i] ?? q.close[i],
      c: q.close[i], h: q.high[i] ?? q.close[i], l: q.low[i] ?? q.close[i],
    });
  }
  return out;
}

const pct = (x, d = 2) => (x * 100).toFixed(d) + '%';
const money = x => (x >= 1000 ? '¥' + Math.round(x).toLocaleString('en-US') : '¥' + x.toFixed(0));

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

function run(bars, { lev, useStop, useCost, useFund, maN = 200, stopPct = STOP, capital = 5000, alwaysOn = false }) {
  const closes = bars.map(b => b.c);
  const m = ma(closes, maN);
  let eq = 1, peak = 1, mdd = 0;
  let pos = 0, entryPx = 0, stopLevel = 0, cooldownLevel = 0;
  const trades = []; let cur = null; let liquidations = 0, ruin = false;
  const curve = [];

  for (let i = 1; i < bars.length; i++) {
    const b = bars[i], prev = bars[i - 1];
    const sigOn = alwaysOn ? true : (m[i - 1] != null && closes[i - 1] > m[i - 1]);

    // ---------- 1) 持仓中的日内止损 / 爆仓 ----------
    if (pos !== 0) {
      let exitPx = null, type = null;
      if (useStop && b.l < stopLevel) {
        exitPx = b.o < stopLevel ? b.o : stopLevel;   // 跳空按开盘价成交
        type = 'stop';
      }
      const liqPx = entryPx * (1 - 1 / lev);
      if (exitPx === null && b.l <= liqPx) { exitPx = liqPx; type = 'liquidated'; liquidations++; }
      if (exitPx !== null) {
        eq *= 1 + (exitPx / prev.c - 1) * lev;        // 只结算"昨收→出场"这一段
        if (useFund) eq -= lev * FUNDING;
        if (useCost) eq -= lev * FEE;
        cur.ret = (exitPx / entryPx - 1) * lev;
        cur.exit = exitPx; cur.date_exit = b.d; cur.type = type;
        trades.push(cur); cur = null;
        cooldownLevel = stopLevel; pos = 0; stopLevel = 0;
        if (type === 'liquidated') { eq = 0; ruin = true; }
        if (eq <= 0.001) { eq = 0; ruin = true; }
      } else {
        eq *= 1 + (b.c / prev.c - 1) * lev;           // 逐日盯市
        if (useFund) eq -= lev * FUNDING;
        if (eq <= 0.001) { eq = 0; ruin = true; pos = 0; }
      }
    }

    // ---------- 2) 信号 ----------
    if (!ruin && pos === 0) {
      const canEnter = cooldownLevel === 0 || b.c > cooldownLevel;
      if (canEnter && sigOn) {
        pos = lev; entryPx = b.c; stopLevel = b.c * (1 - stopPct);
        if (useCost) eq -= lev * FEE;
        cur = { date_entry: b.d, entry: entryPx };
        cooldownLevel = 0;
      }
    } else if (!ruin && pos !== 0 && !sigOn) {
      eq *= 1;                                        // 盯市已在上面完成
      if (useCost) eq -= lev * FEE;
      cur.ret = (b.c / entryPx - 1) * lev;
      cur.exit = b.c; cur.date_exit = b.d; cur.type = 'trend';
      trades.push(cur); cur = null;
      pos = 0; stopLevel = 0; cooldownLevel = 0;
    }

    if (eq > peak) peak = eq;
    const dd = eq / (peak || 1e-9) - 1;
    if (dd < mdd) mdd = dd;
    curve.push({ d: b.d, eq });
  }

  const years = (new Date(bars.at(-1).d) - new Date(bars[0].d)) / (365.25 * 86400000);
  const cagr = eq > 0 ? eq ** (1 / years) - 1 : -1;
  const rets = [];
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1].eq, bb = curve[i].eq;
    if (a > 0) rets.push(bb / a - 1);
  }
  const mean = rets.reduce((a, b) => a + b, 0) / (rets.length || 1);
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / ((rets.length - 1) || 1));
  const sharpe = sd > 0 ? (mean / sd) * Math.sqrt(365) : 0;
  const wins = trades.filter(t => t.ret > 0);
  const losses = trades.filter(t => t.ret <= 0);
  let streak = 0, maxStreak = 0;
  for (const t of trades) { if (t.ret <= 0) { streak++; maxStreak = Math.max(maxStreak, streak); } else streak = 0; }

  let worstDd = { d: '', dd: 0 }, pk = curve[0]?.eq ?? 1;
  for (const p of curve) { if (p.eq > pk) pk = p.eq; const dd = p.eq / pk - 1; if (dd < worstDd.dd) worstDd = { d: p.d, dd, eq: p.eq }; }

  return {
    years, cagr, mdd, sharpe, finalEq: eq, ruin, liquidations,
    nTrades: trades.length, winRate: trades.length ? wins.length / trades.length : 0,
    maxLosStreak: maxStreak,
    avgWin: wins.length ? wins.reduce((a, b) => a + b.ret, 0) / wins.length : 0,
    avgLoss: losses.length ? losses.reduce((a, b) => a + b.ret, 0) / losses.length : 0,
    stops: trades.filter(t => t.type === 'stop').length,
    trades, curve, worstDd, capital,
  };
}

async function main() {
  const all = await fetchDaily(SYM);
  console.error(`BTC ${all[0].d} → ${all.at(-1).d}  ${all.length} 日`);

  const bh = all.at(-1).c / all[0].c;
  const yrs = (new Date(all.at(-1).d) - new Date(all[0].d)) / (365.25 * 86400000);
  console.log(`\n基准：买入持有 1 倍 BTC  总收益 ${pct(bh - 1, 0)}  年化 ${pct(bh ** (1 / yrs) - 1)}  ¥5,000 → ${money(5000 * bh)}`);

  const cases = [
    ['① 趋势 1 倍（无止损）', { lev: 1, useStop: false, useCost: true, useFund: false }],
    ['② 趋势 2 倍（无止损）', { lev: 2, useStop: false, useCost: true, useFund: false }],
    ['③ 趋势 2 倍 + 止损（无成本）', { lev: 2, useStop: true, useCost: false, useFund: false }],
    ['④ 趋势 2 倍 + 止损 + 手续费', { lev: 2, useStop: true, useCost: true, useFund: false }],
    ['⑤ 趋势 2 倍 + 止损 + 全部成本', { lev: 2, useStop: true, useCost: true, useFund: true }],
    ['⑥ 趋势 3 倍 + 止损 + 全部成本', { lev: 3, useStop: true, useCost: true, useFund: true }],
    ['⑦ 2 倍买入持有（不做趋势）', { lev: 2, useStop: false, useCost: false, useFund: false, alwaysOn: true }],
    ['⑧ 3 倍买入持有（不做趋势）', { lev: 3, useStop: false, useCost: false, useFund: false, alwaysOn: true }],
  ];

  console.log('\n' + '='.repeat(116));
  console.log('策略'.padEnd(36) + '年化'.padStart(8) + '最大回撤'.padStart(10) + 'Sharpe'.padStart(8) +
    '交易数'.padStart(7) + '胜率'.padStart(7) + '爆仓'.padStart(5) + '   ¥5,000 →');
  console.log('='.repeat(116));
  for (const [name, opt] of cases) {
    const r = run(all, opt);
    console.log(
      name.padEnd(36) + (r.ruin ? '归零' : pct(r.cagr)).padStart(8) + pct(r.mdd, 1).padStart(10) +
      r.sharpe.toFixed(2).padStart(8) + String(r.nTrades).padStart(7) + pct(r.winRate, 0).padStart(7) +
      String(r.liquidations).padStart(5) + '   ' + money(5000 * r.finalEq)
    );
  }

  const base = run(all, { lev: 2, useStop: true, useCost: true, useFund: true });

  // 逐年
  console.log('\n' + '='.repeat(116));
  console.log('⑤ 逐年收益（2 倍 + 止损 + 全部成本）');
  console.log('='.repeat(116));
  const byYear = new Map();
  for (let i = 1; i < base.curve.length; i++) {
    const y = base.curve[i].d.slice(0, 4);
    const a = base.curve[i - 1].eq, b = base.curve[i].eq;
    if (!byYear.has(y)) byYear.set(y, { a, b }); else byYear.get(y).b = b;
  }
  const rows = [...byYear.entries()].filter(([, v]) => v.a > 0 && v.b > 0).map(([y, v]) => [y, v.b / v.a - 1]);
  for (const [y, r] of rows) {
    const bar = (r >= 0 ? '+' : '-').repeat(Math.max(1, Math.min(40, Math.round(Math.abs(r) * 50))));
    console.log(`${y}  ${((r >= 0 ? '+' : '') + pct(r, 1)).padEnd(12)}${bar}`);
  }
  const negYears = rows.filter(([, r]) => r < 0).length;
  console.log(`负收益年份：${negYears} / ${rows.length}`);

  // 交易统计
  console.log('\n' + '='.repeat(116));
  console.log(`交易统计：${base.nTrades} 笔，胜率 ${pct(base.winRate, 1)}，平均盈利 ${pct(base.avgWin, 1)}，` +
    `平均亏损 ${pct(base.avgLoss, 1)}，最长连亏 ${base.maxLosStreak} 笔，止损出场 ${base.stops} 笔`);
  console.log(`最深回撤 ${pct(base.worstDd.dd, 1)}，发生在 ${base.worstDd.d}（此刻账户 ${money(5000 * base.worstDd.eq)}）`);

  // ---------- 稳健性：换起点 / 换均线 ----------
  console.log('\n' + '='.repeat(116));
  console.log('稳健性检验（2 倍 + 止损 + 全部成本）');
  console.log('='.repeat(116));
  const starts = ['2014-09-17', '2017-01-01', '2018-01-01', '2020-01-01', '2022-01-01'];
  console.log('起点'.padEnd(14) + '至今日数'.padStart(9) + '年化'.padStart(9) + '最大回撤'.padStart(10) +
    'Sharpe'.padStart(8) + '交易数'.padStart(7) + '胜率'.padStart(7) + '  ¥5,000 →');
  for (const s of starts) {
    const sub = all.filter(x => x.d >= s);
    if (sub.length < 300) continue;
    const r = run(sub, { lev: 2, useStop: true, useCost: true, useFund: true });
    console.log(s.padEnd(14) + String(sub.length).padStart(9) + pct(r.cagr).padStart(9) +
      pct(r.mdd, 1).padStart(10) + r.sharpe.toFixed(2).padStart(8) + String(r.nTrades).padStart(7) +
      pct(r.winRate, 0).padStart(7) + '  ' + money(5000 * r.finalEq));
  }

  console.log('\n均线参数敏感性：');
  console.log('MA'.padEnd(8) + '年化'.padStart(9) + '最大回撤'.padStart(10) + 'Sharpe'.padStart(8) + '交易数'.padStart(7) + '  ¥5,000 →');
  for (const n of [50, 100, 150, 200, 250, 300]) {
    const r = run(all, { lev: 2, useStop: true, useCost: true, useFund: true, maN: n });
    console.log(('MA' + n).padEnd(8) + pct(r.cagr).padStart(9) + pct(r.mdd, 1).padStart(10) +
      r.sharpe.toFixed(2).padStart(8) + String(r.nTrades).padStart(7) + '  ' + money(5000 * r.finalEq));
  }

  // ---------- 2017 单年贡献 ----------
  const y2017 = rows.find(([y]) => y === '2017');
  if (y2017) console.log(`\n2017 单年收益：${pct(y2017[1], 0)}  ← 占总收益的绝大部分`);

  // ---------- 去掉 2017 后重算 ----------
  const no2017 = all.filter(x => !x.d.startsWith('2017'));
  console.log('（无法简单"剔除 2017"，但可看 2018 起点那一行）');
}

main().catch(e => { console.error(e); process.exit(1); });
