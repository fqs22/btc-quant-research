// 200 日均线策略：最近两年（2024-11-29 → 2026-11-29）的真实表现
// 用法：node btc_last2y.mjs

const SYM = 'BTC-USD';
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
const money = x => Math.abs(x) >= 1e4 ? '¥' + (x / 1e4).toFixed(1) + '万' : '¥' + Math.round(x).toLocaleString();

function maAt(px, n, i) {
  if (i < n - 1) return NaN;
  let s = 0; for (let k = i - n + 1; k <= i; k++) s += px[k];
  return s / n;
}

// 在 [from,to] 区间内运行策略；MA 用全量数据计算
function run(all, from, to, lev) {
  const px = all.map(b => b.c);
  const i0 = all.findIndex(b => b.d >= from);
  const i1 = all.findLastIndex(b => b.d <= to);
  let eq = 1, peak = 1, mdd = 0, pos = 0, trades = [], pending = null, inDays = 0;
  let entry = null;
  for (let i = Math.max(i0, 1); i <= i1; i++) {
    const prevOn = px[i - 1] > maAt(px, 200, i - 1);
    const t = prevOn ? lev : 0;
    const r = px[i] / px[i - 1] - 1;
    if (t !== 0) { eq *= 1 + r * t; eq -= t * FUND; inDays++; }
    if (t !== pos) {
      eq -= Math.abs(t - pos) * FEE;
      if (pos === 0 && t !== 0) entry = { d: all[i].d, px: px[i] };
      else if (pos !== 0 && t === 0 && entry) { trades.push({ ...entry, xd: all[i].d, xp: px[i] }); entry = null; }
      else if (pos !== 0 && t !== 0 && Math.sign(t) !== Math.sign(pos) && entry) {
        trades.push({ ...entry, xd: all[i].d, xp: px[i] }); entry = { d: all[i].d, px: px[i] };
      }
    }
    pos = t;
    if (eq > peak) peak = eq;
    const dd = eq / peak - 1; if (dd < mdd) mdd = dd;
    if (eq <= 0.001) { eq = 0; break; }
  }
  const days = (i1 - Math.max(i0, 1)) + 1;
  const years = days / 365.25;
  const cagr = eq > 0 ? eq ** (1 / years) - 1 : -1;
  const total = eq - 1;
  return { eq, cagr, total, mdd, trades, days, years, inDays, open: entry, px, i0, i1 };
}

async function main() {
  const all = await fetchDaily(SYM);
  const windows = [
    ['最近两年', '2024-11-29', '2026-11-29'],
    ['最近一年', '2025-11-29', '2026-11-29'],
    ['前一年', '2024-11-29', '2025-11-29'],
  ];

  console.log(`数据截至 ${all.at(-1).d}，最新收盘 $${all.at(-1).c.toLocaleString()}`);
  console.log('='.repeat(96));

  for (const [label, from, to] of windows) {
    const p1x = run(all, from, to, 1);
    const bh1 = all[p1x.i1].c / all[p1x.i0].c - 1;
    console.log(`\n========== ${label}（${from} → ${to}，${p1x.years.toFixed(2)} 年）==========`);
    console.log(`区间价格：$${all[p1x.i0].c.toLocaleString()} → $${all[p1x.i1].c.toLocaleString()}  买入不动 ${pct(bh1, 0)}`);
    console.log(`\n配置          总收益        年化      最大回撤    持仓时间    交易笔数    最终`);
    console.log('-'.repeat(96));
    for (const [nm, lev] of [['200MA 1倍', 1], ['200MA 2倍', 2], ['200MA 3倍', 3]]) {
      const s = run(all, from, to, lev);
      console.log(nm.padEnd(13) + pct(s.total, 0).padStart(11) + pct(s.cagr).padStart(12) +
        pct(s.mdd).padStart(12) + (pct(s.inDays / s.days, 0) + ` (${s.inDays}天)`).padStart(16) +
        String(s.trades.length).padStart(10) + money(5000 * s.eq).padStart(13));
    }
    console.log('买入不动 1倍'.padEnd(13) + pct(bh1, 0).padStart(11) +
      pct((1 + bh1) ** (1 / p1x.years) - 1).padStart(12) + '—'.padStart(12) + '—'.padStart(16) + '—'.padStart(10) +
      money(5000 * (1 + bh1)).padStart(13));

    const s2 = run(all, from, to, 2);
    if (s2.trades.length || s2.open) {
      console.log(`\n  2 倍杠杆的逐笔明细：`);
      console.log('  #  进场日        进场价      出场日        出场价      持仓天   区间涨跌   杠杆后');
      console.log('  ' + '-'.repeat(92));
      const rows = [...s2.trades];
      if (s2.open) rows.push({ ...s2.open, xd: '(持仓中)', xp: all[s2.i1].c });
      rows.forEach((t, k) => {
        const dd = (new Date(t.xd === '(持仓中)' ? to : t.xd) - new Date(t.d)) / 86400000;
        const rt = t.xp / t.px - 1;
        console.log(`  ${k + 1}  ${t.d}   $${t.px.toLocaleString().padStart(9)}  ${t.xd.padEnd(12)} $${t.xp.toLocaleString().padStart(9)}  ${String(dd).padStart(6)}   ${pct(rt).padStart(9)}   ${pct(rt * 2).padStart(9)}`);
      });
      const w = rows.filter(t => t.xp > t.px).length;
      console.log(`  ${rows.length} 笔，胜 ${w} 负 ${rows.length - w}`);
    }
  }

  // 200日均线的位置
  const px = all.map(b => b.c);
  const last = px.length - 1;
  const m = maAt(px, 200, last);
  console.log('\n' + '='.repeat(96));
  console.log(`当前：价格 $${px[last].toLocaleString()}   200日均线 $${m.toLocaleString()}   差距 ${pct(px[last] / m - 1)}   状态：${px[last] > m ? '持仓中' : '空仓'}`);
}

main().catch(e => { console.error(e); process.exit(1); });
