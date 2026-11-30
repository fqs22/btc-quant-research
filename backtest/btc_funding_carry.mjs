// 资金费套利（现货多 + 永续空）：币安 BTCUSDT 全历史资金费
const pc = (x, d = 1) => (x >= 0 ? '+' : '') + (x * 100).toFixed(d) + '%';

async function fetchAll() {
  let start = Date.parse('2020-01-01'), out = [];
  while (start < Date.now()) {
    const u = `https://fapi.binance.com/fapi/v1/fundingRate?symbol=BTCUSDT&startTime=${start}&limit=1000`;
    const d = await (await fetch(u, { signal: AbortSignal.timeout(15000) })).json();
    if (!Array.isArray(d) || !d.length) break;
    out.push(...d);
    const last = d.at(-1).fundingTime;
    if (last <= start) break;
    start = last + 1;
    if (d.length < 1000) break;
  }
  return out;
}

(async () => {
  const raw = await fetchAll();
  const rows = raw.map(x => ({
    t: x.fundingTime,
    d: new Date(x.fundingTime).toISOString().slice(0, 10),
    y: new Date(x.fundingTime).getUTCFullYear(),
    r: +x.fundingRate,
  })).sort((a, b) => a.t - b.t);

  console.log(`资金费样本：${rows[0].d} → ${rows.at(-1).d}，共 ${rows.length} 条（每 8 小时一条）`);
  const avg = rows.reduce((a, x) => a + x.r, 0) / rows.length;
  const pos = rows.filter(x => x.r > 0).length / rows.length;
  console.log(`平均费率 ${(avg * 100).toFixed(4)}%/8h  年化 ${(avg * 3 * 365 * 100).toFixed(2)}%  正值占比 ${(pos * 100).toFixed(1)}%`);

  console.log('\n【逐年】做多现货 + 做空永续，收到的资金费（未扣手续费）\n');
  console.log('年份'.padEnd(8) + '年化收益'.padStart(11) + '正值占比'.padStart(11) + '最高单次'.padStart(11) + '最低单次'.padStart(11));
  console.log('-'.repeat(54));
  const byY = {};
  for (const x of rows) (byY[x.y] ||= []).push(x.r);
  let allPos = 0;
  for (const y of Object.keys(byY).sort()) {
    const a = byY[y];
    const ann = a.reduce((s, v) => s + v, 0) * 100;
    const p = a.filter(v => v > 0).length / a.length;
    allPos += a.filter(v => v > 0).length;
    console.log(y.padEnd(8) + pc(ann / 100, 1).padStart(11) + (p * 100).toFixed(0).padStart(10) + '%'
      + (Math.max(...a) * 100).toFixed(3).padStart(10) + '%' + (Math.min(...a) * 100).toFixed(3).padStart(10) + '%');
  }

  // 扣成本后的净收益：每 8h 调仓一次，双边 0.02%（现货+永续各 0.01% 吃单），或按日调仓
  const years = (rows.at(-1).t - rows[0].t) / (365.25 * 86400e3);
  const gross = rows.reduce((s, x) => s + x.r, 0);
  console.log('\n【全期汇总】');
  console.log(`  毛收益（累计资金费）      ${pc(gross)}  年化 ${pc(gross / years)}`);
  console.log(`  净收益（扣 0.02%/次双边）${pc(gross - rows.length * 0.0002)}  年化 ${pc((gross - rows.length * 0.0002) / years)}`);
  console.log(`  若按周调仓 0.04%/次      年化 ${pc((gross - (years * 52) * 0.0004) / years)}`);

  // 连续负值区间（尾部风险）
  let neg = 0, worstNeg = 0, cur = 0;
  for (const x of rows) { if (x.r < 0) { neg++; cur += x.r; if (cur < worstNeg) worstNeg = cur; } else cur = 0; }
  console.log(`\n  负费率天数占比 ${(neg / rows.length * 100).toFixed(1)}%`);
  console.log(`  最长的连续亏损累计 -${Math.abs(worstNeg * 100).toFixed(2)}%`);
  const top = [...rows].sort((a, b) => a.r - b.r).slice(0, 3);
  console.log(`  单次最负费率：${top.map(x => `${x.d} ${(x.r * 100).toFixed(3)}%`).join('  ')}`);
})().catch(e => { console.error(e.message); process.exit(1); });
