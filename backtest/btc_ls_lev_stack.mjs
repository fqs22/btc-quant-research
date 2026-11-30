// 做空 / 杠杆网格 / 策略叠加 全面对比
// 注意：资金费按 |仓位| 计费（对空头偏保守，实际空头常收到资金费）
const FEE=0.0005,FUND=0.0001;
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
const ext=(a,n,f)=>{const o=new Float64Array(a.length).fill(NaN);for(let i=n-1;i<a.length;i++){let m=f==='max'?-1/0:1/0;for(let k=i-n+1;k<=i;k++){if(f==='max'&&a[k]>m)m=a[k];if(f==='min'&&a[k]<m)m=a[k];}o[i]=m;}return o;};
function dr(px,pos){const n=px.length,r=new Float64Array(n);let pp=0;
  for(let i=1;i<n;i++){let x=pos[i]*(px[i]/px[i-1]-1)-Math.abs(pos[i]-pp)*FEE;if(pos[i])x-=Math.abs(pos[i])*FUND;pp=pos[i];r[i]=x;}return r;}
function stat(px,pos){const r=dr(px,pos),n=r.length;let eq=1,pk=1,mdd=0,s=0,s2=0,c=0;
  for(let i=1;i<n;i++){eq*=1+r[i];if(eq>pk)pk=eq;const d=eq/pk-1;if(d<mdd)mdd=d;if(eq<=1e-3){eq=0;break;}s+=r[i];s2+=r[i]**2;c++;}
  const mu=s/c,v=Math.sqrt(Math.max(s2/c-mu*mu,0))*Math.sqrt(365),y=(n-1)/365.25,cg=eq>0?eq**(1/y)-1:-1;
  return{eq,cagr:cg,vol:v,sh:v>0?mu*365/v:0,mdd,cal:mdd<0?cg/Math.abs(mdd):0};}
function shP(px,pos,real,it=250){const n=px.length,r=new Float64Array(n);for(let i=1;i<n;i++)r[i]=px[i]/px[i-1]-1;
  let b=0;for(let k=0;k<it;k++){const off=1+Math.floor(Math.random()*(n-1));let s=0,s2=0,c=0;
    for(let i=1;i<n;i++){const x=pos[(i+off)%n]*r[i];s+=x;s2+=x*x;c++;}
    const mu=s/c,v=Math.sqrt(Math.max(s2/c-mu*mu,0))*Math.sqrt(365);if(v>0&&mu*365/v>=real)b++;}return b/it;}

(async()=>{
  const all=await load(),px=all.map(b=>b.c),n=px.length,dates=all.map(b=>b.d);
  const S20=sma(px,20),S50=sma(px,50),S100=sma(px,100),S200=sma(px,200);
  const rets=new Float64Array(n);for(let i=1;i<n;i++)rets[i]=px[i]/px[i-1]-1;
  const v0=sdfn(rets,20),rv=new Float64Array(n);for(let i=0;i<n;i++)rv[i]=v0[i]*Math.sqrt(365);
  const mx20=ext(px,20,'max'),mn10=ext(px,10,'min'),mx55=ext(px,55,'max'),mn20=ext(px,20,'min');
  const P=()=>new Float64Array(n);
  const i3=dates.findIndex(x=>x>='2023-11-29'),i2=dates.findIndex(x=>x>='2024-11-29');
  const vtAt=i=>Math.max(0,Math.min(1.5,0.45/(rv[i-1]||1)));

  // 信号：返回 -1/0/+1（多空）或 0/1（只多）
  const sigMA=(m,ls)=>{const p=P();for(let i=1;i<n;i++){const a=px[i-1]>m[i-1];p[i]=a?1:(ls?-1:0);}return p;};
  const sigENS=(ls)=>{const a=sigMA(S20,ls),b=sigMA(S50,ls),c=sigMA(S100,ls),d=sigMA(S200,ls),p=P();
    for(let i=0;i<n;i++)p[i]=(a[i]+b[i]+c[i]+d[i])/4;return p;};
  const sigDON=(ls)=>{const p=P();let st=0;for(let i=21;i<n;i++){
    if(st<=0&&px[i-1]>=mx20[i-1])st=1;else if(st>0&&px[i-1]<=mn10[i-1])st=0;
    if(ls){if(st>=0&&px[i-1]<=mn20[i-1])st=-1;else if(st<0&&px[i-1]>=mx55[i-1])st=0;}
    p[i]=st;}return p;};
  const sigTS=(ls)=>{const p=P();for(let i=31;i<n;i++){const r=px[i-1]/px[i-31]-1;p[i]=r>0?1:(ls?-1:0);}return p;};

  const L=[];const add=(nm,f)=>L.push({nm,f});
  add('买入不动',()=>{const p=P();for(let i=1;i<n;i++)p[i]=1;return p;});
  // —— 组1：只多 vs 多空 ——
  add('MA50 只多 1x',()=>sigMA(S50,false));
  add('MA50 多空 1x',()=>sigMA(S50,true));
  add('MA200 只多 1x',()=>sigMA(S200,false));
  add('MA200 多空 1x',()=>sigMA(S200,true));
  add('唐奇安20/10 只多',()=>sigDON(false));
  add('唐奇安20/10 多空',()=>sigDON(true));
  add('TSMOM30 只多',()=>sigTS(false));
  add('TSMOM30 多空',()=>sigTS(true));
  // —— 组2：叠加波动率目标 ——
  add('MA50 只多 +波动率',()=>{const b=sigMA(S50,false),p=P();let w=0;
    for(let i=21;i<n;i++){if((i-21)%7===0)w=vtAt(i);p[i]=b[i]*w;}return p;});
  add('MA50 多空 +波动率',()=>{const b=sigMA(S50,true),p=P();let w=0;
    for(let i=21;i<n;i++){if((i-21)%7===0)w=vtAt(i);p[i]=b[i]*w;}return p;});
  add('MA50 多1倍/空0.5倍 +波动率',()=>{const b=sigMA(S50,true),p=P();let w=0;
    for(let i=21;i<n;i++){if((i-21)%7===0)w=vtAt(i);p[i]=b[i]>0?w:(b[i]<0?-0.5*w:0);}return p;});
  add('集成MA20/50/100/200 多空 +波动率',()=>{const b=sigENS(true),p=P();let w=0;
    for(let i=21;i<n;i++){if((i-21)%7===0)w=vtAt(i);p[i]=b[i]*w;}return p;});
  add('唐奇安 多空 +波动率',()=>{const b=sigDON(true),p=P();let w=0;
    for(let i=21;i<n;i++){if((i-21)%7===0)w=vtAt(i);p[i]=b[i]*w;}return p;});
  // —— 组3：杠杆网格（作用于 MA50 只多+波动率）——
  for(const k of[0.5,1,1.5,2,2.5]){
    add(`MA50+波动率 ×${k} 杠杆`,()=>{const b=sigMA(S50,false),p=P();let w=0;
      for(let i=21;i<n;i++){if((i-21)%7===0)w=vtAt(i);p[i]=b[i]*w*k;}return p;});
  }
  // —— 组4：多空 + 杠杆 ——
  for(const k of[0.5,1,1.5]){
    add(`MA50 多空+波动率 ×${k} 杠杆`,()=>{const b=sigMA(S50,true),p=P();let w=0;
      for(let i=21;i<n;i++){if((i-21)%7===0)w=vtAt(i);p[i]=b[i]*w*k;}return p;});
  }

  console.log(`样本 ${(n/365.25).toFixed(1)} 年，BTC ${pc(px.at(-1)/px[0]-1,0)}\n`);
  console.log('方案'.padEnd(32)+'年化'.padStart(10)+'Sharpe'.padStart(9)+'回撤'.padStart(9)+'Calmar'.padStart(8)+'后半段'.padStart(10)+'近3年'.padStart(9)+'近2年'.padStart(9)+'p值'.padStart(8));
  console.log('-'.repeat(104));
  const out=[];
  for(const st of L){
    const pos=st.f(),r=stat(px,pos);
    const h=Math.floor(n/2);
    const b=stat(px.slice(h),pos.slice(h)),c=stat(px.slice(i3),pos.slice(i3)),d2=stat(px.slice(i2),pos.slice(i2));
    const p=shP(px,pos,r.sh);
    out.push({nm:st.nm,...r,h2:b.cagr,r3:c.cagr,r2:d2.cagr,p});
    console.log(st.nm.padEnd(32)+pc(r.cagr).padStart(10)+r.sh.toFixed(2).padStart(9)+pc(r.mdd,0).padStart(9)
      +r.cal.toFixed(2).padStart(8)+pc(b.cagr).padStart(10)+pc(c.cagr).padStart(9)+pc(d2.cagr).padStart(9)+p.toFixed(3).padStart(8));
  }
  const ok=out.filter(x=>x.p<0.05&&x.h2>0&&x.r3>0).sort((a,b)=>b.sh-a.sh);
  console.log('\n【通过全部检验：p<0.05 且 后半段>0 且 近3年>0】按 Sharpe 排序');
  ok.forEach((x,k)=>console.log(`  ${k+1}. ${x.nm}  Sharpe ${x.sh.toFixed(2)}  年化 ${pc(x.cagr)}  回撤 ${pc(x.mdd,0)}  Calmar ${x.cal.toFixed(2)}  近2年 ${pc(x.r2)}`));
})().catch(e=>{console.error(e);process.exit(1);});
