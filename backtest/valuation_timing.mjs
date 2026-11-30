// 估值择时到底能不能躲过大回撤？—— 用美股 1985-2026 实测
// 估值代理：价格 / 120 个月(10年)均线 - 1（时序价值思路）
// 关键：信号一律滞后一个月使用，无前视
// 用法：node valuation_timing.mjs

const COST = 0.001;
const SYM = '^SP500TR';
const RATE = '^IRX';

async function fetchDaily(sym, fromYear = 1985) {
  const p1 = Math.floor(Date.UTC(fromYear, 0, 1) / 1000);
  const p2 = Math.floor(Date.now() / 1000);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?period1=${p1}&period2=${p2}&interval=1d`;
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error(`${sym} HTTP ${r.status}`);
  const res = (await r.json()).chart.result[0];
  const ts = res.timestamp;
  const adj = res.indicators.adjclose ? res.indicators.adjclose[0].adjclose : res.indicators.quote[0].close;
  const out = [];
  for (let i = 0; i < ts.length; i++) {
    if (adj[i] == null) continue;
    out.push({ d: new Date(ts[i] * 1000).toISOString().slice(0, 10), p: adj[i] });
  }
  return out;
}

const toMonthly = daily => {
  const m = new Map();
  for (const x of daily) m.set(x.d.slice(0, 7), x.p);
  return [...m.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([m, p]) => ({ m, p }));
};

const pct = x => (x * 100).toFixed(2) + '%';
const pad = (s, n) => String(s).padEnd(n);

function stats(eq, dates) {
  const n = eq.length;
  const years = (new Date(dates[n - 1] + '-01') - new Date(dates[0] + '-01')) / (365.25 * 86400000);
  const cagr = (eq[n - 1] / eq[0]) ** (1 / years) - 1;
  let peak = eq[0], mdd = 0;
  for (let i = 1; i < n; i++) {
    if (eq[i] > peak) peak = eq[i];
    const dd = eq[i] / peak - 1;
    if (dd < mdd) mdd = dd;
  }
  const rets = [];
  for (let i = 1; i < n; i++) rets.push(eq[i] / eq[i - 1] - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1));
  const vol = sd * Math.sqrt(12);
  return { cagr, mdd, sharpe: (mean / sd) * Math.sqrt(12), years, vol };
}

async function main() {
  const eqM = toMonthly(await fetchDaily(SYM, 1985));
  const rateM = new Map(toMonthly(await fetchDaily(RATE, 1985)).map(x => [x.m, x.p]));
  console.error(`equity ${eqM[0].m} → ${eqM[eqM.length - 1].m}  ${eqM.length} months`);

  const cashRet = m => (rateM.get(m) ?? 2.0) / 1200;
  const n = eqM.length;
  const ma120 = new Array(n).fill(null);
  const ma10 = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    if (i >= 119) { let s = 0; for (let j = i - 119; j <= i; j++) s += eqM[j].p; ma120[i] = s / 120; }
    if (i >= 9) { let s = 0; for (let j = i - 9; j <= i; j++) s += eqM[j].p; ma10[i] = s / 10; }
  }
  const valSignal = i => (i >= 0 && ma120[i]) ? eqM[i].p / ma120[i] - 1 : null;

  // ---------- Part 1: 信号的分布与预测力 ----------
  const startI = eqM.findIndex(x => x.m >= '2000-01');
  const sampIdx = [];
  for (let i = startI; i < n; i++) if (valSignal(i) != null) sampIdx.push(i);

  const sigs = sampIdx.map(i => valSignal(i)).sort((a, b) => a - b);
  const q = p => sigs[Math.floor(p * (sigs.length - 1))];
  const cuts = [q(0), q(0.2), q(0.4), q(0.6), q(0.8), q(1) + 1e-9];

  console.log('\n' + '='.repeat(108));
  console.log('Part 1  估值信号分五档 → 未来收益（2000-01 至今，信号滞后使用）');
  console.log('='.repeat(108));
  const bucket = cuts.slice(0, 5).map(() => ({ f12: [], f60: [], n: 0 }));
  for (const i of sampIdx) {
    const s = valSignal(i);
    let b = 0;
    for (let k = 0; k < 5; k++) if (s >= cuts[k] && s < cuts[k + 1]) { b = k; break; }
    bucket[b].n++;
    if (i + 12 < n) bucket[b].f12.push(eqM[i + 12].p / eqM[i].p - 1);
    if (i + 60 < n) bucket[b].f60.push(eqM[i + 60].p / eqM[i].p - 1);
  }
  console.log(pad('档位（从便宜到贵）', 26) + pad('信号区间', 20) + pad('月数', 8) + pad('未来1年平均', 14) + pad('1年亏损概率', 14) + pad('未来5年平均', 14) + pad('5年亏损概率', 12));
  console.log('-'.repeat(108));
  const lbl = ['1 最便宜', '2', '3', '4', '5 最贵'];
  for (let k = 0; k < 5; k++) {
    const b = bucket[k];
    if (!b.n) continue;
    const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;
    const neg = a => a.length ? a.filter(x => x < 0).length / a.length : NaN;
    console.log(pad(lbl[k], 26) + pad(`${pct(cuts[k])} ~ ${pct(cuts[k + 1])}`, 20) + pad(b.n, 8) + pad(pct(avg(b.f12)), 14) + pad(pct(neg(b.f12)), 14) + pad(pct(avg(b.f60)), 14) + pad(pct(neg(b.f60)), 12));
  }

  const shareHigh = sampIdx.filter(i => valSignal(i) > 0.25).length / sampIdx.length;
  console.log(`\n注意：2000 年至今，有 ${(shareHigh * 100).toFixed(0)}% 的月份信号 > +25%（按这个尺子，美股"长期偏贵"是常态，不是例外）。`);

  // ---------- Part 2: 择时策略（信号滞后 1 个月） ----------
  console.log('\n' + '='.repeat(108));
  console.log('Part 2  按估值择时：贵了就撤到短债。2000-01 → 现在（信号滞后1个月，成本0.1%/次）');
  console.log('='.repeat(108));

  const runStrategy = (signalFn, label) => {
    let v = 1, inMkt = signalFn(startI - 1), trades = 0, monthsIn = 0, months = 0;
    const eq = [1], dates = [eqM[startI].m];
    if (inMkt === null) inMkt = true;
    for (let i = startI + 1; i < n; i++) {
      const want = signalFn(i - 1);          // 关键：用上月末的信号
      if (want !== inMkt) { v *= (1 - COST); trades++; inMkt = want; }
      if (inMkt) v *= eqM[i].p / eqM[i - 1].p;
      else v *= 1 + cashRet(eqM[i].m);
      eq.push(v); dates.push(eqM[i].m);
      months++; if (inMkt) monthsIn++;
    }
    return { ...stats(eq, dates), trades, exposure: monthsIn / months, eq, dates };
  };

  const rows = [];
  rows.push(['一直持有股票', runStrategy(() => true)]);
  for (const th of [0.15, 0.25, 0.35, 0.60]) {
    rows.push([`估值 > +${(th * 100).toFixed(0)}% 就撤`, runStrategy(i => (valSignal(i) ?? 0) <= th)]);
  }
  rows.push(['趋势：跌破10月均线撤', runStrategy(i => ma10[i] ? eqM[i].p >= ma10[i] : true)]);
  rows.push(['估值 > +25% 且 破均线', runStrategy(i => ((valSignal(i) ?? 0) <= 0.25) && (ma10[i] ? eqM[i].p >= ma10[i] : true))]);

  console.log(pad('策略', 26) + pad('年化', 9) + pad('最大回撤', 11) + pad('波动', 9) + pad('Sharpe', 8) + pad('在场时间', 10) + pad('调仓次数', 9));
  console.log('-'.repeat(108));
  for (const [label, r] of rows) {
    console.log(pad(label, 26) + pad(pct(r.cagr), 9) + pad(pct(r.mdd), 11) + pad(pct(r.vol), 9) + pad(r.sharpe.toFixed(3), 8) + pad((r.exposure * 100).toFixed(0) + '%', 10) + pad(r.trades, 9));
  }

  // ---------- Part 3: 危机年份 ----------
  console.log('\n' + '='.repeat(108));
  console.log('Part 3  关键年份表现');
  console.log('='.repeat(108));
  const crisis = ['2000', '2001', '2002', '2008', '2009', '2018', '2022'];
  const named = [['一直持有', rows[0][1]], ['估值+25%撤', rows[2][1]], ['趋势择时', rows[5][1]], ['估值+趋势', rows[6][1]]];
  console.log(pad('策略', 14) + crisis.map(y => pad(y, 10)).join(''));
  console.log('-'.repeat(108));
  for (const [label, r] of named) {
    const cells = crisis.map(y => {
      let first = -1, last = -1;
      for (let k = 0; k < r.dates.length; k++) { if (r.dates[k].startsWith(y)) { if (first < 0) first = k; last = k; } }
      if (first < 0) return pad('—', 10);
      const base = first > 0 ? r.eq[first - 1] : 1;
      return pad(pct(r.eq[last] / base - 1), 10);
    });
    console.log(pad(label, 14) + cells.join(''));
  }

  // ---------- Part 4: 变贵之后还能涨多久 ----------
  console.log('\n' + '='.repeat(108));
  console.log('Part 4  "感觉高估了"之后发生了什么：信号首次突破 +25% 的时点');
  console.log('='.repeat(108));
  let prevHigh = false;
  const episodes = [];
  for (let i = Math.max(119, startI); i < n - 1; i++) {
    const s = valSignal(i);
    const isHigh = s != null && s > 0.25;
    if (isHigh && !prevHigh) episodes.push(i);
    prevHigh = isHigh;
  }
  console.log(pad('首次变贵', 12) + pad('信号值', 10) + pad('后1年', 10) + pad('后3年', 10) + pad('后5年', 10) + pad('保持"贵"的月数', 16));
  console.log('-'.repeat(108));
  for (const i of episodes) {
    let k = i, dur = 0;
    while (k < n && (valSignal(k) ?? 0) > 0.25) { k++; dur++; }
    const r1 = i + 12 < n ? eqM[i + 12].p / eqM[i].p - 1 : NaN;
    const r3 = i + 36 < n ? eqM[i + 36].p / eqM[i].p - 1 : NaN;
    const r5 = i + 60 < n ? eqM[i + 60].p / eqM[i].p - 1 : NaN;
    console.log(pad(eqM[i].m, 12) + pad(pct(valSignal(i)), 10) + pad(isNaN(r1) ? '—' : pct(r1), 10) + pad(isNaN(r3) ? '—' : pct(r3), 10) + pad(isNaN(r5) ? '—' : pct(r5), 10) + pad(dur, 16));
  }

  // ---------- Part 5: 1996-1999 反事实 ----------
  console.log('\n' + '='.repeat(108));
  console.log('Part 5  1996-1999：因为"太贵"而离场的代价');
  console.log('='.repeat(108));
  for (const y of ['1995', '1996', '1997', '1998', '1999']) {
    const a = eqM.find(x => x.m === `${y}-01`), b = eqM.find(x => x.m === `${y}-12`);
    if (a && b) console.log(pad(y, 8) + '全年 ' + pad(pct(b.p / a.p - 1), 10));
  }
  const a96 = eqM.find(x => x.m === '1995-12'), a00 = eqM.find(x => x.m === '1999-12');
  console.log('\n1996-01 到 1999-12 累计：' + pct(a00.p / a96.p - 1) + '（四年翻倍多）。期间任何一年"因为贵而离场"，都会错过这段。');
}

main().catch(e => { console.error('ERR', e.stack); process.exit(1); });
