// 15 个经典策略在 BTC 全历史上的表现 + 随机错位检验
const FEE=0.0005, FUND=0.0001, SYM='BTC-USD';
async function load(){
  const p1=Math.floor(Date.parse('2014-01-01')/1000),p2=Math.floor(Date.now()/1000);
  const u=`https://query1.finance.yahoo.com/v8/finance/chart/${SYM}?period1=${p1}&period2=${p2}&interval=1d`;
  const j=(await (await fetch(u,{headers:{'User-Agent':'Mozilla/5.0'}})).json()).chart.result[0],q=j.indicators.quote[0];
  const o=[];for(let i=0;i<j.timestamp.length;i++)if(q.close[i]!=null)o.push({d:new Date(j.timestamp[i]*1000).toISOString().slice(0,10),c:q.close[i]});
  return o;
}
const pc=(x,d=1)=>(x>=0?'+':'')+(x*100).toFixed(d)+'%';
function sma(a,n){const o=new Float64Array(a.length).fill(NaN);let s=0;for(let i=0;i<a.length;i++){s+=a[i];if(i>=n)s-=a[i-n];if(i>=n-1)o[i]=s/n;}return o;}
function ext(a,n,f){const o=new Float64Array(a.length).fill(NaN);for(let i=n-1;i<a.length;i++){let m=f==='max'?-1/0:1/0;for(let k=i-n+1;k<=i;k++){if(f==='max'&&a[k]>m)m=a[k];if(f==='min'&&a[k]<m)m=a[k];}o[i]=m;}return o;}
function sd(a,n){const o=new Float64Array(a.length).fill(NaN);for(let i=n-1;i<a.length;i++){let s=0;for(let k=i-n+1;k<=i;k++)s+=a[k];const m=s/n;let v=0;for(let k=i-n+1;k<=i;k++)v+=(a[k]-m)**2;o[i]=Math.sqrt(v/n);}return o;}
function rsi(a,n){const o=new Float64Array(a.length).fill(NaN);let g=0,l=0;for(let i=1;i<a.length;i++){const c=a[i]-a[i-1],u=Math.max(c,0),d=Math.max(-c,0);if(i<=n){g+=u/n;l+=d/n;if(i===n)o[i]=100-100/(1+g/(l||1e-9));}else{g=(g*(n-1)+u)/n;l=(l*(n-1)+d)/n;o[i]=100-100/(1+g/(l||1e-9));}}return o;}
function stat(px,pos,fund){
  const n=px.length;let eq=1,pk=1,mdd=0,s=0,s2=0,c=0,pp=0;const eqs=new Float64Array(n).fill(NaN);
  for(let i=1;i<n;i++){const r=px[i]/px[i-1]-1;let x=pos[i]*r-Math.abs(pos[i]-pp)*FEE;if(fund&&pos[i])x-=Math.abs(pos[i])*FUND;pp=pos[i];
    eq*=1+x;eqs[i]=eq;if(eq>pk)pk=eq;const dd=eq/pk-1;if(dd<mdd)mdd=dd;if(eq<=1e-3){eq=0;for(let k=i+1;k<n;k++)eqs[k]=0;break;}s+=x;s2+=x*x;c++;}
  const mu=s/c,vol=Math.sqrt(Math.max(s2/c-mu*mu,0))*Math.sqrt(365),sh=vol>0?mu*365/vol:0,y=(n-1)/365.25;
  return{eq,eqs,cagr:eq>0?eq**(1/y)-1:-1,vol,sh,mdd};
}
function shiftTest(px,pos,real,it=300){
  const n=px.length,r=new Float64Array(n);for(let i=1;i<n;i++)r[i]=px[i]/px[i-1]-1;
  let bet=0;for(let k=0;k<it;k++){const off=1+Math.floor(Math.random()*(n-1));let s=0,s2=0,c=0;
    for(let i=1;i<n;i++){const x=pos[(i+off)%n]*r[i];s+=x;s2+=x*x;c++;}
    const mu=s/c,vol=Math.sqrt(Math.max(s2/c-mu*mu,0))*Math.sqrt(365),sh=vol>0?mu*365/vol:0;if(sh>=real)bet++;}
  return bet/it;
}
(async()=>{
  const all=await load(),px=all.map(b=>b.c),n=px.length;
  console.log(`样本 ${all[0].d} → ${all.at(-1).d}，${(n/365.25).toFixed(1)} 年`);
  console.log(`BTC $${Math.round(px[0]).toLocaleString()} → $${Math.round(px.at(-1)).toLocaleString()}，${(px.at(-1)/px[0]).toFixed(1)}倍\n`);
  const S={s20:sma(px,20),s50:sma(px,50),s100:sma(px,100),s200:sma(px,200),s250:sma(px,250)};
  const v20=sd(px,20),r14=rsi(px,14),mx20=ext(px,20,'max'),mx55=ext(px,55,'max'),mn10=ext(px,10,'min'),mn20=ext(px,20,'min');
  const rets=new Float64Array(n);for(let i=1;i<n;i++)rets[i]=px[i]/px[i-1]-1;
  const rv20=new Float64Array(n);{const w=sd(rets,20);for(let i=0;i<n;i++)rv20[i]=w[i]*Math.sqrt(365);}
  const P=()=>new Float64Array(n);
  const L=[];const add=(nm,f,fund=true)=>L.push({nm,f,fund});
  add('买入不动（现货）',()=>{const p=P();for(let i=1;i<n;i++)p[i]=1;return p;},false);
  for(const[nm,m]of[['MA20 只做多',S.s20],['MA50 只做多',S.s50],['MA100 只做多',S.s100],['MA200 只做多',S.s200],['MA250 只做多',S.s250]])
    add(nm,()=>{const p=P();for(let i=1;i<n;i++)p[i]=px[i-1]>m[i-1]?1:0;return p;});
  add('MA50/200 金叉',()=>{const p=P();for(let i=1;i<n;i++)p[i]=S.s50[i-1]>S.s200[i-1]?1:0;return p;});
  add('唐奇安 20/10',()=>{const p=P();let on=0;for(let i=1;i<n;i++){if(!on&&px[i-1]>=mx20[i-1])on=1;else if(on&&px[i-1]<=mn10[i-1])on=0;p[i]=on;}return p;});
  add('唐奇安 55/20',()=>{const p=P();let on=0;for(let i=1;i<n;i++){if(!on&&px[i-1]>=mx55[i-1])on=1;else if(on&&px[i-1]<=mn20[i-1])on=0;p[i]=on;}return p;});
  for(const k of[30,90])add(`时序动量 ${k}日`,()=>{const p=P();for(let i=k+1;i<n;i++)p[i]=px[i-1]>px[i-1-k]?1:0;return p;});
  add('RSI14 超卖反转',()=>{const p=P();let on=0;for(let i=15;i<n;i++){if(!on&&r14[i-1]<30)on=1;else if(on&&r14[i-1]>55)on=0;p[i]=on;}return p;});
  add('布林下轨反转',()=>{const p=P();let on=0;for(let i=20;i<n;i++){const lo=S.s20[i-1]-2*v20[i-1];if(!on&&px[i-1]<lo)on=1;else if(on&&px[i-1]>S.s20[i-1])on=0;p[i]=on;}return p;});
  for(const cap of[1,2])add(`波动率目标 ${cap}x (周调)`,()=>{const p=P();let w=0;
    for(let i=21;i<n;i++){if((i-21)%7===0)w=Math.max(0,Math.min(cap,0.45/(rv20[i-1]||1)));p[i]=w;}return p;});
  add('波动率目标 2x + MA200',()=>{const p=P();let w=0;
    for(let i=201;i<n;i++){if((i-201)%7===0)w=px[i-1]>S.s200[i-1]?Math.max(0,Math.min(2,0.45/(rv20[i-1]||1))):0;p[i]=w;}return p;});
  add('MA200 2倍',()=>{const p=P();for(let i=1;i<n;i++)p[i]=px[i-1]>S.s200[i-1]?2:0;return p;});
  add('买入不动 2倍',()=>{const p=P();for(let i=1;i<n;i++)p[i]=2;return p;});

  const h=Math.floor(n/2);
  console.log('策略'.padEnd(24)+'年化'.padStart(10)+'波动'.padStart(9)+'Sharpe'.padStart(9)+'回撤'.padStart(10)+'Calmar'.padStart(9)+'前半段'.padStart(11)+'后半段'.padStart(11)+'最近3年'.padStart(11)+'错位p'.padStart(8));
  console.log('-'.repeat(120));
  const res=[];
  for(const st of L){
    const pos=st.f(),r=stat(px,pos,st.fund);
    const a=stat(px.slice(0,h),pos.slice(0,h),st.fund),b=stat(px.slice(h),pos.slice(h),st.fund);
    const i3=all.findIndex(x=>x.d>='2023-11-29'),c=stat(px.slice(i3),pos.slice(i3),st.fund);
    const p=shiftTest(px,pos,r.sh);
    res.push({...st,...r,h1:a.cagr,h2:b.cagr,r3:c.cagr,p});
    console.log(st.nm.padEnd(24)+pc(r.cagr).padStart(10)+pc(r.vol,0).padStart(9)+r.sh.toFixed(2).padStart(9)+pc(r.mdd).padStart(10)
      +(r.mdd<0?(r.cagr/Math.abs(r.mdd)).toFixed(2):'-').padStart(9)+pc(a.cagr).padStart(11)+pc(b.cagr).padStart(11)+pc(c.cagr).padStart(11)+p.toFixed(3).padStart(8));
  }
  console.log('\n注：错位p = 把仓位序列随机平移后，Sharpe 超过真实值的概率。p<0.05 才说明"时机"有真实信息，不是运气。');
  const sig=res.filter(x=>x.p<0.05&&x.h1>0&&x.h2>0).sort((a,b)=>b.sh-a.sh);
  console.log(`\n【同时满足：p<0.05 + 前后半段都为正】共 ${sig.length} / ${res.length} 个`);
  for(const x of sig)console.log(`  ${x.nm}：年化 ${pc(x.cagr)}，Sharpe ${x.sh.toFixed(2)}，回撤 ${pc(x.mdd)}，p=${x.p.toFixed(3)}`);
  const neg=res.filter(x=>x.p>=0.05).map(x=>x.nm);
  console.log(`\n【时机无统计显著性（p≥0.05），即"看起来赚但可能是运气"】${neg.length} 个`);
  console.log('  '+neg.join('、'));
})().catch(e=>{console.error(e);process.exit(1);});
