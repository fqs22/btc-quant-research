// "200日均线策略能让小资金做大吗" —— 用 block bootstrap 跑出未来 10 年的分布
// 用法：node btc_smallcap_growth.mjs

const SYM = 'BTC-USD';
const CAP = 5000;
const MA_N = 200;
const BLOCK = 100;      // 块长（保序重采样，保留趋势持续性）
const HORIZON = 3650;   // 10 年
const WARMUP = 250;
const PATHS = 600;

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
    out.push({ d: new Date(res.timestamp[i] * 1000).toISOString().slice(0, 10), c: q.close[i] });
  }
  return out;
}

const money = x => (x >= 1e8 ? '¥' + (x / 1e4).toFixed(0) + '万' : '¥' + Math.round(x).toLocaleString('en-US'));
const pct = (x, d = 1) => (x >= 0 ? '+' : '') + (x * 100).toFixed(d) + '%';

// 简单移动平均（滚动窗口，O(n)）
function buildMA(px, n) {
  const out = new Float64Array(px.length).fill(NaN);
  let s = 0;
  for (let i = 0; i < px.length; i++) {
    s += px[i];
    if (i >= n) s -= px[i - n];
    if (i >= n - 1) out[i] = s / n;
  }
  return out;
}

// 在一条价格路径上跑策略
function runPath(px, { lev = 2, fee = 0.0005, funding = 0.0002, useFund = true }) {
  const ma = buildMA(px, MA_N);
  let eq = 1, pos = 0, ruin = false;
  for (let i = 1; i < px.length; i++) {
    const on = ma[i - 1] === ma[i - 1] && px[i - 1] > ma[i - 1];
    const ret = px[i] / px[i - 1] - 1;
    if (pos !== 0) {
      eq *= 1 + ret * lev;
      if (useFund) eq -= lev * funding;
      if (eq <= 0.001) { eq = 0; ruin = true; break; }
    }
    if (on && pos === 0) { pos = lev; eq -= lev * fee; }
    else if (!on && pos !== 0) { pos = 0; eq -= lev * fee; }
  }
  return { eq, ruin };
}

function percentile(arr, p) {
  const s = [...arr].sort((a, b) => a - b);
  const i = (s.length - 1) * p;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
}

async function main() {
  const all = await fetchDaily(SYM);
  const px = all.map(b => b.c);
  const rets = [];
  for (let i = 1; i < px.length; i++) rets.push(px[i] / px[i - 1] - 1);
  const N = rets.length;
  const nBlocks = Math.ceil((HORIZON + WARMUP) / BLOCK);

  console.log(`历史数据 ${all[0].d} → ${all.at(-1).d}   ${px.length} 天`);
  console.log(`方法：块长 ${BLOCK} 天的保序重采样，${PATHS} 条路径 × ${HORIZON} 天（10 年）`);
  console.log('='.repeat(78));

  // 情景定义
  const scenarios = [
    { name: '1 倍趋势（无杠杆）', lev: 1, funding: 0.0002 },
    { name: '2 倍趋势 + 资金费 0.02%/日', lev: 2, funding: 0.0002 },
    { name: '2 倍趋势 + 资金费 0.04%/日', lev: 2, funding: 0.0004 },
    { name: '3 倍趋势 + 资金费 0.02%/日', lev: 3, funding: 0.0002 },
    { name: '买入不动（1 倍 BTC）', lev: 0, funding: 0 },
  ];

  const results = {};
  for (const sc of scenarios) {
    const finals = [];
    let ruins = 0;
    for (let p = 0; p < PATHS; p++) {
      // 采样块，拼接价格
      const path = [];
      let v = px[0];
      for (let b = 0; b < nBlocks; b++) {
        const st = Math.floor(Math.random() * (N - BLOCK));
        for (let k = 0; k < BLOCK; k++) {
          v *= 1 + rets[st + k];
          path.push(v);
        }
      }
      let r;
      if (sc.lev === 0) {
        r = { eq: path[HORIZON + WARMUP - 1] / path[0], ruin: false };
      } else {
        r = runPath(path, { lev: sc.lev, funding: sc.funding });
      }
      finals.push(r.eq);
      if (r.ruin) ruins++;
    }
    results[sc.name] = { finals, ruins };
  }

  for (const sc of scenarios) {
    const { finals, ruins } = results[sc.name];
    const med = percentile(finals, 0.5);
    const p10 = percentile(finals, 0.1);
    const p25 = percentile(finals, 0.25);
    const p75 = percentile(finals, 0.75);
    const p90 = percentile(finals, 0.9);
    const win = finals.filter(x => x > 1).length / PATHS;
    const x10 = finals.filter(x => x >= 10).length / PATHS;
    const x50 = finals.filter(x => x >= 50).length / PATHS;
    const cagr = med > 0 ? med ** (1 / 10) - 1 : -1;

    console.log(`\n【${sc.name}】`);
    console.log(`  10 年后 ¥5,000 →`);
    console.log(`    10 分位   ${money(CAP * p10).padStart(12)}`);
    console.log(`    25 分位   ${money(CAP * p25).padStart(12)}`);
    console.log(`    中位数    ${money(CAP * med).padStart(12)}   年化 ${med > 0 ? pct(cagr) : '亏损'}`);
    console.log(`    75 分位   ${money(CAP * p75).padStart(12)}`);
    console.log(`    90 分位   ${money(CAP * p90).padStart(12)}`);
    console.log(`    赚钱概率 ${pct(win, 0)}   ≥10倍 ${pct(x10, 0)}   ≥50倍 ${pct(x50, 0)}   爆仓 ${pct(ruins / PATHS, 0)}`);
  }

  // 达到"做大"所需的年化
  console.log('\n' + '='.repeat(78));
  console.log('【关键算术】从 ¥5,000 到不同目标，需要多少年化');
  console.log('='.repeat(78));
  console.log('目标'.padEnd(16) + '10 年'.padStart(12) + '15 年'.padStart(12) + '20 年'.padStart(12) + '25 年'.padStart(12));
  console.log('-'.repeat(78));
  for (const [label, target] of [['¥10 万', 20], ['¥50 万', 100], ['¥100 万', 200], ['¥500 万', 1000]]) {
    const row = [10, 15, 20, 25].map(y => pct(target ** (1 / y) - 1, 1).padStart(12)).join('');
    console.log(label.padEnd(16) + row);
  }

  // 资金费的致命性
  console.log('\n' + '='.repeat(78));
  console.log('【致命项】2 倍杠杆下，资金费如何吃掉 BTC 的回报');
  console.log('='.repeat(78));
  console.log('BTC 年化'.padEnd(12) + '2倍毛收益'.padStart(12) + '资金费15%/年'.padStart(15) + '净收益'.padStart(12));
  console.log('-'.repeat(78));
  for (const btc of [0.35, 0.20, 0.10, 0.05, 0.0, -0.10]) {
    const gross = btc * 2;
    const net = gross - 0.146;
    console.log(pct(btc, 0).padEnd(12) + pct(gross, 0).padStart(12) + '-14.6%'.padStart(15) + pct(net, 0).padStart(12));
  }
  console.log('\n（趋势策略只有 ~42% 时间在场，实际资金费按 42% 折算约 -6%，');
  console.log('  但持仓的正好是趋势行情，实盘费率往往高于均值）');
}

main().catch(e => { console.error(e); process.exit(1); });
