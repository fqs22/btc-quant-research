// 再平衡规则对比：什么时候调整，到底值多少钱
// 数据源：Yahoo Finance chart API（复权收盘价）
// 用法：node rebalance_rules.mjs

const COST = 0.001; // 单边交易成本 0.1%

const ASSETS = {
  SP: '^SP500TR',   // 美国大盘（含分红）
  TLT: 'TLT',       // 20年+美债
  IEF: 'IEF',       // 7-10年美债
  GLD: 'GC=F',      // 黄金
  SHY: 'SHY',       // 1-3年美债
  DBC: 'DBC',       // 商品
  VNQ: 'VNQ',       // REITs
};

async function fetchDaily(sym) {
  const p1 = Math.floor(Date.UTC(1999, 0, 1) / 1000);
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
  return [...m.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1);
};

/**
 * 通用再平衡模拟
 * rule: 'none' | 'annual' | 'semi' | 'quarter' | 'monthly' | {abs:0.05} | {rel:0.25}
 */
function sim(dates, px, w, rule, cost = COST) {
  const keys = Object.keys(w);
  let val = 1, shares = {}, lastRebal = -1, traded = 0, nRebal = 0;
  const eq = [];

  const applyRebal = (d) => {
    // 计算当前权重
    let v = 0;
    for (const k of keys) v += shares[k] * px[k].get(d);
    if (v <= 0) return 0;
    const wt = {};
    for (const k of keys) wt[k] = (shares[k] * px[k].get(d)) / v;
    let oneWay = 0;
    for (const k of keys) oneWay += Math.abs(w[k] - wt[k]);
    oneWay /= 2; // 单边换手比例
    if (oneWay < 1e-9) return 0;
    const afterCost = v * (1 - cost * oneWay * 2); // 买卖两边都算
    for (const k of keys) shares[k] = (afterCost * w[k]) / px[k].get(d);
    traded += oneWay * 2;
    nRebal++;
    return afterCost;
  };

  for (let i = 0; i < dates.length; i++) {
    const d = dates[i];
    if (i === 0) {
      shares = {};
      for (const k of keys) shares[k] = (val * w[k]) / px[k].get(d);
      lastRebal = 0; nRebal = 1;
      eq.push({ d, p: val });
      continue;
    }

    // 先按市价重估
    let v = 0;
    for (const k of keys) v += shares[k] * px[k].get(d);
    val = v;

    // 判断是否触发
    let trigger = false;
    if (rule === 'annual') trigger = d.slice(5, 7) === '01' && lastRebal !== i;
    else if (rule === 'semi') trigger = i - lastRebal >= 6;
    else if (rule === 'quarter') trigger = i - lastRebal >= 3;
    else if (rule === 'monthly') trigger = i - lastRebal >= 1;
    else if (rule && rule.abs != null) {
      const wt = {};
      for (const k of keys) wt[k] = (shares[k] * px[k].get(d)) / val;
      trigger = keys.some(k => Math.abs(wt[k] - w[k]) > rule.abs);
    } else if (rule && rule.rel != null) {
      const wt = {};
      for (const k of keys) wt[k] = (shares[k] * px[k].get(d)) / val;
      trigger = keys.some(k => Math.abs(wt[k] / w[k] - 1) > rule.rel);
    }

    if (trigger) {
      const nv = applyRebal(d);
      if (nv > 0) { val = nv; lastRebal = i; }
    }

    eq.push({ d, p: val });
  }

  const n = eq.length;
  const years = (new Date(eq[n - 1].d) - new Date(eq[0].d)) / (365.25 * 86400000);
  const cagr = (eq[n - 1].p / eq[0].p) ** (1 / years) - 1;

  let peak = eq[0].p, mdd = 0;
  for (const x of eq) { if (x.p > peak) peak = x.p; const dd = x.p / peak - 1; if (dd < mdd) mdd = dd; }

  const rets = [];
  for (let i = 1; i < n; i++) rets.push(eq[i].p / eq[i - 1].p - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1));

  return { cagr, mdd, sharpe: (mean / sd) * Math.sqrt(12), years, traded, nRebal, turnover: traded / years, eq };
}

const pct = x => (x * 100).toFixed(2) + '%';
const pad = (s, n) => String(s).padEnd(n);

async function main() {
  const raw = {};
  for (const [k, s] of Object.entries(ASSETS)) {
    const d = await fetchDaily(s);
    raw[k] = new Map(toMonthly(d));
    console.error(`ok ${k} ${d.length}`);
  }

  const portfolios = [
    ['永久组合 25/25/25/25', { SP: 0.25, TLT: 0.25, GLD: 0.25, SHY: 0.25 }],
    ['60/40 股债', { SP: 0.6, IEF: 0.4 }],
    ['全球多资产 30/30/20/10/10', { SP: 0.30, TLT: 0.30, GLD: 0.20, DBC: 0.10, VNQ: 0.10 }],
  ];

  const rules = [
    ['不再平衡（买入持有）', 'none'],
    ['年度（1月）', 'annual'],
    ['半年度', 'semi'],
    ['季度', 'quarter'],
    ['月度', 'monthly'],
    ['阈值 绝对 ±5%', { abs: 0.05 }],
    ['阈值 绝对 ±10%', { abs: 0.10 }],
    ['阈值 相对 ±25%', { rel: 0.25 }],
    ['阈值 相对 ±50%', { rel: 0.50 }],
  ];

  for (const [pname, w] of portfolios) {
    const keys = Object.keys(w);
    const sets = keys.map(k => new Set(raw[k].keys()));
    const dates = [...sets[0]].filter(d => sets.every(s => s.has(d))).sort();
    const px = {}; for (const k of keys) px[k] = raw[k];

    console.log('\n' + '='.repeat(96));
    console.log(`${pname}   ${dates[0]} → ${dates[dates.length - 1]}   (${(dates.length / 12).toFixed(1)} 年)`);
    console.log('='.repeat(96));
    console.log(pad('再平衡规则', 24) + pad('年化', 10) + pad('最大回撤', 11) + pad('Sharpe', 9) + pad('调整次数', 10) + pad('年均换手', 10) + '年化差异');
    console.log('-'.repeat(96));

    const base = sim(dates, px, w, 'none');
    for (const [label, rule] of rules) {
      const r = sim(dates, px, w, rule);
      const diff = r.cagr - base.cagr;
      console.log(
        pad(label, 24) + pad(pct(r.cagr), 10) + pad(pct(r.mdd), 11) +
        pad(r.sharpe.toFixed(3), 9) + pad(r.nRebal, 10) +
        pad((r.turnover * 100).toFixed(1) + '%', 10) +
        (diff >= 0 ? '+' : '') + (diff * 100).toFixed(2) + 'pp'
      );
    }
  }

  // 关键：配置权重变化 vs 再平衡规则变化，谁更重要？
  console.log('\n' + '='.repeat(96));
  console.log('对照：改变「配置比例」的影响（永久组合附近，年度再平衡）');
  console.log('='.repeat(96));
  console.log(pad('权重 SP/TLT/GLD/SHY', 26) + pad('年化', 10) + pad('最大回撤', 11) + pad('Sharpe', 9));
  console.log('-'.repeat(96));
  const alts = [
    [0.25, 0.25, 0.25, 0.25], [0.40, 0.20, 0.20, 0.20], [0.55, 0.15, 0.15, 0.15],
    [0.10, 0.30, 0.30, 0.30], [0.70, 0.10, 0.10, 0.10], [0.25, 0.25, 0.40, 0.10],
  ];
  const keys = ['SP', 'TLT', 'GLD', 'SHY'];
  const sets = keys.map(k => new Set(raw[k].keys()));
  const dates = [...sets[0]].filter(d => sets.every(s => s.has(d))).sort();
  const px = {}; for (const k of keys) px[k] = raw[k];
  for (const a of alts) {
    const w = { SP: a[0], TLT: a[1], GLD: a[2], SHY: a[3] };
    const r = sim(dates, px, w, 'annual');
    console.log(pad(a.map(x => x.toFixed(2)).join(' / '), 26) + pad(pct(r.cagr), 10) + pad(pct(r.mdd), 11) + pad(r.sharpe.toFixed(3), 9));
  }
}

main().catch(e => { console.error('ERR', e.stack); process.exit(1); });
