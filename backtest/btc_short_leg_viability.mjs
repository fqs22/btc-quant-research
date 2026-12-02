// 多1倍/空0.5倍 策略可行性验证
// 核心问题：空头腿是真收益，还是 2022 的一次性礼物？
import{inflateRawSync}from'node:zlib';
const FEE=0.0005,FUND=0.0001;
async function load(){
  const p1=Math.floor(Date.parse('2014-01-01')/1000),p2=Math.floor(Date.now()/1000);
  const u=`https://query1.finance.yahoo.com/v8/finance/chart/BTC-USD?period1=${p1}&period2=${p2}&interval=1d`;
  const j=(await (await fetch(u,{headers:{'User-Agent':'Mozilla/5.0'}})).json()).chart.result[0],q=j.indicators.quote[0];
  const o=[];for(let i=0;i<j.timestamp.length;i++)if(q.close[i]!=null)o.push({d:new Date(j.timestamp[i]*1000).toISOString().slice(0,10),c:q.close[i]});
  return o;
}
// 资金费：币安公开归档 CSV（API 在部分地区被屏蔽）
function unzipFirst(buf){
  let e=-1;for(let i=buf.length-22;i>=0;i--){if(buf.readUInt32LE(i)===0x06054b50){e=i;break;}}
  if(e<0)throw new Error('no eocd');
  const cd=buf.readUInt32LE(e+16);
  if(buf.readUInt32LE(cd)!==0x02014b50)throw new Error('bad cd');
  const method=buf.readUInt16LE(cd+10),csize=buf.readUInt32LE(cd+20),lho=buf.readUInt32LE(cd+42);
  const start=lho+30+buf.readUInt16LE(lho+26)+buf.readUInt16LE(lho+28);
  const d=buf.subarray(start,start+csize);
  return method===0?d:inflateRawSync(d);
}
async function funding(){
  const recs=new Map(),months=[];
  for(let y=2020;y<=2026;y++)for(let m=1;m<=12;m++){if(y===2026&&m>11)break;months.push(`${y}-${String(m).padStart(2,'0')}`);}
  for(let i=0;i<months.length;i+=8){
    await Promise.all(months.slice(i,i+8).map(async mo=>{
      const u=`https://data.binance.vision/data/futures/um/monthly/fundingRate/BTCUSDT/BTCUSDT-fundingRate-${mo}.zip`;
      try{
        const r=await fetch(u);if(!r.ok)return;
        const txt=unzipFirst(Buffer.from(await r.arrayBuffer())).toString();
        for(const ln of txt.split('\n')){
          const p=ln.trim().split(',');
          if(p.length<2||!p[0]||isNaN(+p[0])||isNaN(+p.at(-1)))continue;
          recs.set(+p[0],+p.at(-1));
        }
      }catch(e){}
    }));
  }
  return [...recs].map(([t,r])=>({t,r}));
}
const pc=(x,d=1)=>(x>=0?'+':'')+(x*100).toFixed(d)+'%';
const sma=(a,n)=>{const o=new Float64Array(a.length).fill(NaN);let s=0;for(let i=0;i<a.length;i++){s+=a[i];if(i>=n)s-=a[i-n];if(i>=n-1)o[i]=s/n;}return o;};
const sdfn=(a,n)=>{const o=new Float64Array(a.length).fill(NaN);for(let i=n-1;i<a.length;i++){let s=0;for(let k=i-n+1;k<=i;k++)s+=a[k];const m=s/n;let v=0;for(let k=i-n+1;k<=i;k++)v+=(a[k]-m)**2;o[i]=Math.sqrt(v/n);}return o;};
function dr(px,pos){const n=px.length,r=new Float64Array(n);let pp=0;
  for(let i=1;i<n;i++){let x=pos[i]*(px[i]/px[i-1]-1)-Math.abs(pos[i]-pp)*FEE;if(pos[i])x-=Math.abs(pos[i])*FUND;pp=pos[i];r[i]=x;}return r;}
function stat(px,pos){const r=dr(px,pos),n=r.length;let eq=1,pk=1,mdd=0,s=0,s2=0,c=0;
  for(let i=1;i<n;i++){eq*=1+r[i];if(eq>pk)pk=eq;const d=eq/pk-1;if(d<mdd)mdd=d;if(eq<=1e-3){eq=0;break;}s+=r[i];s2+=r[i]**2;c++;}
  const mu=s/c,v=Math.sqrt(Math.max(s2/c-mu*mu,0))*Math.sqrt(365),y=(n-1)/365.25,cg=eq>0?eq**(1/y)-1:-1;
  return{eq,cagr:cg,vol:v,sh:v>0?mu*365/v:0,mdd,cal:mdd<0?cg/Math.abs(mdd):0};}

(async()=>{
  const all=await load(),px=all.map(b=>b.c),dt=all.map(b=>b.d),n=px.length;
  const S50=sma(px,50);
  const rets=new Float64Array(n);for(let i=1;i<n;i++)rets[i]=px[i]/px[i-1]-1;
  const rv0=sdfn(rets,20),rv=new Float64Array(n);for(let i=0;i<n;i++)rv[i]=rv0[i]*Math.sqrt(365);
  const vtAt=i=>Math.max(0,Math.min(1.5,0.45/(rv[i-1]||1)));
  const yr=i=>dt[i].slice(0,4);

  // 双腿构建：区分多头腿与空头腿
  function legs(lw,sw){
    const pl=new Float64Array(n),ps=new Float64Array(n);let w=0;
    for(let i=21;i<n;i++){
      if((i-21)%7===0)w=vtAt(i);
      if(px[i-1]>S50[i-1])pl[i]=w*lw;else ps[i]=-w*sw;
    }
    const pos=new Float64Array(n);for(let i=0;i<n;i++)pos[i]=pl[i]+ps[i];
    return{pl,ps,pos};
  }

  console.log(`样本 ${(n/365.25).toFixed(1)} 年  ${dt[0]} → ${dt.at(-1)}  BTC ${pc(px.at(-1)/px[0]-1,0)}\n`);

  // ══ 1. 逐年拆解：多头腿 vs 空头腿 ══
  const base=legs(1,0.5);
  console.log('【1】逐年拆解：钱到底是哪条腿赚的（对数收益贡献，未计费用）');
  console.log('年份'.padEnd(8)+'多头腿'.padStart(11)+'空头腿'.padStart(11)+'合计'.padStart(11)+'空头占比'.padStart(10));
  console.log('-'.repeat(52));
  const byY={};
  for(let i=1;i<n;i++){
    const y=yr(i),lr=Math.log(px[i]/px[i-1]);
    byY[y]=byY[y]||{l:0,s:0,days:0,sdays:0};
    byY[y].l+=base.pl[i]*lr;byY[y].s+=base.ps[i]*lr;byY[y].days++;
    if(base.ps[i]!==0)byY[y].sdays++;
  }
  let totL=0,totS=0;
  for(const y of Object.keys(byY).sort()){
    const b=byY[y],t=b.l+b.s;totL+=b.l;totS+=b.s;
    console.log(y.padEnd(8)+pc(b.l).padStart(11)+pc(b.s).padStart(11)+pc(t).padStart(11)
      +(t!==0?(b.s/Math.abs(t)*100).toFixed(0)+'%':'—').padStart(10)
      +(b.sdays>0?`  空仓${(b.sdays/b.days*100).toFixed(0)}%`:''));
  }
  console.log('-'.repeat(52));
  console.log('合计'.padEnd(8)+pc(totL).padStart(11)+pc(totS).padStart(11)+pc(totL+totS).padStart(11));
  const s2022=byY['2022']?.s||0;
  console.log(`\n  空头腿 12 年总贡献 ${pc(totS)}，占多头腿的 ${(totS/totL*100).toFixed(1)}%`);
  console.log(`  其中 2022 一年贡献 ${pc(s2022)} = 空头腿全部收益的 ${(s2022/totS*100).toFixed(0)}%`);
  const posY=Object.keys(byY).filter(y=>byY[y].s>0).length,negY=Object.keys(byY).filter(y=>byY[y].s<0).length;
  console.log(`  空头腿赚钱的年份 ${posY} 个，亏钱的年份 ${negY} 个`);

  // ══ 2. 空头权重扫描：0.5 是高原还是尖峰 ══
  console.log('\n【2】空头权重扫描（多头固定 1 倍，每次只改空头权重）');
  console.log('空头权重'.padEnd(10)+'年化'.padStart(10)+'Sharpe'.padStart(9)+'波动'.padStart(8)+'回撤'.padStart(8)+'近5年'.padStart(9)+'近3年'.padStart(9)+'近2年'.padStart(9)+'2022'.padStart(9));
  console.log('-'.repeat(80));
  const i5=dt.findIndex(x=>x>='2021-12-01'),i3=dt.findIndex(x=>x>='2023-12-01'),i2=dt.findIndex(x=>x>='2024-12-01');
  const sweep=[];
  for(let sw=0;sw<=1.001;sw+=0.1){
    const {pos}=legs(1,sw),r=stat(px,pos);
    const s5=stat(px.slice(i5),pos.slice(i5)),s3=stat(px.slice(i3),pos.slice(i3)),s2=stat(px.slice(i2),pos.slice(i2));
    sweep.push({sw,r,s5,s3,s2});
    console.log(sw.toFixed(1).padEnd(10)+pc(r.cagr).padStart(10)+r.sh.toFixed(2).padStart(9)+pc(r.vol,0).padStart(8)
      +pc(r.mdd,0).padStart(8)+pc(s5.cagr).padStart(9)+pc(s3.cagr).padStart(9)+pc(s2.cagr).padStart(9)+pc(byY2022(legs(1,sw).pos)).padStart(9));
  }
  function byY2022(pos){let s=0;for(let i=1;i<n;i++)if(yr(i)==='2022')s+=pos[i]*Math.log(px[i]/px[i-1]);return s;}

  // ══ 3. 空仓 vs 降杠杆：同样降低风险，哪个划算 ══
  console.log('\n【3】关键对比：空 0.5 倍 vs 单纯把多头降到 0.75 倍');
  console.log('方案'.padEnd(26)+'年化'.padStart(10)+'Sharpe'.padStart(9)+'波动'.padStart(8)+'回撤'.padStart(8)+'近2年'.padStart(9)+'2022'.padStart(9)+'2017'.padStart(9));
  console.log('-'.repeat(88));
  const cmp=[['纯多头 1.0 倍（基准）',1,0],['多1/空0.5（原方案）',1,0.5],['纯多头 0.75 倍',0.75,0],['纯多头 0.5 倍',0.5,0],['多0.5/空0.5（对称）',0.5,0.5]];
  for(const [nm,lw,sw] of cmp){
    const {pos}=legs(lw,sw),r=stat(px,pos),s2=stat(px.slice(i2),pos.slice(i2));
    console.log(nm.padEnd(26)+pc(r.cagr).padStart(10)+r.sh.toFixed(2).padStart(9)+pc(r.vol,0).padStart(8)+pc(r.mdd,0).padStart(8)
      +pc(s2.cagr).padStart(9)+pc(byY2022(pos)).padStart(9)+pc(byYear(pos,'2017')).padStart(9));
  }
  function byYear(pos,y){let s=0;for(let i=1;i<n;i++)if(yr(i)===y)s+=pos[i]*Math.log(px[i]/px[i-1]);return s;}

  // ══ 4. 空头区段统计 ══
  console.log('\n【4】空头持仓区段（MA50 连续下方为一段）');
  const segs=[];let st=-1;
  for(let i=22;i<n;i++){
    const sh=base.ps[i]!==0;
    if(sh&&st<0)st=i;
    if(!sh&&st>0){segs.push([st,i-1]);st=-1;}
  }
  if(st>0)segs.push([st,n-1]);
  let win=0,pl2=0;
  const segR=segs.map(([a,b])=>{let s=0;for(let i=a;i<=b;i++)s+=base.ps[i]*Math.log(px[i]/px[i-1]);return{days:b-a+1,r:s};});
  segR.forEach(x=>{if(x.r>0)win++;pl2+=x.r;});
  segR.sort((a,b)=>a.r-b.r);
  console.log(`  共 ${segs.length} 段，赚钱 ${win} 段（胜率 ${(win/segs.length*100).toFixed(0)}%），平均持有 ${(segR.reduce((a,b)=>a+b.days,0)/segs.length).toFixed(0)} 天`);
  console.log(`  最赚的 3 段：${segR.slice(-3).reverse().map(x=>`${pc(x.r)}(${x.days}天)`).join('  ')}`);
  console.log(`  最亏的 3 段：${segR.slice(0,3).map(x=>`${pc(x.r)}(${x.days}天)`).join('  ')}`);
  const top3=segR.slice(-3).reduce((a,b)=>a+b.r,0);
  console.log(`  最赚的 3 段合计 ${pc(top3)} = 空头腿全部收益的 ${(top3/pl2*100).toFixed(0)}%`);
  console.log(`  去掉最赚的 3 段后，空头腿合计 ${pc(pl2-top3)}`);

  // ══ 5. 资金费：空头真实是收还是付 ══
  let dailyF=null;
  try{
    const fr=await funding();
    if(fr.length){
      const byDate={};for(const x of fr){const d=new Date(x.t).toISOString().slice(0,10);(byDate[d]=byDate[d]||[]).push(x.r);}
      const daily={};for(const d in byDate)daily[d]=byDate[d].reduce((a,b)=>a+b,0);
      dailyF=daily;
      let sSum=0,sDays=0,lSum=0,lDays=0,negInShort=0;
      for(let i=1;i<n;i++){
        const f=daily[dt[i]];if(f==null)continue;
        if(base.ps[i]!==0){sSum+=-base.ps[i]*f;sDays++;if(f<0)negInShort++;}
        else if(base.pl[i]!==0){lSum+=base.pl[i]*-(f);lDays++;}
      }
      console.log('\n【5】资金费的真实方向（币安 BTCUSDT 归档，2020 起）');
      console.log(`  空头持仓 ${sDays} 天，资金费净 ${pc(sSum)}（正=空头收到钱），日均 ${(sSum/sDays*100).toFixed(4)}%`);
      console.log(`  其中费率为负（空头要付钱）的天数 ${negInShort} 天 = ${(negInShort/sDays*100).toFixed(0)}%`);
      console.log(`  多头持仓 ${lDays} 天，资金费净 ${pc(lSum)}（负=多头付出），年化 ≈ ${pc(lSum/(lDays/365))}`);
      console.log(`  回测假设每边都付 0.01%/日：空头 ${sDays} 天 = ${pc(-0.0001*sDays)}，实际 ${pc(sSum)}`);
      console.log(`  差额 ${pc(sSum+0.0001*sDays)} —— 回测对空头偏${sSum+0.0001*sDays>0?'保守':'乐观'}`);
    }
  }catch(e){console.log('\n【5】资金费数据获取失败：'+e.message);}

  // ══ 7. 真实资金费口径重算（2020 起） ══
  if(dailyF){
    const i20=dt.findIndex(x=>x>='2020-01-01');
    function statX(pos,f,i0){
      const m=px.length,r=new Float64Array(m);let pp=0;
      for(let i=1;i<m;i++){let x=pos[i]*(px[i]/px[i-1]-1)-Math.abs(pos[i]-pp)*FEE+(f[i]||0);pp=pos[i];r[i]=x;}
      let eq=1,pk=1,mdd=0,s=0,s2=0,c=0;
      for(let i=Math.max(1,i0);i<m;i++){eq*=1+r[i];if(eq>pk)pk=eq;const d=eq/pk-1;if(d<mdd)mdd=d;s+=r[i];s2+=r[i]*r[i];c++;}
      const mu=s/c,v=Math.sqrt(Math.max(s2/c-mu*mu,0))*Math.sqrt(365),y=(m-i0)/365.25;
      return{cagr:eq>0?eq**(1/y)-1:-1,sh:v>0?mu*365/v:0,mdd};
    }
    console.log('\n【7】换成真实资金费（2020 起 6.9 年）：现货多头 vs 永续多头');
    console.log('方案'.padEnd(30)+'旧假设年化'.padStart(12)+'真实年化'.padStart(11)+'差额'.padStart(10)+'Sharpe'.padStart(9)+'回撤'.padStart(8));
    console.log('-'.repeat(82));
    for(const [nm,lw,sw,lp,sp] of [['纯多头（现货，零资金费）',1,0,false,false],['纯多头（永续，实付）',1,0,true,false],['多1空0.5（多现货/空永续）',1,0.5,false,true],['多1空0.5（双永续）',1,0.5,true,true]]){
      const {pl,ps,pos}=legs(lw,sw),f=new Float64Array(n);
      for(let i=i20;i<n;i++){
        const rate=dailyF[dt[i]];if(rate==null)continue;
        if(lp&&pl[i])f[i]+=pl[i]*(-rate);
        if(sp&&ps[i])f[i]+=ps[i]*(-rate);
      }
      const old=stat(px.slice(i20),pos.slice(i20)),nw=statX(pos,f,i20);
      console.log(nm.padEnd(30)+pc(old.cagr).padStart(12)+pc(nw.cagr).padStart(11)+pc(nw.cagr-old.cagr).padStart(10)+nw.sh.toFixed(2).padStart(9)+pc(nw.mdd,0).padStart(8));
    }
    console.log('  旧假设 = 任何持仓都付 0.01%/日（3.65%/年）');
  }

  // ══ 6. 最差路径 ══
  console.log('\n【6】最难拿住的时刻');
  const {pos:bp}=legs(1,0.5);
  const r=dr(px,bp);
  let worst=0,worstEnd=0,run=0;
  for(let i=1;i<n;i++){run=run*(1+r[i])+r[i];if(run<worst){worst=run;worstEnd=i;}if(r[i]>0&&run<0)run=0;}
  console.log(`  最长连亏段结束于 ${dt[worstEnd]}，累计 ${pc(worst)}`);
  const yrs={};for(let i=1;i<n;i++){const y=yr(i);yrs[y]=(yrs[y]||1)*(1+r[i]);}
  const bad=Object.entries(yrs).sort((a,b)=>a[1]-b[1])[0];
  console.log(`  最差年份 ${bad[0]}：${pc(bad[1]-1)}`);
  const best=Object.entries(yrs).sort((a,b)=>b[1]-a[1])[0];
  console.log(`  最好年份 ${best[0]}：${pc(best[1]-1)}`);
  const negYears=Object.values(yrs).filter(v=>v<1).length;
  console.log(`  12 年里亏钱的年份 ${negYears} 个`);

})().catch(e=>{console.error(e);process.exit(1);});
