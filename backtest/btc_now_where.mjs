// "现在是不是阶段低点" —— 把"现在"量化成可核对的事实，而不是预测
// 数据：Yahoo BTC-USD 日线
// 用法：node btc_now_where.mjs

const SYM = 'BTC-USD';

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
  const n = bars.length;
  const px = bars.map(b => b.c);
  const m200 = ma(px, 200);
  const i = n - 1;
  const now = px[i], nowD = bars[i].d;

  // 历史最高（到当日）
  let ath = 0, athD = '';
  const dd = new Array(n);
  for (let k = 0; k < n; k++) {
    if (px[k] > ath) { ath = px[k]; athD = bars[k].d; }
    dd[k] = px[k] / ath - 1;
  }
  // 当前真实 ATH
  let hi = 0, hiD = '';
  for (let k = 0; k < n; k++) if (px[k] > hi) { hi = px[k]; hiD = bars[k].d; }

  const daysSinceAth = (new Date(nowD) - new Date(hiD)) / 86400000;

  console.log('='.repeat(78));
  console.log(`【现在】${nowD}   BTC ${usd(now)}`);
  console.log('='.repeat(78));
  console.log(`历史最高          ${usd(hi)}  (${hiD})`);
  console.log(`距最高点          ${pct(now / hi - 1)}   已 ${Math.round(daysSinceAth)} 天（${(daysSinceAth / 365.25).toFixed(2)} 年）`);
  console.log(`200 日均线        ${usd(m200[i])}`);
  console.log(`价格 / 200日均线   ${pct(now / m200[i] - 1)}`);
  console.log(`\n>>> 你的策略信号：${now > m200[i] ? '【做多】价格在均线上方' : '【空仓】价格在均线下方'} <<<`);

  // 历史回撤事件
  console.log('\n' + '='.repeat(78));
  console.log('BTC 历史全部 >30% 的回撤（不含当前）');
  console.log('='.repeat(78));
  console.log('高点'.padEnd(13) + '峰值'.padStart(11) + '谷底'.padStart(13) + '谷底价'.padStart(11) + '深度'.padStart(10) + '历时'.padStart(8));
  console.log('-'.repeat(78));
  const eps = [];
  let k = 0;
  while (k < n) {
    // 找峰
    let p = k, pv = px[k];
    while (p + 1 < n && px[p + 1] >= pv) { p++; pv = px[p]; }
    // 找谷
    let t = p, tv = px[p], falling = false;
    while (t + 1 < n && px[t + 1] < pv) { t++; if (px[t] < tv) { tv = px[t]; falling = true; } else if (px[t] > tv * 1.20) break; }
    if (falling && tv / pv - 1 <= -0.30) {
      const dur = (new Date(bars[t].d) - new Date(bars[p].d)) / 86400000;
      eps.push({ peakD: bars[p].d, peak: pv, troughD: bars[t].d, trough: tv, depth: tv / pv - 1, dur });
      console.log(bars[p].d.padEnd(13) + usd(pv).padStart(11) + bars[t].d.padStart(13) + usd(tv).padStart(11) +
        pct(tv / pv - 1).padStart(10) + (Math.round(dur) + '天').padStart(8));
      k = t;
    } else k = p + 1;
  }

  // 条件分析：过去处于某个回撤区间时，之后 1 年 / 2 年的结果
  console.log('\n' + '='.repeat(78));
  console.log('按"距历史最高点的回撤幅度"分组，之后 1 年 / 2 年的实际结果');
  console.log('（重叠样本，非独立观测；BTC 只有 4 次大周期，统计意义有限）');
  console.log('='.repeat(78));
  const buckets = [
    { lo: 0, hi: -0.20, label: '  0% ~ -20%（接近高点）' },
    { lo: -0.20, hi: -0.35, label: '-20% ~ -35%' },
    { lo: -0.35, hi: -0.50, label: '-35% ~ -50%' },
    { lo: -0.50, hi: -0.65, label: '-50% ~ -65%（现在在这里）' },
    { lo: -0.65, hi: -1.00, label: '-65% 以下' },
  ];
  console.log('区间'.padEnd(28) + '样本日'.padStart(8) + '1年后中位数'.padStart(13) + '2年后中位数'.padStart(13) + '1年为正'.padStart(9) + '先跌30%'.padStart(9));
  console.log('-'.repeat(78));
  for (const b of buckets) {
    const rows = [];
    for (let t = 200; t + 730 < n; t++) {
      if (dd[t] < b.hi || dd[t] >= b.lo) continue;
      const f1 = px[t + 365] / px[t] - 1;
      const f2 = px[t + 730] / px[t] - 1;
      // 先跌 30% 还是先涨 30%
      let first = 'flat';
      for (let j = t + 1; j <= Math.min(t + 730, n - 1); j++) {
        const r = px[j] / px[t] - 1;
        if (r <= -0.30) { first = 'down'; break; }
        if (r >= 0.30) { first = 'up'; break; }
      }
      rows.push({ f1, f2, first });
    }
    if (!rows.length) { console.log(b.label.padEnd(28) + '0'.padStart(8) + ' —'.padStart(13) + ' —'.padStart(13) + ' —'.padStart(9) + ' —'.padStart(9)); continue; }
    const med = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
    console.log(b.label.padEnd(28) + String(rows.length).padStart(8) +
      pct(med(rows.map(r => r.f1)), 0).padStart(13) + pct(med(rows.map(r => r.f2)), 0).padStart(13) +
      pct(rows.filter(r => r.f1 > 0).length / rows.length, 0).padStart(9) +
      pct(rows.filter(r => r.first === 'down').length / rows.length, 0).padStart(9));
  }

  // 关键：历史上"看起来是阶段低点"的时刻，之后又跌了多少
  console.log('\n' + '='.repeat(78));
  console.log('关键检验：过去每次首次跌破"-50% 回撤"，之后最低又跌到哪');
  console.log('='.repeat(78));
  let armed = true;
  for (let t = 200; t < n; t++) {
    if (dd[t] > -0.30) { armed = true; continue; }
    if (!armed) continue;
    if (dd[t] <= -0.50) {
      armed = false;
      // 之后 2 年内的最低点
      let lo = px[t];
      for (let j = t + 1; j < Math.min(t + 730, n); j++) if (px[j] < lo) lo = px[j];
      const deeper = lo / px[t] - 1;
      console.log(`首次跌破 -50%：${bars[t].d}  价格 ${usd(px[t])}   之后 2 年最低 ${usd(lo)}   再跌 ${pct(deeper)}`);
    }
  }
  console.log(`\n当前：${nowD} ${usd(now)}，距高点 ${pct(now / hi - 1)}`);

  // 200 日均线的历史有效性
  console.log('\n' + '='.repeat(78));
  console.log('如果严格按"站上 200 日均线才买"，历史上会怎样');
  console.log('='.repeat(78));
  let inPos = false, entryPx = 0, wins = 0, tot = 0, sum = 0;
  const holds = [];
  for (let t = 201; t < n; t++) {
    const on = px[t] > m200[t];
    if (on && !inPos) { inPos = true; entryPx = px[t]; }
    else if (!on && inPos) { inPos = false; const r = px[t] / entryPx - 1; holds.push(r); tot++; if (r > 0) wins++; sum += r; }
  }
  if (inPos) { const r = px[n - 1] / entryPx - 1; holds.push(r); tot++; if (r > 0) wins++; sum += r; }
  console.log(`完整持仓段 ${tot} 次，盈利 ${wins} 次（胜率 ${pct(wins / tot, 0)}），平均单次 ${pct(sum / tot)}`);
  console.log(`当前状态：${inPos ? `持仓中（成本 ${usd(entryPx)}，浮盈亏 ${pct(now / entryPx - 1)}）` : '空仓（均线下方，按规则不进场）'}`);
}

main().catch(e => { console.error(e); process.exit(1); });
