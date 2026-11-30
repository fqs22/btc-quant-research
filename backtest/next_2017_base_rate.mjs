// "下一个 2017" 的基础概率：现存活着的币，各自的"发现年"是几年，之后有没有重复
// 数据：Yahoo Finance 日线。注意：已归零的币（LUNA/FTT 等）不在数据源里 → 天然幸存者偏差
// 用法：node next_2017_base_rate.mjs

const COINS = [
  'BTC-USD', 'ETH-USD', 'XRP-USD', 'LTC-USD', 'BCH-USD', 'ADA-USD',
  'DOGE-USD', 'LINK-USD', 'DOT-USD', 'SOL-USD', 'AVAX-USD', 'TRX-USD',
  'SHIB-USD', 'UNI-USD', 'ATOM-USD', 'ETC-USD', 'NEAR-USD', 'APT-USD',
];

async function fetchDaily(sym) {
  const p1 = Math.floor(Date.UTC(2013, 0, 1) / 1000);
  const p2 = Math.floor(Date.now() / 1000);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?period1=${p1}&period2=${p2}&interval=1d`;
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) return null;
  const j = await r.json();
  const res = j?.chart?.result?.[0];
  if (!res) return null;
  const q = res.indicators.quote[0];
  const out = [];
  for (let i = 0; i < res.timestamp.length; i++) {
    if (q.close[i] == null) continue;
    out.push({ d: new Date(res.timestamp[i] * 1000).toISOString().slice(0, 10), c: q.close[i] });
  }
  return out.length > 200 ? out : null;
}

function annualReturns(bars) {
  const ye = new Map(); // year -> last close
  for (const b of bars) ye.set(b.d.slice(0, 4), b.c);
  const years = [...ye.keys()].sort();
  const out = [];
  for (let i = 1; i < years.length; i++) {
    const prev = ye.get(years[i - 1]), cur = ye.get(years[i]);
    if (prev > 0 && cur > 0) out.push({ y: years[i], r: cur / prev - 1 });
  }
  return out;
}

const f = x => (x >= 1 ? 'x' + (x + 1).toFixed(x < 10 ? 1 : 0) : (x * 100).toFixed(0) + '%');
const ret = r => (r >= 0 ? '+' : '') + (r * 100).toFixed(0) + '%';

async function main() {
  const rows = [];
  for (const sym of COINS) {
    const bars = await fetchDaily(sym);
    if (!bars) { console.log(`${sym}  无数据`); continue; }
    const ar = annualReturns(bars);
    if (!ar.length) continue;
    let best = ar[0];
    for (const a of ar) if (a.r > best.r) best = a;
    const idx = ar.findIndex(a => a.y === best.y);
    // 之后的 3 个完整年
    const after = ar.slice(idx + 1, idx + 4);
    const cagr3 = after.length
      ? after.reduce((m, a) => m * (1 + a.r), 1) ** (1 / after.length) - 1
      : null;
    rows.push({
      sym: sym.replace('-USD', ''), startY: bars[0].d.slice(0, 4), bestY: best.y,
      bestR: best.r, after3: cagr3, nYears: ar.length,
      hit10x: ar.filter(a => a.r >= 9).map(a => a.y),
    });
  }

  console.log('\n' + '='.repeat(104));
  console.log('现存活主要币种：各自最好的那一年，以及此后 3 年的表现');
  console.log('='.repeat(104));
  console.log('币种'.padEnd(8) + '数据起点'.padStart(9) + '最好年份'.padStart(9) + '当年收益'.padStart(11) +
    '此后3年年化'.padStart(12) + '  单年≥10倍的年份');
  console.log('-'.repeat(104));
  rows.sort((a, b) => b.bestR - a.bestR);
  for (const x of rows) {
    console.log(
      x.sym.padEnd(8) + x.startY.padStart(9) + x.bestY.padStart(9) +
      ret(x.bestR).padStart(11) +
      (x.after3 == null ? '—' : ret(x.after3)).padStart(12) +
      '  ' + (x.hit10x.join(',') || '—')
    );
  }

  const hit = rows.filter(x => x.bestR >= 9);
  console.log('\n' + '='.repeat(104));
  console.log(`样本 ${rows.length} 个币，其中单年≥10 倍（1000%）的有 ${hit.length} 个：${hit.map(x => x.sym + '@' + x.bestY).join('  ')}`);
  const multi = rows.filter(x => x.hit10x.length >= 2);
  console.log(`其中"出现过两次以上单年≥10倍"的：${multi.length} 个 ${multi.map(x => x.sym + '(' + x.hit10x.join('/') + ')').join('  ') || '（无）'}`);
  const posAfter = rows.filter(x => x.after3 != null && x.after3 > 0).length;
  const tot = rows.filter(x => x.after3 != null).length;
  console.log(`最好年份之后 3 年仍为正收益的：${posAfter} / ${tot}`);
  const avgAfter = rows.filter(x => x.after3 != null).reduce((a, b) => a + b.after3, 0) / tot;
  console.log(`最好年份之后 3 年的平均年化：${ret(avgAfter)}`);

  // 关键：这些"最好年份"距离数据起点多少年
  const gap = rows.map(x => +x.bestY - +x.startY);
  console.log(`\n"最好年份"距离该币数据起点的中位数：${gap.sort((a, b) => a - b)[Math.floor(gap.length / 2)]} 年`);
  console.log('→ 含义：最好的那一年总是出现在它刚被市场发现的头几年，而不是它成熟之后');
}

main().catch(e => { console.error(e); process.exit(1); });
