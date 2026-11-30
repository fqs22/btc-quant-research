// 低频交易 = 出问题概率小？用数据检验
// 核心：风险不来自"交易次数"，来自"持仓时间 × 杠杆 × 单次失误的后果"
// 用法：node btc_lowfreq_risk.mjs

const SYM = 'BTC-USD';
const START = '2020-01-01';
const MA_N = 200;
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
    out.push({ d: new Date(res.timestamp[i] * 1000).toISOString().slice(0, 10), c: q.close[i] });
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

// delayEntry / delayExit：看到信号后隔几天才动手（模拟"漏看/犹豫/不方便"）
function run(bars, { lev = 2, delayEntry = 0, delayExit = 0, fee = 0.0005 }) {
  const px = bars.map(b => b.c);
  const m = ma(px, MA_N);
  const sig = px.map((p, i) => (m[i] != null ? p > m[i] : null));

  // 找信号翻转点
  const flips = [];
  for (let i = 1; i < bars.length; i++) {
    if (sig[i] === null || sig[i - 1] === null) continue;
    if (sig[i] !== sig[i - 1]) flips.push({ i, on: sig[i] });
  }

  // 构造实际持仓序列（信号日 + 延迟 = 实际成交日）
  const trades = [];
  let entryIdx = -1;
  for (const f of flips) {
    if (f.on && entryIdx < 0) {
      entryIdx = Math.min(f.i + delayEntry, bars.length - 1);
    } else if (!f.on && entryIdx >= 0) {
      const ex = Math.min(f.i + delayExit, bars.length - 1);
      if (ex > entryIdx) trades.push({ en: entryIdx, ex, ret: px[ex] / px[entryIdx] - 1, flipAt: f.i });
      entryIdx = -1;
    }
  }
  if (entryIdx >= 0) trades.push({ en: entryIdx, ex: bars.length - 1, ret: px.at(-1) / px[entryIdx] - 1, flipAt: -1, open: true });

  // 计算权益（含成本）
  let eq = 1;
  for (const t of trades) eq *= 1 + t.ret * lev;
  eq *= Math.pow(1 - lev * fee, trades.length * 2);

  const inDays = trades.reduce((a, t) => a + (t.ex - t.en), 0);
  return { eq, trades, inDays, n: trades.length };
}

async function main() {
  const all = await fetchDaily(SYM);
  const bars = all.filter(x => x.d >= START);
  const px = bars.map(b => b.c);
  const totalDays = bars.length - 1;
  const base = run(bars, {});
  const yrs = totalDays / 365.25;

  console.log(`区间 ${bars[0].d} → ${bars.at(-1).d}   共 ${totalDays} 天（${yrs.toFixed(1)} 年）`);
  console.log('='.repeat(82));

  console.log('\n【一】"低频"到底低在哪：交易次数少，但持仓时间不少');
  console.log('='.repeat(82));
  console.log(`交易次数              ${base.n} 笔   （每年 ${(base.n / yrs).toFixed(1)} 笔）`);
  console.log(`持仓天数              ${base.inDays} 天 / ${totalDays} 天 = ${pct(base.inDays / totalDays, 0)}`);
  console.log(`空仓天数              ${totalDays - base.inDays} 天 = ${pct(1 - base.inDays / totalDays, 0)}`);
  console.log(`平均每笔持仓          ${(base.inDays / base.n).toFixed(0)} 天`);
  const hs = base.trades.map(t => t.ex - t.en).sort((a, b) => a - b);
  console.log(`持仓时长分布          ${hs.join(', ')} 天`);
  console.log(`\n>>> 你 ${pct(base.inDays / totalDays, 0)} 的时间在用 2 倍杠杆持有 BTC。`);
  console.log(`>>> "低频"指的是下单次数，不是暴露时间。`);

  console.log('\n【二】漏看出场信号 N 天，代价是多少（这是最真实的"出问题"）');
  console.log('='.repeat(82));
  console.log('延迟出场'.padEnd(12) + '年化'.padStart(10) + '最终'.padStart(13) + '相比准时'.padStart(11));
  console.log('-'.repeat(82));
  for (const d of [0, 1, 3, 7, 14, 30, 60]) {
    const r = run(bars, { delayExit: d });
    console.log((d + ' 天').padEnd(12) + (r.eq > 0 ? pct(r.eq ** (1 / yrs) - 1) : '归零').padStart(10) +
      money(CAP * r.eq).padStart(13) + ((r.eq / base.eq - 1) * 100).toFixed(0).padStart(10) + '%');
  }

  console.log('\n【三】漏看入场信号 N 天，代价是多少');
  console.log('='.repeat(82));
  console.log('延迟入场'.padEnd(12) + '年化'.padStart(10) + '最终'.padStart(13) + '相比准时'.padStart(11));
  console.log('-'.repeat(82));
  for (const d of [0, 1, 3, 7, 14, 30, 60]) {
    const r = run(bars, { delayEntry: d });
    console.log((d + ' 天').padEnd(12) + (r.eq > 0 ? pct(r.eq ** (1 / yrs) - 1) : '归零').padStart(10) +
      money(CAP * r.eq).padStart(13) + ((r.eq / base.eq - 1) * 100).toFixed(0).padStart(10) + '%');
  }

  console.log('\n【四】哪一次"漏看出场"最贵（单次，延迟 30 天）');
  console.log('='.repeat(82));
  const worst = [];
  for (let k = 0; k < base.n; k++) {
    const t = base.trades[k];
    if (t.flipAt < 0) continue;
    const flipPx = px[t.flipAt];
    const lateIdx = Math.min(t.flipAt + 30, bars.length - 1);
    const latePx = px[lateIdx];
    const cost = (latePx / flipPx - 1) * 2; // 2 倍杠杆
    worst.push({ d: bars[t.flipAt].d, flipPx, latePx, cost });
  }
  worst.sort((a, b) => a.cost - b.cost);
  console.log('出场信号日'.padEnd(14) + '信号价'.padStart(12) + '30天后价'.padStart(12) + '权益损失'.padStart(11));
  console.log('-'.repeat(82));
  for (const w of worst.slice(0, 6)) {
    console.log(w.d.padEnd(14) + ('$' + Math.round(w.flipPx).toLocaleString()).padStart(12) +
      ('$' + Math.round(w.latePx).toLocaleString()).padStart(12) + pct(w.cost).padStart(11));
  }
  console.log(`\n最惨的一次：${pct(worst[0].cost)} 的账户权益，因为晚出场 30 天。`);

  console.log('\n【五】"28 次机会"真的很多吗：至少出一次问题的概率');
  console.log('='.repeat(82));
  console.log('单次失误率'.padEnd(14) + '28 次里至少 1 次'.padStart(18) + '含义');
  console.log('-'.repeat(82));
  for (const p of [0.01, 0.02, 0.05, 0.10]) {
    const atLeast = 1 - Math.pow(1 - p, base.n);
    const meaning = p <= 0.02 ? '漏看/犹豫/没网' : p <= 0.05 ? '大幅波动时交易所卡顿' : '极端行情下人为失误';
    console.log(((p * 100).toFixed(0) + '%').padEnd(14) + pct(atLeast, 0).padStart(18) + '   ' + meaning);
  }
  console.log('\n注意：这些"机会"不是独立的——它们全部集中在市场剧烈波动的时候。');

  console.log('\n【六】对照：高频策略 vs 你的策略');
  console.log('='.repeat(82));
  console.log('                    高频策略            你的策略');
  console.log('-'.repeat(82));
  console.log('单次失误的后果        -0.01% ~ -0.1%      -10% ~ -40%');
  console.log('失误次数              百万次             28 次');
  console.log('单次暴露时长          秒级               28~290 天');
  console.log('纠错机会              每天无数次          每年 4 次');
  console.log('结论                  误差被平均           误差被放大');
}

main().catch(e => { console.error(e); process.exit(1); });
