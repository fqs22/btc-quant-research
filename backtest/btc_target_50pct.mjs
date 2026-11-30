// 目标：年化 50%。用参数扫描找出样本内最优，再做过拟合检验。
// 用法：node btc_target_50pct.mjs

const SYM = 'BTC-USD';
const START = '2020-01-01';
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

function buildMA(px, n) {
  const o = new Float64Array(px.length).fill(NaN);
  let s = 0;
  for (let i = 0; i < px.length; i++) { s += px[i]; if (i >= n) s -= px[i - n]; if (i >= n - 1) o[i] = s / n; }
  return o;
}

// mode: 'long' | 'longshort' | 'voltarget'
function backtest(px, { maN = 200, lev = 2, mode = 'long', volTarget = 0.4 }) {
  const ma = buildMA(px, maN);
  let eq = 1, peak = 1, mdd = 0, pos = 0, trades = 0, wins = 0;
  const curve = [1];
  for (let i = 1; i < px.length; i++) {
    const on = ma[i - 1] === ma[i - 1] && px[i - 1] > ma[i - 1];
    const below = ma[i - 1] === ma[i - 1] && px[i - 1] < ma[i - 1];
    const r = px[i] / px[i - 1] - 1;

    let target;
    if (mode === 'longshort') target = on ? lev : (below ? -lev : 0);
    else if (mode === 'voltarget') {
      if (!on) target = 0;
      else {
        // 20 日已实现波动
        let s = 0, c = 0;
        for (let k = Math.max(1, i - 20); k < i; k++) { s += (px[k] / px[k - 1] - 1) ** 2; c++; }
        const rv = Math.sqrt(s / Math.max(c, 1)) * Math.sqrt(365);
        target = Math.min(lev, volTarget / Math.max(rv, 0.05));
      }
    } else target = on ? lev : 0;

    if (target !== 0) {
      eq *= 1 + r * target;
      eq -= Math.abs(target) * FUND;
    }
    // 换仓成本
    if (target !== pos) { eq -= Math.abs(target - pos) * FEE; if (pos === 0 || target === 0) trades++; }
    pos = target;

    if (eq <= 0.001) { eq = 0; curve.push(0); break; }
    curve.push(eq);
    if (eq > peak) peak = eq;
    const dd = eq / peak - 1;
    if (dd < mdd) mdd = dd;
  }
  const years = px.length / 365.25;
  const cagr = eq > 0 ? eq ** (1 / years) - 1 : -1;
  return { eq, cagr, mdd, trades };
}

async function main() {
  const all = await fetchDaily(SYM);
  const data = all.filter(b => b.d >= START);
  const px = data.map(b => b.c);
  const years = px.length / 365.25;
  console.log(`样本 ${data[0].d} → ${data.at(-1).d}   ${px.length} 天（${years.toFixed(1)} 年）`);
  console.log(`BTC 同期 ${pct(px.at(-1) / px[0] - 1, 0)}，年化 ${pct((px.at(-1) / px[0]) ** (1 / years) - 1, 0)}`);
  console.log('='.repeat(92));

  // ---------- 1. 参数扫描 ----------
  const grid = [];
  const modes = ['long', 'longshort', 'voltarget'];
  const maList = [30, 50, 75, 100, 125, 150, 175, 200, 225, 250, 300];
  const levList = [1, 1.5, 2, 2.5, 3];
  for (const mode of modes)
    for (const maN of maList)
      for (const lev of levList) {
        if (mode === 'long' && lev === 1 && maN !== 200) continue;
        const r = backtest(px, { maN, lev, mode });
        grid.push({ mode, maN, lev, ...r });
      }
  grid.sort((a, b) => b.cagr - a.cagr);

  console.log(`\n【1】${grid.length} 个参数组合，按年化排序的前 12 名\n`);
  console.log('排名'.padEnd(6) + '模式'.padEnd(12) + '均线'.padStart(6) + '杠杆'.padStart(7) +
    '年化'.padStart(9) + '最大回撤'.padStart(11) + '交易数'.padStart(8) + '最终'.padStart(12));
  console.log('-'.repeat(92));
  grid.slice(0, 12).forEach((g, i) => {
    console.log(String(i + 1).padEnd(6) + g.mode.padEnd(12) + String(g.maN).padStart(6) +
      String(g.lev).padStart(7) + pct(g.cagr).padStart(9) + pct(g.mdd).padStart(11) +
      String(g.trades).padStart(8) + ('¥' + Math.round(5000 * g.eq).toLocaleString()).padStart(12));
  });

  const over50 = grid.filter(g => g.cagr >= 0.5);
  console.log(`\n年化 ≥50% 的组合：${over50.length} / ${grid.length}（${pct(over50.length / grid.length, 0)}）`);
  if (over50.length) {
    const mdds = over50.map(g => g.mdd).sort((a, b) => a - b);
    console.log(`  这些组合的最大回撤：中位数 ${pct(mdds[Math.floor(mdds.length / 2)])}，最好 ${pct(mdds.at(-1))}，最差 ${pct(mdds[0])}`);
    console.log(`  它们的杠杆分布：${[...new Set(over50.map(g => g.lev))].sort((a, b) => a - b).join(', ')}`);
  }

  // ---------- 2. 样本内最优 vs 样本外 ----------
  const best = grid[0];
  const mid = Math.floor(px.length / 2);
  const firstHalf = px.slice(0, mid), secondHalf = px.slice(mid);
  const b1 = backtest(firstHalf, best);
  const b2 = backtest(secondHalf, best);
  const baseline1 = backtest(firstHalf, { maN: 200, lev: 2, mode: 'long' });
  const baseline2 = backtest(secondHalf, { maN: 200, lev: 2, mode: 'long' });

  console.log('\n' + '='.repeat(92));
  console.log('【2】过拟合检验：把样本切成前后两半\n');
  console.log(`最优组合：${best.mode} / 均线 ${best.maN} / ${best.lev}倍\n`);
  console.log(''.padEnd(22) + '前半段'.padStart(14) + '后半段'.padStart(14) + '衰减'.padStart(12));
  console.log('-'.repeat(92));
  const show = (nm, a, b) => {
    const dec = b.cagr - a.cagr;
    console.log(nm.padEnd(22) + pct(a.cagr).padStart(14) + pct(b.cagr).padStart(14) + pct(dec).padStart(12));
  };
  show('扫描最优组合', b1, b2);
  show('基准（200MA / 2倍）', baseline1, baseline2);

  // ---------- 3. 单年 +50% 的概率 ----------
  const rets = [];
  for (let i = 1; i < px.length; i++) rets.push(px[i] / px[i - 1] - 1);
  const N = rets.length;
  const PATHS = 20000, DAYS = 365;
  const cfg = { maN: 200, lev: 2, mode: 'long' };
  const anneal = [];
  for (let p = 0; p < PATHS; p++) {
    const pth = [1];
    let v = 1;
    for (let d = 0; d < DAYS + 210; d++) { v *= 1 + rets[Math.floor(Math.random() * N)]; pth.push(v); }
    const r = backtest(pth, cfg);
    anneal.push(r.cagr);
  }
  anneal.sort((a, b) => a - b);
  const qq = p => anneal[Math.floor((anneal.length - 1) * p)];
  console.log('\n' + '='.repeat(92));
  console.log('【3】200MA / 2 倍，单年（365 天）收益分布，20,000 条路径\n');
  console.log(`  10 分位   ${pct(qq(0.1))}`);
  console.log(`  25 分位   ${pct(qq(0.25))}`);
  console.log(`  中位数    ${pct(qq(0.5))}`);
  console.log(`  75 分位   ${pct(qq(0.75))}`);
  console.log(`  90 分位   ${pct(qq(0.9))}`);
  console.log(`\n  单年 ≥ +50% 的概率：${pct(anneal.filter(x => x >= 0.5).length / PATHS, 0)}`);
  console.log(`  单年 ≥ +100% 的概率：${pct(anneal.filter(x => x >= 1.0).length / PATHS, 0)}`);
  console.log(`  单年亏损的概率：    ${pct(anneal.filter(x => x < 0).length / PATHS, 0)}`);
  console.log(`  单年亏损 ≥30% 的概率：${pct(anneal.filter(x => x <= -0.3).length / PATHS, 0)}`);

  // ---------- 4. 实现 50% 的三种路径 ----------
  console.log('\n' + '='.repeat(92));
  console.log('【4】把"年化 50%"拆解成三种不同的要求\n');
  console.log('解读'.padEnd(26) + '含义'.padEnd(24) + '现实性');
  console.log('-'.repeat(92));
  console.log('A. 某一年涨 50%'.padEnd(26) + '单年运气'.padEnd(24) + `约 ${pct(anneal.filter(x => x >= 0.5).length / PATHS, 0)} 概率，可重复但不可预测`);
  console.log('B. 连续多年平均 50%'.padEnd(26) + '持续复利'.padEnd(24) + '全球仅 Medallion 做到 39%（30年）');
  console.log('C. 从现在起 50% 年化'.padEnd(26) + '未来预期'.padEnd(24) + '需要 BTC 继续年化 40%+');
}

main().catch(e => { console.error(e); process.exit(1); });
