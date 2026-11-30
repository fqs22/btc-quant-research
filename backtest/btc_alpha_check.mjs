// 补充检验：剥离仓位后的超额收益 + 逐年胜率 + 资金费套利（若能取到数据）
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
const ext=(a,n,f)=>{const o=new Float64Array(a.length).fill(NaN);for(let i=n-1;i<a.length;i++){let m=f==='max'?-1/0:1/0;for(let k=i-n+1;k<=i;k++){if(f==='max'&&a[k]>m)m=a[k];if(f==='min'&&a[k]<m)m=a[k];}o[i]=m;}return o;};
function retsOf(px,pos,fund){
  const n=px.length,r=new Float64Array(n);let pp=0;
  for(let i=1;i<n;i++){let x=pos[i]*(px[i]/px[i-1]-1)-Math.abs(pos[i]-pp)*FEE;if(fund&&pos[i])x-=Math.abs(pos[i])*FUND;pp=pos[i];r[i]=x;}
  return r;
}
function agg(r,from,to){let eq=1;for(let i=from;i<to;i++)eq*=1+r[i];return eq;}
function sharpe(r,from,to){let s=0,s2=0,c=0;for(let i=from;i<to;i++){s+=r[i];s2+=r[i]**2;c++;}const m=s/c,v=Math.sqrt(Math.max(s2/c-m*m,0))*Math.sqrt(365);return v>0?m*365/v:0;}
function mdd(r,from,to){let eq=1,pk=1,m=0;for(let i=from;i<to;i++){eq*=1+r[i];if(eq>pk)pk=eq;m=Math.min(m,eq/pk-1);}return m;}

(async()=>{
  const all=await load(),px=all.map(b=>b.c),n=px.length;
  const S50=sma(px,50),S100=sma(px,100),S20=sma(px,20),S200=sma(px,200);
  const mx20=ext(px,20,'max'),mn10=ext(px,10,'min'),mx55=ext(px,55,'max'),mn20=ext(px,20,'min');
  const P=()=>new Float64Array(n);
  const D={
   'MA20 只做多':()=>{const p=P();for(let i=1;i<n;i++)p[i]=px[i-1]>S20[i-1]?1:0;return p;},
   'MA50 只做多':()=>{const p=P();for(let i=1;i<n;i++)p[i]=px[i-1]>S50[i-1]?1:0;return p;},
   'MA100 只做多':()=>{const p=P();for(let i=1;i<n;i++)p[i]=px[i-1]>S100[i-1]?1:0;return p;},
   'MA200 只做多':()=>{const p=P();for(let i=1;i<n;i++)p[i]=px[i-1]>S200[i-1]?1:0;return p;},
   '时序动量 30日':()=>{const p=P();for(let i=31;i<n;i++)p[i]=px[i-1]>px[i-31]?1:0;return p;},
   '唐奇安 20/10':()=>{const p=P();let on=0;for(let i=1;i<n;i++){if(!on&&px[i-1]>=mx20[i-1])on=1;else if(on&&px[i-1]<=mn10[i-1])on=0;p[i]=on;}return p;},
   '唐奇安 55/20':()=>{const p=P();let on=0;for(let i=1;i<n;i++){if(!on&&px[i-1]>=mx55[i-1])on=1;else if(on&&px[i-1]<=mn20[i-1])on=0;p[i]=on;}return p;},
   '买入不动':()=>{const p=P();for(let i=1;i<n;i++)p[i]=1;return p;},
  };
  const bhP=P();for(let i=1;i<n;i++)bhP[i]=1;
  const bhR=retsOf(px,bhP,false);
  const yrs=(n-1)/365.25;
  const bhCagr=agg(bhR,1,n)**(1/yrs)-1;

  console.log('【检验一】剥离仓位大小：策略是不是只靠"平均仓位高"赚钱？\n');
  console.log('策略'.padEnd(16)+'平均仓位'.padStart(10)+'实际年化'.padStart(11)+'同仓位基准'.padStart(12)+'超额'.padStart(10)+'Sharpe'.padStart(9)+'跑赢基准?');
  console.log('-'.repeat(88));
  const R={};
  for(const[nm,f]of Object.entries(D)){
    const pos=f();R[nm]=retsOf(px,pos,nm!=='买入不动');
    let exp=0;for(let i=1;i<n;i++)exp+=Math.abs(pos[i]);exp/=(n-1);
    const cagr=agg(R[nm],1,n)**(1/yrs)-1;
    // 同仓位恒定基准：固定仓位=平均仓位，不做择时
    const cp=P();for(let i=1;i<n;i++)cp[i]=exp;
    const cR=retsOf(px,cp,nm!=='买入不动');
    const cCagr=agg(cR,1,n)**(1/yrs)-1;
    console.log(nm.padEnd(16)+pc(exp,0).padStart(10)+pc(cagr).padStart(11)+pc(cCagr).padStart(12)
      +pc(cagr-cCagr).padStart(10)+sharpe(R[nm],1,n).toFixed(2).padStart(9)+(cagr>cCagr?'   ✅ 有择时价值':'   ❌ 纯仓位效应'));
  }

  console.log('\n【检验二】逐年收益（看是否只靠某一年）\n');
  const yearsIdx=[];let cur=all[0].d.slice(0,4);
  for(let i=1;i<n;i++){const y=all[i].d.slice(0,4);if(y!==cur){yearsIdx.push([cur,i-1]);cur=y;}}
  yearsIdx.push([cur,n-1]);
  const names=['MA20 只做多','MA50 只做多','MA100 只做多','MA200 只做多','时序动量 30日','唐奇安 20/10','买入不动'];
  console.log('年份'.padEnd(7)+names.map(x=>x.replace(' 只做多','').replace('时序动量 ','TS').replace('唐奇安 ','D').padStart(9)).join('')+'    BTC');
  console.log('-'.repeat(88));
  let wins={};names.forEach(x=>wins[x]=0);
  for(let k=0;k<yearsIdx.length-1;k++){
    const[y,ei]=yearsIdx[k],[,ej]=yearsIdx[k+1];
    let row=y.padEnd(7);
    names.forEach(nm=>{const r=agg(R[nm],ei+1,ej+1)-1;if(r>0)wins[nm]++;row+=pc(r,0).padStart(9);});
    row+=pc(px[ej]/px[ei]-1,0).padStart(8);
    console.log(row);
  }
  console.log('\n正收益年份数：'+names.map(nm=>`${nm}=${wins[nm]}/${yearsIdx.length-1}`).join('  '));

  console.log('\n【检验三】滚动 365 天窗口，跑赢"买入不动"的比例\n');
  const W=365;
  for(const nm of names.slice(0,6)){
    let win=0,tot=0,worst=1e9;
    for(let i=W;i<n;i++){
      const a=agg(R[nm],i-W+1,i+1),b=agg(bhR,i-W+1,i+1);
      const d=a/b;tot++;if(d>1)win++;if(d<worst)worst=d;
    }
    console.log(`  ${nm.padEnd(15)} 跑赢 ${(win/tot*100).toFixed(0)}% 的窗口   最差相对表现 ${pc(worst-1,0)}`);
  }
})().catch(e=>{console.error(e);process.exit(1);});
