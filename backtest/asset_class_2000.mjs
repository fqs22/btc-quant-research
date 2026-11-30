// 从 2000 年起的各资产类别长期表现 —— 实盘数据
// 数据源：Yahoo Finance chart API（复权收盘价，含分红）
// 用法：node asset_class_2000.mjs

const START = '2000-01-01';

const SYMS = [
  ['美国大盘 (S&P500 TR)', '^SP500TR'],
  ['纳指100 (QQQ)', 'QQQ'],
  ['黄金 (GC=F)', 'GC=F'],
  ['非美发达 (EFA)', 'EFA'],
  ['新兴市场 (EEM)', 'EEM'],
  ['20年+美债 (TLT)', 'TLT'],
  ['7-10年美债 (IEF)', 'IEF'],
  ['1-3年美债 (SHY)', 'SHY'],
  ['美国REITs (VNQ)', 'VNQ'],
  ['商品 (DBC)', 'DBC'],
  ['高收益债 (HYG)', 'HYG'],
  ['短债/现金 (BIL)', 'BIL'],
];

async function fetchDaily(sym) {
  const p1 = Math.floor(Date.UTC(1999, 0, 1) / 1000);
  const p2 = Math.floor(Date.now() / 1000);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?period1=${p1}&period2=${p2}&interval=1d`;
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error(`${sym} HTTP ${r.status}`);
  const res = (await r.json()).chart.result[0];
  if (!res || !res.timestamp) throw new Error(`${sym} no data`);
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
  for (const x of daily) m.set(x.d.slice(0, 7), x);   // 每月最后一个交易日覆盖写入
  return [...m.entries()].map(([k, v]) => ({ m: k, p: v.p, d: v.d })).sort((a, b) => a.m < b.m ? -1 : 1);
};

const pct = x => (x * 100).toFixed(2) + '%';
const pad = (s, n) => String(s).padEnd(n);

function fullStats(mo) {
  const p = mo.map(x => x.p);
  const n = p.length;
  const years = (new Date(mo[n - 1].d) - new Date(mo[0].d)) / (365.25 * 86400000);
  const cagr = (p[n - 1] / p[0]) ** (1 / years) - 1;

  let peak = p[0], peakI = 0, mdd = 0, mddA = mo[0].m, mddB = mo[0].m;
  for (let i = 1; i < n; i++) {
    if (p[i] > peak) { peak = p[i]; peakI = i; }
    const dd = p[i] / peak - 1;
    if (dd < mdd) { mdd = dd; mddA = mo[peakI].m; mddB = mo[i].m; }
  }

  const rets = [];
  for (let i = 1; i < n; i++) rets.push(p[i] / p[i - 1] - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1));
  const sharpe = (mean / sd) * Math.sqrt(12);

  // 逐年
  const ann = {};
  for (let i = 0; i < n; i++) {
    const y = mo[i].m.slice(0, 4);
    if (!(y in ann)) ann[y] = { first: p[i], last: p[i] };
    ann[y].last = p[i];
  }
  const yrs = Object.keys(ann).sort();
  const yearRets = yrs.map(y => ann[y].last / ann[y].first - 1);
  // 首年是残年，单独标记
  const full = yearRets.slice(1);
  const posRate = full.filter(x => x > 0).length / full.length;
  const worst = Math.min(...full);
  const worstY = yrs[1 + full.indexOf(worst)];
  const best = Math.max(...full);

  // 滚动窗口正收益率
  const roll = (win) => {
    if (n <= win) return null;
    const rs = [];
    for (let i = 0; i + win < n; i++) rs.push(p[i + win] / p[i] - 1);
    return {
      pos: rs.filter(x => x > 0).length / rs.length,
      min: Math.min(...rs),
      cnt: rs.length,
    };
  };

  // 最长水下期（月）
  let longest = 0, longestAt = '', curStart = null;
  peak = p[0];
  for (let i = 1; i < n; i++) {
    if (p[i] >= peak) {
      if (curStart !== null) {
        const len = i - curStart;
        if (len > longest) { longest = len; longestAt = `${mo[curStart].m} → ${mo[i].m}`; }
        curStart = null;
      }
      peak = p[i];
    } else if (curStart === null) curStart = i;
  }
  if (curStart !== null) {
    const len = n - 1 - curStart;
    if (len > longest) { longest = len; longestAt = `${mo[curStart].m} → 未收复`; }
  }

  return { start: mo[0].m, end: mo[n - 1].m, years, cagr, mdd, mddA, mddB, sharpe, sd: sd * Math.sqrt(12), posRate, worst, worstY, best, roll5: roll(60), roll10: roll(120), longest, longestAt };
}

// 年度再平衡的组合（用月度数据，每年首个交易日重置权重）
function blend(seriesMap, weights, dates) {
  const keys = Object.keys(weights);
  let val = 1;
  const eq = [];
  let curYear = null, shares = null;
  for (const d of dates) {
    const y = d.slice(0, 4);
    if (y !== curYear) {
      curYear = y;
      const px = {};
      for (const k of keys) px[k] = seriesMap[k].get(d);
      if (keys.every(k => px[k] != null)) {
        shares = {};
        for (const k of keys) shares[k] = (val * weights[k]) / px[k];
      }
    }
    if (!shares) continue;
    let v = 0, ok = true;
    for (const k of keys) {
      const p = seriesMap[k].get(d);
      if (p == null) { ok = false; break; }
      v += shares[k] * p;
    }
    if (!ok) continue;
    val = v;
    eq.push({ m: d, p: val, d: d + '-01' });
  }
  return eq;
}

const fmt = (label, s) => {
  const r5 = s.roll5 ? `${(s.roll5.pos * 100).toFixed(0)}%` : ' n/a ';
  const r5min = s.roll5 ? pct(s.roll5.min) : 'n/a';
  const r10 = s.roll10 ? `${(s.roll10.pos * 100).toFixed(0)}%` : ' n/a ';
  return [
    pad(label, 26),
    pad(s.start, 9),
    pad(pct(s.cagr), 9),
    pad(pct(s.mdd), 9),
    pad(s.sharpe.toFixed(2), 7),
    pad(pct(s.sd), 7),
    pad((s.posRate * 100).toFixed(0) + '%', 8),
    pad(pct(s.worst), 9),
    pad(r5, 8),
    pad(r5min, 9),
    pad(r10, 8),
    pad((s.longest / 12).toFixed(1) + 'y', 7),
    s.longestAt,
  ].join('');
};

const HEADER = [
  pad('资产', 26), pad('起点', 9), pad('年化', 9), pad('最大回撤', 9),
  pad('Sharpe', 7), pad('波动', 7), pad('正收益年', 8), pad('最差年', 9),
  pad('5年正率', 8), pad('5年最差', 9), pad('10年正率', 8), pad('最长水下', 7), '区间',
].join('');

async function main() {
  const raw = {};
  for (const [label, sym] of SYMS) {
    try {
      const d = await fetchDaily(sym);
      if (!d.length) throw new Error('empty');
      raw[label] = d;
      console.error(`ok ${label} ${d.length} ${d[0].d}`);
    } catch (e) {
      console.error(`skip ${label}: ${e.message}`);
    }
  }

  const monthly = {};
  for (const k of Object.keys(raw)) {
    monthly[k] = toMonthly(raw[k].filter(x => x.d >= START));
  }

  console.log('\n' + '='.repeat(150));
  console.log('从 2000 年起：各资产类别的长期表现（复权价，含分红；各自从可用起点计算）');
  console.log('='.repeat(150));
  console.log('\n' + HEADER);
  console.log('-'.repeat(150));
  const rows = [];
  for (const k of Object.keys(monthly)) {
    const s = fullStats(monthly[k]);
    rows.push({ k, s });
    console.log(fmt(k, s));
  }

  // 组合
  const seriesMap = {};
  for (const k of Object.keys(monthly)) {
    const m = new Map();
    for (const x of monthly[k]) m.set(x.m, x.p);
    seriesMap[k] = m;
  }

  const pick = (names) => {
    const sets = names.map(n => new Set(monthly[n].map(x => x.m)));
    let common = [...sets[0]].filter(d => sets.every(s => s.has(d)));
    common.sort();
    return common;
  };

  const portfolios = [
    ['60/40 (股+7-10年债)', { '美国大盘 (S&P500 TR)': 0.6, '7-10年美债 (IEF)': 0.4 }],
    ['永久组合 25/25/25/25', { '美国大盘 (S&P500 TR)': 0.25, '20年+美债 (TLT)': 0.25, '黄金 (GC=F)': 0.25, '1-3年美债 (SHY)': 0.25 }],
    ['全球多资产 30/30/20/10/10', { '美国大盘 (S&P500 TR)': 0.30, '20年+美债 (TLT)': 0.30, '黄金 (GC=F)': 0.20, '商品 (DBC)': 0.10, '美国REITs (VNQ)': 0.10 }],
    ['纯黄金', { '黄金 (GC=F)': 1.0 }],
    ['纯纳指', { '纳指100 (QQQ)': 1.0 }],
    ['纯标普', { '美国大盘 (S&P500 TR)': 1.0 }],
  ];

  console.log('\n' + '='.repeat(150));
  console.log('组合（年度再平衡，起点取各成分共同可用区间）');
  console.log('='.repeat(150));
  console.log('\n' + HEADER);
  console.log('-'.repeat(150));
  for (const [name, w] of portfolios) {
    const names = Object.keys(w);
    const dates = pick(names);
    if (!dates.length) { console.log(pad(name, 26) + ' 数据不足'); continue; }
    const eq = blend(seriesMap, w, dates);
    const s = fullStats(eq);
    console.log(fmt(name, s));
  }

  // 2000-2026 真正共同可比的三个
  console.log('\n' + '='.repeat(150));
  console.log('严格同区间：2000-01 → 2026-11（仅这三类有完整数据）');
  console.log('='.repeat(150));
  console.log('\n' + HEADER);
  console.log('-'.repeat(150));
  for (const k of ['美国大盘 (S&P500 TR)', '纳指100 (QQQ)', '黄金 (GC=F)']) {
    const mo = monthly[k].filter(x => x.m >= '2000-01');
    console.log(fmt(k, fullStats(mo)));
  }

  // 逐年对照
  console.log('\n' + '='.repeat(150));
  console.log('逐年收益');
  console.log('='.repeat(150));
  const showKeys = ['美国大盘 (S&P500 TR)', '纳指100 (QQQ)', '黄金 (GC=F)', '20年+美债 (TLT)', '美国REITs (VNQ)', '商品 (DBC)'];
  const years = new Set();
  for (const k of showKeys) for (const x of monthly[k]) years.add(x.m.slice(0, 4));
  const yl = [...years].sort();
  console.log('\n' + pad('年份', 8) + showKeys.map(k => pad(k.replace(/\s*\(.*\)/, ''), 12)).join(''));
  for (const y of yl) {
    const cells = showKeys.map(k => {
      const arr = monthly[k].filter(x => x.m.startsWith(y));
      if (arr.length < 2) return pad('—', 12);
      return pad(pct(arr[arr.length - 1].p / arr[0].p - 1), 12);
    });
    console.log(pad(y, 8) + cells.join(''));
  }
}

main().catch(e => { console.error('ERR', e.stack); process.exit(1); });
