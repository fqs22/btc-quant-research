// 逐窗口检验：最优策略在不同时间跨度上是否仍然最优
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
function rr(px,pos,a,b){// 区间 [a,b) 的日收益
  const r=[];let pp=pos[a]||0;
  for(let i=a+1;i<b;i++){let x=pos[i]*(px[i]/px[i-1]-1)-Math.abs(pos[i]-pp)*FEE;if(pos[i])x-=Math.abs(pos[i])*FUND;pp=pos[i];r.push(x);}
  return r;
}
function st(r){if(!r.length)return{eq:1,cagr:0,sh:0,mdd:0};let e=1,pk=1,m=0,s=0,s2=0;
  for(const x of r){e*=1+x;if(e>pk)pk=e;const d=e/pk-1;if(d<m)m=d;s+=x;s2+=x*x;}
  const c=r.length,mu=s/c,v=Math.sqrt(Math.max(s2/c-mu*mu,0))*Math.sqrt(365),y=c/365.25;
  return{eq:e,cagr:e>0?e**(1/y)-1:-1,sh:v>0?mu*365/v:0,mdd:m};}

(async()=>{
  const all=await load(),px=all.map(b=>b.c),n=px.length,dates=all.map(b=>b.d);
  const S20=sma(px,20),S50=sma(px,50),S100=sma(px,100),S200=sma(px,200);
  const rets=new Float64Array(n);for(let i=1;i<n;i++)rets[i]=px[i]/px[i-1]-1;
  const v0=sdfn(rets,20),rv=new Float64Array(n);for(let i=0;i<n;i++)rv[i]=v0[i]*Math.sqrt(365);
  const mx20=ext(px,20,'max'),mn10=ext(px,10,'min');
  const P=()=>new Float64Array(n);
  const vt=i=>Math.max(0,Math.min(1.5,0.45/(rv[i-1]||1)));
  const sigMA=(m,ls)=>{const p=P();for(let i=1;i<n;i++)p[i]=px[i-1]>m[i-1]?1:(ls?-1:0);return p;};
  const sigENS=ls=>{const a=sigMA(S20,ls),b=sigMA(S50,ls),c=sigMA(S100,ls),d=sigMA(S200,ls),p=P();
    for(let i=0;i<n;i++)p[i]=(a[i]+b[i]+c[i]+d[i])/4;return p;};

  const C={
    '买入不动':()=>{const p=P();for(let i=1;i<n;i++)p[i]=1;return p;},
    'MA50 1x':()=>sigMA(S50,false),
    'MA200 1x':()=>sigMA(S200,false),
    'MA50+波动率':()=>{const b=sigMA(S50,false),p=P();let w=0;for(let i=21;i<n;i++){if((i-21)%7===0)w=vt(i);p[i]=b[i]*w;}return p;},
    'MA50多1空0.5+波动率':()=>{const b=sigMA(S50,true),p=P();let w=0;for(let i=21;i<n;i++){if((i-21)%7===0)w=vt(i);p[i]=b[i]>0?w:(b[i]<0?-0.5*w:0);}return p;},
    '集成多空+波动率':()=>{const b=sigENS(true),p=P();let w=0;for(let i=21;i<n;i++){if((i-21)%7===0)w=vt(i);p[i]=b[i]*w;}return p;},
    'MA50+波动率 ×0.5':()=>{const b=sigMA(S50,false),p=P();let w=0;for(let i=21;i<n;i++){if((i-21)%7===0)w=vt(i);p[i]=b[i]*w*0.5;}return p;},
  };
  const S={};for(const[k,f]of Object.entries(C))S[k]=f();

  const W=[['全期(12.2y)',1],['近10年','2016-11-29'],['近7年','2019-11-29'],['近5年','2021-11-29'],['近3年','2023-11-29'],['近2年','2024-11-29'],['近1年','2025-11-29']]
    .map(([nm,v])=>[nm,typeof v==='number'?v:dates.findIndex(x=>x>=v)]).filter(([nm,a])=>a>0);

  for(const[nm,a]of W){
    console.log(`\n═══ ${nm}  (${dates[a]} → ${dates[n-1]}) ═══`);
    console.log('策略'.padEnd(24)+'年化'.padStart(10)+'Sharpe'.padStart(9)+'回撤'.padStart(9)+'  排名(按Sharpe)');
    const rows=[];
    for(const[k,pos]of Object.entries(S)){const o=st(rr(px,pos,a,n));rows.push({k,...o});}
    rows.sort((x,y)=>y.sh-x.sh);
    const bh=rows.find(x=>x.k==='买入不动');
    rows.forEach((x,i)=>{
      const mark=x.k==='MA50+波动率'?'  ★':(x.k==='买入不动'?'  (基准)':'');
      console.log(x.k.padEnd(24)+pc(x.cagr).padStart(10)+x.sh.toFixed(2).padStart(9)+pc(x.mdd,0).padStart(9)+`   #${i+1}${mark}`);
    });
    const r=rows.find(x=>x.k==='MA50+波动率');
    console.log(`  → MA50+波动率: 年化${pc(r.cagr)} 超基准${pc(r.cagr-bh.cagr)} Sharpe${r.sh.toFixed(2)} 排名第${rows.indexOf(r)+1}/${rows.length} 回撤${pc(r.mdd,0)}`);
  }
})().catch(e=>{console.error(e);process.exit(1);});
