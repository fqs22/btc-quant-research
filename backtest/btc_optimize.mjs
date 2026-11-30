// 优化组合测试：以 MA50 1x 为基准，逐个叠加优化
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
function stat(px,pos,fund){
  const n=px.length;let eq=1,pk=1,mdd=0,s=0,s2=0,c=0,pp=0;
  for(let i=1;i<n;i++){const r=px[i]/px[i-1]-1;let x=pos[i]*r-Math.abs(pos[i]-pp)*FEE;if(fund&&pos[i])x-=Math.abs(pos[i])*FUND;pp=pos[i];
    eq*=1+x;if(eq>pk)pk=eq;const d=eq/pk-1;if(d<mdd)mdd=d;if(eq<=1e-3){eq=0;break;}s+=x;s2+=x*x;c++;}
  const mu=s/c,vol=Math.sqrt(Math.max(s2/c-mu*mu,0))*Math.sqrt(365),sh=vol>0?mu*365/vol:0,y=(n-1)/365.25;
  return{eq,cagr:eq>0?eq**(1/y)-1:-1,vol,sh,mdd,cal:mdd<0?(eq**(1/y)-1)/Math.abs(mdd):0};
}
function shiftP(px,pos,real,it=300){
  const n=px.length,r=new Float64Array(n);for(let i=1;i<n;i++)r[i]=px[i]/px[i-1]-1;
  let b=0;for(let k=0;k<it;k++){const off=1+Math.floor(Math.random()*(n-1));let s=0,s2=0,c=0;
    for(let i=1;i<n;i++){const x=pos[(i+off)%n]*r[i];s+=x;s2+=x*x;c++;}
    const mu=s/c,v=Math.sqrt(Math.max(s2/c-mu*mu,0))*Math.sqrt(365),sh=v>0?mu*365/v:0;if(sh>=real)b++;}
  return b/it;
}
(async()=>{
  const all=await load(),px=all.map(b=>b.c),n=px.length;
  const S20=sma(px,20),S50=sma(px,50),S100=sma(px,100),S200=sma(px,200);
  const rets=new Float64Array(n);for(let i=1;i<n;i++)rets[i]=px[i]/px[i-1]-1;
  const rvR=sdfn(rets,20),rv=new Float64Array(n);for(let i=0;i<n;i++)rv[i]=rvR[i]*Math.sqrt(365);
  const mx20=ext(px,20,'max'),mn10=ext(px,10,'min');
  const P=()=>new Float64Array(n);
  const i3=all.findIndex(x=>x.d>='2023-11-29');

  const L=[];
  const add=(nm,f,fund=true)=>L.push({nm,f,fund});
  const maSig=(m)=>{const p=P();for(let i=1;i<n;i++)p[i]=px[i-1]>m[i-1]?1:0;return p;};

  add('① MA50 1倍（基准）',()=>maSig(S50));
  add('② MA50 2倍（你现在）',()=>{const p=maSig(S50);for(let i=0;i<n;i++)p[i]*=2;return p;});
  add('③ MA50 + 波动率目标',()=>{const b=maSig(S50);const p=P();let w=0;
    for(let i=21;i<n;i++){if((i-21)%7===0)w=Math.min(1.5,0.45/(rv[i-1]||1));p[i]=b[i]*w;}return p;});
  add('④ 集成 MA20/50/100 投票',()=>{const a=maSig(S20),b=maSig(S50),c=maSig(S100);const p=P();
    for(let i=0;i<n;i++)p[i]=(a[i]+b[i]+c[i])/3;return p;});
  add('⑤ MA50 且 站上MA200 双滤网',()=>{const p=P();
    for(let i=1;i<n;i++)p[i]=(px[i-1]>S50[i-1]&&px[i-1]>S200[i-1])?1:0;return p;});
  add('⑥ MA50 + 2% 缓冲带',()=>{const p=P();let on=0;
    for(let i=1;i<n;i++){const up=S50[i-1]*1.02,dn=S50[i-1]*0.98;
      if(!on&&px[i-1]>up)on=1;else if(on&&px[i-1]<dn)on=0;p[i]=on;}return p;});
  add('⑦ 唐奇安20/10 + 波动率目标',()=>{const p=P();let on=0,w=0;
    for(let i=21;i<n;i++){if(!on&&px[i-1]>=mx20[i-1])on=1;else if(on&&px[i-1]<=mn10[i-1])on=0;
      if((i-21)%7===0)w=Math.min(1.5,0.45/(rv[i-1]||1));p[i]=on*w;}return p;});
  add('⑧ MA50 + 缓冲 + 波动率目标',()=>{const p=P();let on=0,w=0;
    for(let i=21;i<n;i++){const up=S50[i-1]*1.02,dn=S50[i-1]*0.98;
      if(!on&&px[i-1]>up)on=1;else if(on&&px[i-1]<dn)on=0;
      if((i-21)%7===0)w=Math.min(1.5,0.45/(rv[i-1]||1));p[i]=on*w;}return p;});
  add('⑨ MA50 + 缓冲（1.5倍）',()=>{const p=P();let on=0;
    for(let i=1;i<n;i++){const up=S50[i-1]*1.02,dn=S50[i-1]*0.98;
      if(!on&&px[i-1]>up)on=1;else if(on&&px[i-1]<dn)on=0;p[i]=on*1.5;}return p;});

  console.log('样本 '+(n/365.25).toFixed(1)+' 年，BTC '+pc(px.at(-1)/px[0]-1,0)+'\n');
  console.log('方案'.padEnd(30)+'年化'.padStart(10)+'Sharpe'.padStart(9)+'回撤'.padStart(10)+'Calmar'.padStart(9)+'后半段'.padStart(10)+'最近3年'.padStart(10)+'p值'.padStart(8));
  console.log('-'.repeat(96));
  const out=[];
  for(const st of L){
    const pos=st.f(),r=stat(px,pos,st.fund);
    const h=Math.floor(n/2),b=stat(px.slice(h),pos.slice(h),st.fund),c=stat(px.slice(i3),pos.slice(i3),st.fund);
    const p=shiftP(px,pos,r.sh);
    out.push({nm:st.nm,...r,h2:b.cagr,r3:c.cagr,p});
    console.log(st.nm.padEnd(30)+pc(r.cagr).padStart(10)+r.sh.toFixed(2).padStart(9)+pc(r.mdd).padStart(10)
      +r.cal.toFixed(2).padStart(9)+pc(b.cagr).padStart(10)+pc(c.cagr).padStart(10)+p.toFixed(3).padStart(8));
  }
  const best=[...out].filter(x=>x.p<0.05&&x.h2>0).sort((a,b)=>b.sh-a.sh);
  console.log('\n按 Sharpe 排序（仅保留 p<0.05 且后半段为正）：');
  best.forEach((x,k)=>console.log(`  ${k+1}. ${x.nm}  Sharpe ${x.sh.toFixed(2)}  年化 ${pc(x.cagr)}  回撤 ${pc(x.mdd)}  最近3年 ${pc(x.r3)}`));
})().catch(e=>{console.error(e);process.exit(1);});
