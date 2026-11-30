// 正面对决：各优化方案 vs 买入不动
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
function dr(px,pos,fund){
  const n=px.length,r=new Float64Array(n);let pp=0;
  for(let i=1;i<n;i++){let x=pos[i]*(px[i]/px[i-1]-1)-Math.abs(pos[i]-pp)*FEE;if(fund&&pos[i])x-=Math.abs(pos[i])*FUND;pp=pos[i];r[i]=x;}
  return r;
}
const agg=(r,a,b)=>{let e=1;for(let i=a;i<b;i++)e*=1+r[i];return e;};
function sh(r,a,b){let s=0,s2=0,c=0;for(let i=a;i<b;i++){s+=r[i];s2+=r[i]**2;c++;}const m=s/c,v=Math.sqrt(Math.max(s2/c-m*m,0))*Math.sqrt(365);return v>0?m*365/v:0;}
function dd(r,a,b){let e=1,pk=1,m=0;for(let i=a;i<b;i++){e*=1+r[i];if(e>pk)pk=e;m=Math.min(m,e/pk-1);}return m;}
const cag=(r,a,b)=>{const y=(b-a)/365.25,e=agg(r,a,b);return e>0?e**(1/y)-1:-1;};

(async()=>{
  const all=await load(),px=all.map(b=>b.c),n=px.length,dates=all.map(b=>b.d);
  const S20=sma(px,20),S50=sma(px,50),S100=sma(px,100),S200=sma(px,200);
  const rets=new Float64Array(n);for(let i=1;i<n;i++)rets[i]=px[i]/px[i-1]-1;
  const r0=sdfn(rets,20),rv=new Float64Array(n);for(let i=0;i<n;i++)rv[i]=r0[i]*Math.sqrt(365);
  const mx20=ext(px,20,'max'),mn10=ext(px,10,'min');
  const P=()=>new Float64Array(n);
  const maSig=m=>{const p=P();for(let i=1;i<n;i++)p[i]=px[i-1]>m[i-1]?1:0;return p;};
  const vt=base=>{const p=P();let w=0;for(let i=21;i<n;i++){if((i-21)%7===0)w=Math.min(1.5,0.45/(rv[i-1]||1));p[i]=base[i]*w;}return p;};

  const bh=P();for(let i=1;i<n;i++)bh[i]=1;
  const BH=dr(px,bh,false);

  const C={
   'MA50 1倍':()=>maSig(S50),
   'MA50 2倍':()=>{const p=maSig(S50);for(let i=0;i<n;i++)p[i]*=2;return p;},
   'MA50+波动率目标':()=>vt(maSig(S50)),
   'MA50+双滤网(MA200)':()=>{const p=P();for(let i=1;i<n;i++)p[i]=(px[i-1]>S50[i-1]&&px[i-1]>S200[i-1])?1:0;return p;},
   'MA50+缓冲+波动率':()=>{const p=P();let on=0,w=0;for(let i=21;i<n;i++){const up=S50[i-1]*1.02,dn=S50[i-1]*0.98;
     if(!on&&px[i-1]>up)on=1;else if(on&&px[i-1]<dn)on=0;if((i-21)%7===0)w=Math.min(1.5,0.45/(rv[i-1]||1));p[i]=on*w;}return p;},
   '集成MA20/50/100':()=>{const a=maSig(S20),b=maSig(S50),c=maSig(S100),p=P();for(let i=0;i<n;i++)p[i]=(a[i]+b[i]+c[i])/3;return p;},
  };

  const idx=d=>dates.findIndex(x=>x>=d);
  const W={全期:[1,n],'后半段':[Math.floor(n/2),n],'近5年':[idx('2021-11-29'),n],'近3年':[idx('2023-11-29'),n],'近2年':[idx('2024-11-29'),n],'近1年':[idx('2025-11-29'),n]};

  console.log('基准：买入不动\n');
  for(const[k,[a,b]]of Object.entries(W))console.log(`  ${k.padEnd(6)} 年化 ${pc(cag(BH,a,b)).padStart(8)}  回撤 ${pc(dd(BH,a,b),0)}`);

  console.log('\n【正面对决】数字 = 该方案年化 − 买入不动年化（正数=跑赢）\n');
  console.log('方案'.padEnd(22)+Object.keys(W).map(k=>k.padStart(11)).join('')+'   Sharpe'.padStart(10)+'  回撤'.padStart(10)+'  滚动胜率');
  console.log('-'.repeat(112));
  const res=[];
  for(const[nm,f]of Object.entries(C)){
    const pos=f(),r=dr(px,pos,true);
    let row=nm.padEnd(22);const diffs=[];
    for(const[k,[a,b]]of Object.entries(W)){const d=cag(r,a,b)-cag(BH,a,b);diffs.push(d);row+=pc(d).padStart(11);}
    // 滚动 365 天胜率
    let win=0,tot=0,worst=1e9;
    for(let i=365;i<n;i++){const q=agg(r,i-364,i+1)/agg(BH,i-364,i+1);tot++;if(q>1)win++;if(q<worst)worst=q;}
    // 逐年
    let yw=0,yt=0;let cy=dates[1].slice(0,4);
    for(let i=1;i<n;i++){const y=dates[i].slice(0,4);if(y!==cy){
      if(cag(r,i-200,i+1)>cag(BH,i-200,i+1))yw++;yt++;cy=y;}}
    row+=sh(r,1,n).toFixed(2).padStart(10)+pc(dd(r,1,n),0).padStart(10)+`   ${(win/tot*100).toFixed(0)}% (最差 ${pc(worst-1,0)})`;
    console.log(row);
    res.push({nm,diffs,winRate:win/tot,sh:sh(r,1,n),mdd:dd(r,1,n)});
  }
  console.log('\n滚动胜率 = 365天窗口里跑赢买入不动的比例。50% = 抛硬币。');
  const ok=res.filter(x=>x.diffs.every(d=>d>0)).sort((a,b)=>b.sh-a.sh);
  console.log(`\n【所有窗口全部跑赢买入不动】${ok.length}/${res.length} 个`);
  ok.forEach(x=>console.log(`  ${x.nm}：滚动胜率 ${(x.winRate*100).toFixed(0)}%，Sharpe ${x.sh.toFixed(2)}，回撤 ${pc(x.mdd,0)}`));
})().catch(e=>{console.error(e);process.exit(1);});
