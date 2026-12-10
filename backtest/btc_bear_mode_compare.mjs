// 走熊之后的三种处理：满仓 / 空仓 / 做空
const FEE=0.0005,FUND=0.0001;
const CASH={2014:0.03,2015:0.05,2016:0.32,2017:0.93,2018:1.94,2019:2.06,2020:0.35,2021:0.05,2022:1.50,2023:5.05,2024:5.20,2025:4.30,2026:3.80};
async function load(){
  const p1=Math.floor(Date.parse('2014-01-01')/1000),p2=Math.floor(Date.now()/1000);
  const u=`https://query1.finance.yahoo.com/v8/finance/chart/BTC-USD?period1=${p1}&period2=${p2}&interval=1d`;
  const j=(await (await fetch(u,{headers:{'User-Agent':'Mozilla/5.0'}})).json()).chart.result[0],q=j.indicators.quote[0];
  const o=[];for(let i=0;i<j.timestamp.length;i++)if(q.close[i]!=null)o.push({d:new Date(j.timestamp[i]*1000).toISOString().slice(0,10),c:q.close[i]});
  return o;
}
const pc=(x,d=1)=>(x>=0?'+':'')+(x*100).toFixed(d)+'%';
const sma=(a,n)=>{const o=new Float64Array(a.length).fill(NaN);let s=0;for(let i=0;i<a.length;i++){s+=a[i];if(i>=n)s-=a[i-n];if(i>=n-1)o[i]=s/n;}return o;};
const sdfn=(a,n)=>{const o=new Float64Array(a.length).fill(NaN);for(let i=n-1;i<a.length;i++){let s=0;for(let k=i-n+1;k<=i;k++)s+=a[k];const m=s/n;let v=0;for(let k=i-n+1;k<=i;k++)v+=(a[k]-m)**2;o[i]=Math.sqrt(v/n);}return o;};

(async()=>{
  const all=await load(),px=all.map(b=>b.c),dt=all.map(b=>b.d),n=px.length,S50=sma(px,50);
  const rets=new Float64Array(n);for(let i=1;i<n;i++)rets[i]=px[i]/px[i-1]-1;
  const rv0=sdfn(rets,20),rv=new Float64Array(n);for(let i=0;i<n;i++)rv[i]=rv0[i]*Math.sqrt(365);
  const yr=i=>dt[i].slice(0,4);
  console.log(`样本 ${(n/365.25).toFixed(1)} 年 ${dt[0]} → ${dt.at(-1)}\n`);

  function build(mode,sw=0,cash=false){
    const pos=new Float64Array(n);let w=0;
    for(let i=21;i<n;i++){
      if((i-21)%7===0)w=Math.max(0,Math.min(1.5,0.45/(rv[i-1]||1)));
      const up=px[i-1]>S50[i-1];
      pos[i]=mode==='raw'?1:mode==='hold'?w:mode==='flat'?(up?w:0):(up?w:-w*sw);
    }
    const r=new Float64Array(n);let pp=0;
    for(let i=1;i<n;i++){
      let x=pos[i]*(px[i]/px[i-1]-1)-Math.abs(pos[i]-pp)*FEE;
      if(pos[i])x-=Math.abs(pos[i])*FUND;
      if(cash&&pos[i]===0)x+=(CASH[yr(i)]||0)/100/365;
      pp=pos[i];r[i]=x;
    }
    return{pos,r};
  }
  function stats(r){
    let eq=1,pk=1,mdd=0,s=0,s2=0,c=0,at='';
    for(let i=1;i<n;i++){eq*=1+r[i];if(eq>pk)pk=eq;const d=eq/pk-1;if(d<mdd){mdd=d;at=dt[i];}s+=r[i];s2+=r[i]**2;c++;}
    const mu=s/c,v=Math.sqrt(Math.max(s2/c-mu*mu,0))*Math.sqrt(365),y=(n-1)/365.25;
    return{cagr:eq>0?eq**(1/y)-1:-1,vol:v,sh:v>0?mu*365/v:0,mdd,at};
  }
  const yrR=(r,y)=>{let s=0;for(let i=1;i<n;i++)if(yr(i)===y)s+=Math.log(1+r[i]);return Math.expm1(s);};

  const M={'满仓持有':build('hold'),'走熊空仓':build('flat'),'空仓+收息':build('flat',0,true),
    '熊市做空0.3':build('short',0.3),'熊市做空0.5':build('short',0.5),'熊市做空1.0':build('short',1.0),
    '买入持有':build('raw')};
  console.log('【1】三种熊市处理方式对比（MA50 之上同样满仓，之下：继续持有/空仓/做空）');
  console.log('方案'.padEnd(14)+'年化'.padStart(10)+'Sharpe'.padStart(9)+'波动'.padStart(8)+'回撤'.padStart(8)+'最大回撤日'.padStart(14)+'2018'.padStart(9)+'2022'.padStart(9)+'2026'.padStart(9));
  console.log('-'.repeat(92));
  for(const k in M){
    const st=stats(M[k].r);
    console.log(k.padEnd(14)+pc(st.cagr).padStart(10)+st.sh.toFixed(2).padStart(9)+pc(st.vol,0).padStart(8)
      +pc(st.mdd,0).padStart(8)+(''+st.at).padStart(14)+pc(yrR(M[k].r,'2018')).padStart(9)
      +pc(yrR(M[k].r,'2022')).padStart(9)+pc(yrR(M[k].r,'2026')).padStart(9));
  }

  const flatPos=M['走熊空仓'].pos;
  console.log('\n【2】空仓日的真相：那些天市场涨还是跌（若满仓会怎样）');
  console.log('年份'.padEnd(8)+'空仓天数'.padStart(10)+'占比'.padStart(8)+'空仓期BTC累计'.padStart(15)+'评价'.padStart(10));
  console.log('-'.repeat(52));
  const byY={};
  for(let i=1;i<n;i++){const y=yr(i);byY[y]=byY[y]||{d:0,f:0,m:0};byY[y].d++;if(flatPos[i]===0){byY[y].f++;byY[y].m+=Math.log(px[i]/px[i-1]);}}
  let tfm=0,tfd=0;
  for(const y of Object.keys(byY).sort()){
    const b=byY[y];if(!b.f)continue;tfm+=b.m;tfd+=b.f;
    const v=Math.expm1(b.m),tag=Math.abs(v)<0.05?'走平':(v<0?'躲对了':'躲错了');
    console.log(y.padEnd(8)+String(b.f).padStart(10)+((b.f/b.d*100).toFixed(0)+'%').padStart(8)+pc(v,0).padStart(15)+tag.padStart(10));
  }
  console.log('-'.repeat(52));
  console.log(`合计空仓 ${tfd} 天（${(tfd/(n-1)*100).toFixed(0)}%），期间 BTC 累计 ${pc(Math.expm1(tfm),0)}`);

  console.log('\n【3】再入场的代价：每次从空仓回到多头，你是从哪儿买回来的');
  const eps=[];let st=-1;
  for(let i=22;i<n;i++){const f=flatPos[i]===0;if(f&&st<0)st=i;if(!f&&st>0){eps.push([st,i-1]);st=-1;}}
  const rows=[];
  for(const [a,b] of eps){
    let lo=Infinity,li=a;for(let i=a;i<=b;i++)if(px[i]<lo){lo=px[i];li=i;}
    const e=b+1;
    rows.push({days:b-a+1,lo:dt[li],entry:dt[e],above:px[e]/lo-1,
      f20:e+20<n?px[e+20]/px[e]-1:null,f60:e+60<n?px[e+60]/px[e]-1:null});
  }
  const big=rows.filter(x=>x.days>=20).sort((a,b)=>b.above-a.above);
  console.log(`  空仓超过 20 天的段落 ${big.length} 次，买回价比期间最低点平均高 ${pc(big.reduce((s,x)=>s+x.above,0)/big.length,0)}`);
  console.log('    空仓结束日'.padEnd(14)+'空仓天数'.padStart(9)+'比底部高'.padStart(10)+'买回后20天'.padStart(12)+'买回后60天'.padStart(12));
  for(const x of big.slice(0,6)){
    console.log('    '+x.entry.padEnd(14)+String(x.days).padStart(9)+pc(x.above,0).padStart(10)
      +(x.f20!=null?pc(x.f20,0):'—').padStart(12)+(x.f60!=null?pc(x.f60,0):'—').padStart(12));
  }
  const g20=big.filter(x=>x.f20!=null),g60=big.filter(x=>x.f60!=null);
  console.log(`  再入场后 20 天平均 ${pc(g20.reduce((s,x)=>s+x.f20,0)/g20.length)}，60 天平均 ${pc(g60.reduce((s,x)=>s+x.f60,0)/g60.length)}`);

  console.log('\n【4】空仓 vs 做空：分年谁赢');
  console.log('年份'.padEnd(8)+'满仓'.padStart(10)+'空仓'.padStart(10)+'空仓+息'.padStart(10)+'空0.5'.padStart(10)+'空1.0'.padStart(10)+'  胜者');
  console.log('-'.repeat(72));
  for(const y of Object.keys(byY).sort()){
    const a=yrR(M['满仓持有'].r,y),b=yrR(M['走熊空仓'].r,y),c=yrR(M['空仓+收息'].r,y),
          d=yrR(M['熊市做空0.5'].r,y),e=yrR(M['熊市做空1.0'].r,y);
    const w=Math.max(a,b,c,d,e);
    const who=(w===b||w===c)&&w>d?'空仓':(w===d?'空0.5':(w===e?'空1.0':'满仓'));
    console.log(y.padEnd(8)+pc(a,0).padStart(10)+pc(b,0).padStart(10)+pc(c,0).padStart(10)+pc(d,0).padStart(10)+pc(e,0).padStart(10)+'  '+who);
  }

  // 近3年窗口
  console.log('\n【5】分窗口（近5/3/2年）');
  const win=[['近5年','2021-12-01'],['近3年','2023-12-01'],['近2年','2024-12-01']];
  console.log('方案'.padEnd(14)+win.map(w=>w[0].padStart(10)).join(''));
  console.log('-'.repeat(44));
  for(const k in M){
    const line=win.map(([_,d])=>{
      const i0=Math.max(1,dt.findIndex(x=>x>=d));
      let eq=1;for(let i=i0;i<n;i++)eq*=1+M[k].r[i];
      return pc(eq**(365.25/(n-i0))-1).padStart(10);
    }).join('');
    console.log(k.padEnd(14)+line);
  }
})().catch(e=>{console.error(e);process.exit(1);});
