// 从历史最高点（2025-10-06）到现在，价格有几次站上 200 日均线？
// 以及每次站上之后的结果
// 用法：node btc_since_ath_crossings.mjs

const SYM = 'BTC-USD';
const ATH_DATE = '2025-10-06';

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
const usd = x => '$' + Math.round(x).toLocaleString('en-US');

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

async function main() {
  const bars = await fetchDaily(SYM);
  const px = bars.map(b => b.c);
  const m = ma(px, 200);
  const startIdx = bars.findIndex(b => b.d >= ATH_DATE);

  console.log('='.repeat(86));
  console.log(`区间：${bars[startIdx].d}（历史最高点）→ ${bars.at(-1).d}`);
  console.log('='.repeat(86));

  // 找出所有"从下方穿到上方"的日期
  const episodes = [];
  let open = null;
  for (let i = startIdx + 1; i < bars.length; i++) {
    const above = px[i] > m[i], prevAbove = px[i - 1] > m[i - 1];
    if (above && !prevAbove && !open) {
      open = { entryD: bars[i].d, entry: px[i], maAtEntry: m[i], hold: 0 };
    } else if (!above && prevAbove && open) {
      open.exitD = bars[i].d; open.exit = px[i]; open.hold = i - bars.findIndex(b => b.d === open.entryD);
      open.ret = open.exit / open.entry - 1;
      episodes.push(open); open = null;
    }
  }
  if (open) { // 仍持仓
    open.exitD = bars.at(-1).d; open.exit = px.at(-1); open.hold = bars.length - 1 - bars.findIndex(b => b.d === open.entryD);
    open.ret = open.exit / open.entry - 1; open.stillIn = true;
    episodes.push(open);
  }

  console.log(`\n从最高点至今，价格共 ${episodes.length} 次"站上"200 日均线：\n`);
  console.log('次'.padEnd(4) + '站上日期'.padStart(12) + '站上价'.padStart(11) + '跌回日期'.padStart(12) +
    '跌回价'.padStart(11) + '站了几天'.padStart(10) + '区间涨跌'.padStart(10));
  console.log('-'.repeat(86));
  let cum1 = 1, cum2 = 1;
  episodes.forEach((e, k) => {
    cum1 *= 1 + e.ret;
    // 2 倍近似：日度复利略低于简单 2 倍，这里给保守的简单近似
    cum2 *= 1 + e.ret * 2;
    console.log(
      String(k + 1).padEnd(4) + e.entryD.padStart(12) + usd(e.entry).padStart(11) +
      (e.stillIn ? '（仍在）' : e.exitD).padStart(12) +
      (e.stillIn ? '—' : usd(e.exit)).padStart(11) +
      String(e.hold).padStart(10) + pct(e.ret).padStart(10)
    );
  });

  const totalDays = bars.length - 1 - startIdx;
  const inDays = episodes.reduce((a, e) => a + e.hold, 0);
  console.log(`\n时间分布：区间共 ${totalDays} 天，站上 200 日均线共 ${inDays} 天（${pct(inDays / totalDays, 0)}），空仓 ${totalDays - inDays} 天（${pct(1 - inDays / totalDays, 0)}）`);
  console.log(`如果严格执行：1 倍累计 ${pct(cum1 - 1)}，2 倍累计 ${pct(cum2 - 1)}`);
  console.log(`同期买入死拿：${pct(px.at(-1) / px[startIdx] - 1)}`);

  // 站上持续时间分布
  const holds = episodes.map(e => e.hold).sort((a, b) => a - b);
  console.log(`\n每次站上的持续时间（天）：${holds.join(', ')}`);
  console.log(`→ 中位数 ${holds[Math.floor(holds.length / 2)]} 天，最长 ${holds.at(-1)} 天`);

  // 当前状态
  const i = bars.length - 1;
  console.log(`\n${'='.repeat(86)}`);
  console.log(`现在：${bars[i].d}  价格 ${usd(px[i])}   200日均线 ${usd(m[i])}   ${px[i] > m[i] ? '【在场内】' : '【空仓】'}`);
  console.log(`距离触发还差 ${pct(m[i] / px[i] - 1)}（价格需从 ${usd(px[i])} 涨到 ${usd(m[i])}）`);
}

main().catch(e => { console.error(e); process.exit(1); });
