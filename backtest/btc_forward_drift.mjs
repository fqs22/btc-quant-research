// 关键测试：把 BTC 的未来 drift 调低，看这套策略还剩多少
// 方法：保持历史波动率与自相关结构，只把漂移改成目标年化
// 用法：node btc_forward_drift.mjs

const SYM = 'BTC-USD';
const CAP = 5000;
const MA_N = 200, BLOCK = 100, HORIZON = 3650, WARMUP = 250, PATHS = 400;

async function fetchDaily(sym) {
  const p1 = Math.floor(Date.UTC(2013, 0, 1) / 1000), p2 = Math.floor(Date.now() / 1000);
  const u = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?period1=${p1}&period2=${p2}&interval=1d`;
  const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  const res = (await r.json()).chart.result[0], q = res.indicators.quote[0];
  const out = [];
  for (let i = 0; i < res.timestamp.length; i++) if (q.close[i] != null) out.push(q.close[i]);
  return out;
}

const money = x => x >= 1e8 ? '¥' + (x / 1e4).toFixed(0) + '万' : x >= 1e4 ? '¥' + (x / 1e4).toFixed(1) + '万' : '¥' + Math.round(x);
const pct = (x, d = 0) => (x >= 0 ? '+' : '') + (x * 100).toFixed(d) + '%';

function buildMA(px, n) {
  const out = new Float64Array(px.length).fill(NaN);
  let s = 0;
  for (let i = 0; i < px.length; i++) { s += px[i]; if (i >= n) s -= px[i - n]; if (i >= n - 1) out[i] = s / n; }
  return out;
}

function runPath(px, ma, { lev, funding = 0.0002 }) {
  if (lev === 0) return { eq: px[px.length - 1] / px[0], ruin: false };
  let eq = 1, pos = 0;
  for (let i = 1; i < px.length; i++) {
    const on = ma[i - 1] === ma[i - 1] && px[i - 1] > ma[i - 1];
    if (pos !== 0) {
      eq *= 1 + (px[i] / px[i - 1] - 1) * lev;
      eq -= lev * funding;
      if (eq <= 0.001) return { eq: 0, ruin: true };
    }
    if (on && pos === 0) { pos = lev; eq -= lev * 0.0005; }
    else if (!on && pos !== 0) { pos = 0; eq -= lev * 0.0005; }
  }
  return { eq, ruin: false };
}

const quantile = (a, p) => { const s = [...a].sort((x, y) => x - y); const i = (s.length - 1) * p; const lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); };

async function main() {
  const px = await fetchDaily(SYM);
  const base = [];
  for (let i = 1; i < px.length; i++) base.push(Math.log(px[i] / px[i - 1]));
  const mu = base.reduce((a, b) => a + b, 0) / base.length;
  const histCagr = Math.exp(mu * 365.25) - 1;
  console.log(`历史样本 ${px.length} 天，几何年化 ${pct(histCagr, 1)}（这是被 bootstrap 继承的漂移）`);
  console.log('='.repeat(96));
  console.log('把漂移改成不同的未来假设，保持波动率与块内自相关不变\n');

  const targets = [0.40, 0.30, 0.20, 0.15, 0.10, 0.05];
  console.log('BTC未来年化'.padEnd(13) + '策略'.padEnd(14) + '中位数'.padStart(12) + '25分位'.padStart(11) +
    '75分位'.padStart(13) + '赚钱'.padStart(7) + '≥10倍'.padStart(8) + '爆仓'.padStart(7));
  console.log('-'.repeat(96));

  for (const t of targets) {
    const shift = Math.log(1 + t) / 365.25 - mu;
    const rets = base.map(x => Math.exp(x + shift) - 1);
    const N = rets.length, nBlocks = Math.ceil((HORIZON + WARMUP) / BLOCK);

    const paths = [];
    for (let p = 0; p < PATHS; p++) {
      const pxs = [];
      let v = 1;
      for (let b = 0; b < nBlocks; b++) {
        const st = Math.floor(Math.random() * (N - BLOCK));
        for (let k = 0; k < BLOCK; k++) { v *= 1 + rets[st + k]; pxs.push(v); }
      }
      paths.push(pxs);
    }

    const strat = [
      ['1倍趋势', { lev: 1 }],
      ['2倍趋势', { lev: 2 }],
      ['买入不动', { lev: 0 }],
    ];
    for (const [nm, cfg] of strat) {
      const finals = [], ruins = [];
      let ruin = 0;
      for (const pxs of paths) {
        const ma = buildMA(pxs, MA_N);
        const r = runPath(pxs, ma, cfg);
        finals.push(r.eq); if (r.ruin) ruin++;
      }
      const med = quantile(finals, 0.5);
      const label = nm === '1倍趋势' ? pct(t, 0) : '';
      console.log(label.padEnd(13) + nm.padEnd(14) +
        money(CAP * med).padStart(12) + money(CAP * quantile(finals, 0.25)).padStart(11) +
        money(CAP * quantile(finals, 0.75)).padStart(13) +
        pct(finals.filter(x => x > 1).length / PATHS).padStart(7) +
        pct(finals.filter(x => x >= 10).length / PATHS).padStart(8) +
        pct(ruin / PATHS).padStart(7));
    }
    console.log('-'.repeat(96));
  }
}

main().catch(e => { console.error(e); process.exit(1); });
