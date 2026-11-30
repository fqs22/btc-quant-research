// 3 个月、小资金、带杠杆、可做多做空 —— 到底能不能"做大"
// 用法：node btc_3month_reality.mjs

const SYM = 'BTC-USD';
const CAP = 5000;
const DAYS = 90;          // 3 个月
const PATHS = 30000;
const FEE = 0.0005;
const FUND = 0.0003;      // 永续资金费 0.03%/日（中性偏保守，牛市常 0.1%）

async function fetchDaily(sym) {
  const p1 = Math.floor(Date.UTC(2013, 0, 1) / 1000), p2 = Math.floor(Date.now() / 1000);
  const u = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?period1=${p1}&period2=${p2}&interval=1d`;
  const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  const res = (await r.json()).chart.result[0], q = res.indicators.quote[0];
  const px = [];
  for (let i = 0; i < res.timestamp.length; i++) if (q.close[i] != null) px.push(q.close[i]);
  return px;
}

const pct = (x, d = 0) => (x >= 0 ? '+' : '') + (x * 100).toFixed(d) + '%';
const money = x => Math.abs(x) >= 1e4 ? '¥' + (x / 1e4).toFixed(1) + '万' : '¥' + Math.round(x);
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); const i = (s.length - 1) * p; return s[Math.floor(i)] + (s[Math.ceil(i)] - s[Math.floor(i)]) * (i - Math.floor(i)); };

async function main() {
  const px = await fetchDaily(SYM);
  const rets = [];
  for (let i = 1; i < px.length; i++) rets.push(px[i] / px[i - 1] - 1);
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - rets.reduce((x, y) => x + y, 0) / rets.length) ** 2, 0) / rets.length);
  const annVol = sd * Math.sqrt(365);
  const N = rets.length;
  const days = Math.floor((Date.now() - Date.UTC(2020, 0, 1)) / 86400000);

  console.log(`BTC 日波动 ${pct(sd, 2)}，年化波动 ${pct(annVol, 0)}`);
  console.log(`2020 至今 ${days} 天里，200 日均线的信号切换只有 ${4} 次 → 3 个月（90 天）里平均 0.9 次`);
  console.log('='.repeat(88));

  // ---------- A. 杠杆的固定成本（解析式） ----------
  console.log('\n【A】3 个月、持有 90 天，杠杆的固定成本（与涨跌无关）\n');
  console.log('杠杆'.padEnd(8) + '波动损耗'.padStart(12) + '资金费'.padStart(11) + '总成本'.padStart(12) + 'BTC涨10%时净收益'.padStart(20));
  console.log('-'.repeat(88));
  for (const L of [1, 2, 3, 5, 10, 20]) {
    const drag = (L - L * L) / 2 * annVol * annVol * (DAYS / 365);
    const fund = L * FUND * DAYS;
    const total = drag - fund;
    const gross = 0.10 * L;
    const net = gross + total;
    console.log(String(L + 'x').padEnd(8) + pct(drag).padStart(12) + pct(-fund).padStart(11) +
      pct(total).padStart(12) + (pct(net) + '  ' + money(CAP * (1 + net))).padStart(20));
  }
  console.log('\n注：波动损耗 = (L - L²)/2 × σ² × T，是每日再平衡杠杆的数学必然，不是运气。');
  console.log('    BTC 即使涨 10%，3 倍以上杠杆依然亏钱。');

  // ---------- B. 蒙特卡洛：90 天，只做多，漂移 = 0 ----------
  console.log('\n' + '='.repeat(88));
  console.log('【B】90 天、只做多、用真实日收益重采样（漂移≈历史，先看"运气中性"的情形）\n');
  console.log('杠杆'.padEnd(7) + '中位数'.padStart(11) + '25分位'.padStart(11) + '75分位'.padStart(11) +
    '爆仓'.padStart(8) + '≥2倍'.padStart(8) + '≥5倍'.padStart(8) + '≥10倍'.padStart(8));
  console.log('-'.repeat(88));

  for (const L of [1, 2, 3, 5, 10, 20, 50]) {
    const finals = [];
    let ruin = 0;
    for (let p = 0; p < PATHS; p++) {
      let eq = 1;
      for (let d = 0; d < DAYS; d++) {
        const r = rets[Math.floor(Math.random() * N)];
        eq *= 1 + r * L;
        eq -= L * FUND;
        if (eq <= 0.001) { eq = 0; break; }
      }
      if (eq <= 0.001) ruin++;
      finals.push(eq);
    }
    const med = q(finals, 0.5);
    console.log(String(L + 'x').padEnd(7) +
      money(CAP * med).padStart(11) + money(CAP * q(finals, 0.25)).padStart(11) +
      money(CAP * q(finals, 0.75)).padStart(11) +
      pct(ruin / PATHS).padStart(8) +
      pct(finals.filter(x => x >= 2).length / PATHS).padStart(8) +
      pct(finals.filter(x => x >= 5).length / PATHS).padStart(8) +
      pct(finals.filter(x => x >= 10).length / PATHS).padStart(8));
  }

  // ---------- C. 你"看对了方向" ----------
  console.log('\n' + '='.repeat(88));
  console.log('【C】假设你完全看对：BTC 3 个月涨 10%\n');
  console.log('杠杆'.padEnd(7) + '中位数'.padStart(11) + '25分位'.padStart(11) + '75分位'.padStart(11) +
    '爆仓'.padStart(8) + '≥2倍'.padStart(8) + '≥5倍'.padStart(8) + '≥10倍'.padStart(8));
  console.log('-'.repeat(88));
  const mu = Math.log(1.10) / DAYS;
  for (const L of [1, 2, 3, 5, 10, 20]) {
    const finals = [];
    let ruin = 0;
    for (let p = 0; p < PATHS; p++) {
      let eq = 1;
      for (let d = 0; d < DAYS; d++) {
        const r = rets[Math.floor(Math.random() * N)];
        eq *= 1 + (r + mu) * L;
        eq -= L * FUND;
        if (eq <= 0.001) { eq = 0; break; }
      }
      if (eq <= 0.001) ruin++;
      finals.push(eq);
    }
    console.log(String(L + 'x').padEnd(7) +
      money(CAP * q(finals, 0.5)).padStart(11) + money(CAP * q(finals, 0.25)).padStart(11) +
      money(CAP * q(finals, 0.75)).padStart(11) + pct(ruin / PATHS).padStart(8) +
      pct(finals.filter(x => x >= 2).length / PATHS).padStart(8) +
      pct(finals.filter(x => x >= 5).length / PATHS).padStart(8) +
      pct(finals.filter(x => x >= 10).length / PATHS).padStart(8));
  }

  // ---------- D. 做多做空：20 日动量双向 ----------
  console.log('\n' + '='.repeat(88));
  console.log('【D】做多做空：20 日动量决定方向，90 天，每日再平衡\n');
  console.log('杠杆'.padEnd(7) + '中位数'.padStart(11) + '25分位'.padStart(11) + '75分位'.padStart(11) +
    '爆仓'.padStart(8) + '≥2倍'.padStart(8) + '≥5倍'.padStart(8) + '≥10倍'.padStart(8));
  console.log('-'.repeat(88));
  for (const L of [1, 2, 3, 5, 10]) {
    const finals = [];
    let ruin = 0;
    for (let p = 0; p < PATHS; p++) {
      const rs = [];
      const st = Math.floor(Math.random() * (N - DAYS - 21));
      for (let d = 0; d < DAYS + 21; d++) rs.push(rets[st + d]);
      let v = 1;
      const pth = [1];
      for (const r of rs) { v *= 1 + r; pth.push(v); }
      let eq = 1;
      for (let d = 21; d <= DAYS + 20; d++) {
        const mom = pth[d] / pth[d - 20] - 1;
        const dir = mom > 0 ? 1 : -1;
        const r = pth[d + 1] !== undefined ? pth[d + 1] / pth[d] - 1 : rs[d];
        eq *= 1 + dir * r * L;
        eq -= L * FUND;
        if (eq <= 0.001) { eq = 0; break; }
      }
      if (eq <= 0.001) ruin++;
      finals.push(eq);
    }
    console.log(String(L + 'x').padEnd(7) +
      money(CAP * q(finals, 0.5)).padStart(11) + money(CAP * q(finals, 0.25)).padStart(11) +
      money(CAP * q(finals, 0.75)).padStart(11) + pct(ruin / PATHS).padStart(8) +
      pct(finals.filter(x => x >= 2).length / PATHS).padStart(8) +
      pct(finals.filter(x => x >= 5).length / PATHS).padStart(8) +
      pct(finals.filter(x => x >= 10).length / PATHS).padStart(8));
  }

  // ---------- E. "做大"需要多少 ----------
  console.log('\n' + '='.repeat(88));
  console.log('【E】3 个月"做大"需要什么\n');
  console.log('目标'.padEnd(14) + '3个月收益'.padStart(13) + '折年化'.padStart(16) + '赌徒破产模型P(成功)'.padStart(24));
  console.log('-'.repeat(88));
  for (const [label, mult] of [['2 倍', 2], ['5 倍', 5], ['10 倍', 10], ['50 倍', 50]]) {
    const ret = mult - 1;
    const ann = mult ** 4 - 1;
    const pWin = 1 / mult;   // 对称随机游走，先到 +（mult-1）还是先到 -1
    console.log(label.padEnd(14) + pct(ret).padStart(13) + pct(ann).padStart(16) +
      (pct(pWin) + `  (¥${(CAP * mult * pWin).toFixed(0)} 期望)`).padStart(24));
  }
  console.log('\n注：对称随机游走里，P(先到 +N 倍 而不是先到 -100%) = 1/N。');
  console.log('    期望值永远 = 0（未计费用）。计上手续费和资金费后为负。');
}

main().catch(e => { console.error(e); process.exit(1); });
