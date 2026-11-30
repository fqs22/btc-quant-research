// ETF 轮动 vs 定投美股指数 —— 实盘数据对照
// 数据源：Yahoo Finance chart API（复权收盘价，含分红）
// 用法：node etf_rotation.mjs

const POOL = ['SPY', 'QQQ', 'IEF', 'GLD'];
const CONTRIB = 1000;        // 每月定投金额（美元）
const COST = 0.001;          // 单边换仓成本 0.1%
const LUMP = 10000;          // 一次性投入本金

async function fetchDaily(sym) {
  const p1 = Math.floor(Date.UTC(2002, 0, 1) / 1000);
  const p2 = Math.floor(Date.now() / 1000);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${sym}?period1=${p1}&period2=${p2}&interval=1d`;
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

const fmtPct = x => (x * 100).toFixed(2) + '%';
const fmtMoney = x => '$' + Math.round(x).toLocaleString('en-US');

function stats(daily) {
  const eq = daily.map(x => x.eq);
  let peak = eq[0], mdd = 0, peakDate = daily[0].d, a = daily[0].d, b = daily[0].d;
  for (let i = 1; i < eq.length; i++) {
    if (eq[i] > peak) { peak = eq[i]; peakDate = daily[i].d; }
    const dd = eq[i] / peak - 1;
    if (dd < mdd) { mdd = dd; a = peakDate; b = daily[i].d; }
  }
  const rets = [];
  for (let i = 1; i < eq.length; i++) rets.push(eq[i] / eq[i - 1] - 1);
  const mean = rets.reduce((x, y) => x + y, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((x, y) => x + (y - mean) ** 2, 0) / (rets.length - 1));
  const years = (new Date(daily[daily.length - 1].d) - new Date(daily[0].d)) / (365.25 * 86400000);
  return { cagr: (eq[eq.length - 1] / eq[0]) ** (1 / years) - 1, mdd, a, b, years, sharpe: (mean / sd) * Math.sqrt(252) };
}

function annual(cur) {
  const out = {}; let yr = null, start = null, last = null;
  for (const x of cur) {
    const y = x.d.slice(0, 4);
    if (yr === null) { yr = y; start = x.eq; }
    else if (y !== yr) { out[yr] = last / start - 1; yr = y; start = last; }
    last = x.eq;
  }
  if (yr) out[yr] = last / start - 1;
  return out;
}

function irr(flows) {
  const f = r => flows.reduce((s, x) => s + x.v / Math.pow(1 + r, x.t), 0);
  let lo = -0.99, hi = 3;
  for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; if (f(m) > 0) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

function run(DATA, startMonth) {
  const me = {}, di = {};
  for (const s of POOL) {
    const byM = new Map();
    for (const r of DATA[s]) {
      const m = r.d.slice(0, 7);
      const c = byM.get(m);
      if (!c || r.d > c.d) byM.set(m, r);
    }
    me[s] = [...byM.entries()].sort((x, y) => x[0] < y[0] ? -1 : 1).map(([m, r]) => ({ m, d: r.d, p: r.p }));
    di[s] = new Map(DATA[s].map(r => [r.d, r.p]));
  }

  const months = me.SPY.map(x => x.m).filter(m => m >= startMonth);
  const pos = Object.fromEntries(POOL.map(s => [s, new Map(me[s].map((x, i) => [x.m, i]))]));

  // 信号：12 个月动量，取最强 1 只；最强动量 <= 0 则持现金
  const decision = new Map();
  for (const m of months) {
    let best = null;
    for (const s of POOL) {
      const k = pos[s].get(m);
      if (k == null || k < 12) continue;
      const mom = me[s][k].p / me[s][k - 12].p - 1;
      if (!best || mom > best.mom) best = { sym: s, mom };
    }
    decision.set(m, best && best.mom > 0 ? best : { sym: 'CASH', mom: best ? best.mom : 0 });
  }

  const cal = DATA.SPY.filter(r => r.d > me.SPY[pos.SPY.get(startMonth)].d).map(r => r.d);
  const midx = new Map(months.map((m, i) => [m, i]));
  const symOf = d => {
    const k = midx.get(d.slice(0, 7));
    if (k == null || k === 0) return 'CASH';
    return decision.get(months[k - 1]).sym;
  };

  // A. 一次性投入
  const eS = [{ d: cal[0], eq: 1 }], eQ = [{ d: cal[0], eq: 1 }], eP = [{ d: cal[0], eq: 1 }];
  let eq = 1, prev = null, switches = 0;
  for (let i = 1; i < cal.length; i++) {
    const d = cal[i], sym = symOf(d);
    if (prev !== null && sym !== prev) { eq *= (1 - COST); switches++; }
    prev = sym;
    if (sym !== 'CASH') eq *= di[sym].get(d) / di[sym].get(cal[i - 1]);
    eS.push({ d, eq });
    eQ.push({ d, eq: eQ[i - 1].eq * di.QQQ.get(d) / di.QQQ.get(cal[i - 1]) });
    eP.push({ d, eq: eP[i - 1].eq * di.SPY.get(d) / di.SPY.get(cal[i - 1]) });
  }

  // B. 每月定投 1,000（同一现金流，三条路径）
  function dca(kind) {
    let value = 0, units = 0, sym = null, invested = 0;
    const flows = [], curve = [];
    const t0 = new Date(cal[0]);
    let contributions = 0;
    for (let i = 0; i < cal.length; i++) {
      const d = cal[i], m = d.slice(0, 7);
      if (kind === 'rot') {
        const s = symOf(d);
        if (sym !== null && s !== sym) value *= (1 - COST);
        sym = s;
        if (i > 0 && sym !== 'CASH') value *= di[sym].get(d) / di[sym].get(cal[i - 1]);
      }
      const isMonthEnd = i === cal.length - 1 || cal[i + 1].slice(0, 7) !== m;
      if (isMonthEnd) {
        invested += CONTRIB; contributions++;
        if (kind === 'qqq') units += CONTRIB / di.QQQ.get(d);
        else if (kind === 'spy') units += CONTRIB / di.SPY.get(d);
        else value += CONTRIB;
        flows.push({ t: (new Date(d) - t0) / (365.25 * 86400000), v: -CONTRIB });
      }
      const v = kind === 'rot' ? value : units * (kind === 'qqq' ? di.QQQ.get(d) : di.SPY.get(d));
      curve.push({ d, eq: v, invested });
    }
    const final = curve[curve.length - 1].eq;
    const st = stats(curve);
    return { curve, invested, final, contributions, irr: irr(flows.concat([{ t: st.years, v: final }])), mdd: st.mdd };
  }

  // C. 成本压力
  const costTest = [0, 0.001, 0.005, 0.01].map(c => {
    let v = 1, p = null;
    for (let i = 1; i < cal.length; i++) {
      const d = cal[i], s = symOf(d);
      if (p !== null && s !== p) v *= (1 - c);
      p = s;
      if (s !== 'CASH') v *= di[s].get(d) / di[s].get(cal[i - 1]);
    }
    const yrs = (new Date(cal[cal.length - 1]) - new Date(cal[0])) / (365.25 * 86400000);
    return { c, v, cagr: v ** (1 / yrs) - 1 };
  });

  const expo = {};
  for (const m of months) { const s = decision.get(m).sym; expo[s] = (expo[s] || 0) + 1; }

  return { cal, eS, eQ, eP, dca, switches, costTest, expo, months };
}

async function main() {
  const DATA = {};
  for (const s of POOL) DATA[s] = await fetchDaily(s);
  console.error(`loaded ${POOL.map(s => s + ':' + DATA[s].length).join(' ')}`);

  for (const [label, start] of [['近十年（2016-01 → 2026-11）', '2015-12'], ['二十年（2006-01 → 2026-11，含 2008）', '2005-12']]) {
    const R = run(DATA, start);
    const sS = stats(R.eS), sQ = stats(R.eQ), sP = stats(R.eP);
    const last = R.cal[R.cal.length - 1];

    console.log(`\n${'='.repeat(78)}\n${label}\n${'='.repeat(78)}`);
    console.log('\n[A] 一次性投入 ' + fmtMoney(LUMP) + '（含 0.1% 换仓成本）');
    console.log('策略'.padEnd(26) + '期末        年化      最大回撤     Sharpe');
    for (const [n, s, e] of [['ETF轮动 12月动量/持1只', sS, R.eS], ['QQQ 买入持有', sQ, R.eQ], ['SPY 买入持有', sP, R.eP]]) {
      console.log(`${n.padEnd(26)}${fmtMoney(LUMP * e[e.length - 1].eq).padEnd(11)}${fmtPct(s.cagr).padStart(8)}  ${fmtPct(s.mdd).padStart(8)}   ${s.sharpe.toFixed(2).padStart(5)}`);
    }
    console.log(`  轮动最大回撤区间 ${sS.a} → ${sS.b}；累计换仓 ${R.switches} 次`);

    console.log('\n[B] 每月定投 ' + fmtMoney(CONTRIB) + '（同一现金流）');
    console.log('路径'.padEnd(26) + '总投入      期末        倍数    年化IRR    最大回撤');
    for (const [n, k] of [['QQQ 定投', 'qqq'], ['SPY 定投', 'spy'], ['ETF轮动定投', 'rot']]) {
      const r = R.dca(k);
      console.log(`${n.padEnd(26)}${fmtMoney(r.invested).padEnd(11)}${fmtMoney(r.final).padEnd(11)}${(r.final / r.invested).toFixed(2).padStart(6)}x ${fmtPct(r.irr).padStart(9)}  ${fmtPct(r.mdd).padStart(8)}`);
    }

    console.log('\n[C] 逐年收益（一次性投入口径）');
    const aS = annual(R.eS), aQ = annual(R.eQ), aP = annual(R.eP);
    console.log('年份    轮动       QQQ        SPY      轮动-QQQ');
    for (const y of Object.keys(aS)) {
      if (!aQ[y]) continue;
      const d = aS[y] - aQ[y];
      console.log(`${y}  ${fmtPct(aS[y]).padStart(8)}  ${fmtPct(aQ[y]).padStart(8)}  ${fmtPct(aP[y] || 0).padStart(8)}  ${(d * 100).toFixed(1).padStart(8)}%`);
    }

    console.log('\n[D] 成本压力测试');
    for (const t of R.costTest) console.log(`  单边 ${(t.c * 100).toFixed(1)}%  期末倍数 ${t.v.toFixed(2)}x  年化 ${fmtPct(t.cagr)}`);

    console.log('\n[E] 持仓分布（按月计）');
    console.log('  ' + Object.entries(R.expo).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}个月(${(v / R.months.length * 100).toFixed(0)}%)`).join('  '));
    console.log(`\n数据区间 ${R.cal[0]} → ${last}`);
  }
}

main().catch(e => { console.error(e.stack); process.exit(1); });
