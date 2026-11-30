// 能不能实时判断牛市/熊市？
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
function dr(px,pos){const n=px.length,r=new Float64Array(n);let pp=0;
  for(let i=1;i<n;i++){let x=pos[i]*(px[i]/px[i-1]-1)-Math.abs(pos[i]-pp)*FEE;if(pos[i])x-=Math.abs(pos[i])*FUND;pp=pos[i];r[i]=x;}return r;}
function st(r){let e=1,pk=1,m=0,s=0,s2=0,c=0;for(const x of r){if(!isFinite(x))continue;e*=1+x;if(e>pk)pk=e;const d=e/pk-1;if(d<m)m=d;s+=x;s2+=x*x;c++;}
  const mu=s/c,v=Math.sqrt(Math.max(s2/c-mu*mu,0))*Math.sqrt(365),y=c/365.25;
  return{eq:e,cagr:e>0?e**(1/y)-1:-1,sh:v>0?mu*365/v:0,mdd:m};}

(async()=>{
  const all=await load(),px=all.map(b=>b.c),n=px.length,dates=all.map(b=>b.d);
  const S50=sma(px,50),S200=sma(px,200);
  const H=90; // 事后标签的对称窗口

  // ── 事后标签：以 i 为中心的 ±90 天趋势（这就是人类说"牛市/熊市"的含义）
  const lab=new Int8Array(n).fill(0);
  for(let i=H;i<n-H;i++)lab[i]=px[i+H]>px[i-H]?1:-1;

  // 标签自身稳定性
  let flips=0;for(let i=H+1;i<n-H;i++)if(lab[i]!==lab[i-1])flips++;
  const bullDays=Array.from(lab).filter(x=>x===1).length;
  console.log(`【事后标签】以±90天定义牛熊`);
  console.log(`  牛市天数占比 ${(bullDays/n*100).toFixed(0)}%，平均每年切换 ${(flips/(n/365.25)).toFixed(1)} 次`);
  console.log(`  → 一个每年切换 ${(flips/(n/365.25)).toFixed(1)} 次的概念，本身就模糊\n`);

  // ── 实时分类器（只用过去数据）
  const dd365=new Float64Array(n);{let hi=px[0];const q=[];
    for(let i=0;i<n;i++){q.push(px[i]);if(q.length>365)q.shift();dd365[i]=px[i]/Math.max(...q)-1;}}
  const slope=new Float64Array(n).fill(NaN);for(let i=200+60;i<n;i++)slope[i]=S200[i]-S200[i-60];

  // 全部只用 i-1 及之前的数据（无未来函数）
  const CL={
    '价格 > MA50':i=>px[i-1]>S50[i-1]?1:-1,
    '价格 > MA200':i=>px[i-1]>S200[i-1]?1:-1,
    'MA200 向上倾斜':i=>slope[i-1]>0?1:-1,
    '回撤 < 20%':i=>dd365[i-1]>-0.2?1:-1,
    '90天动量 > 0':i=>i>91&&px[i-1]>px[i-91]?1:-1,
  };
  console.log('【实时分类器有多准】两列对比是关键');
  console.log('分类器'.padEnd(18)+'①描述事后牛熊'.padStart(15)+'②预测未来90天'.padStart(15));
  console.log('-'.repeat(50));
  for(const[nm,f]of Object.entries(CL)){
    let a1=0,a2=0,tot=0;
    for(let i=Math.max(261,H+1);i<n-H;i++){
      const p=f(i);tot++;
      if(p===lab[i])a1++;                                  // ① 中央±90天标签（含未来）
      const fwd=px[i+H]>px[i]?1:-1;                        // ② 纯未来90天
      if(p===fwd)a2++;
    }
    console.log(nm.padEnd(18)+(a1/tot*100).toFixed(1).padStart(14)+'%'+(a2/tot*100).toFixed(1).padStart(14)+'%');
  }
  console.log('  ①高是因为标签本身含"最近90天涨跌"，那部分信号已经看见了。');
  console.log('  ②才是真本事。50% = 抛硬币。\n');

  // ── 重大顶部后，各信号多久才反应过来
  console.log('【大顶之后，信号多久才转空】');
  const peaks=[];
  for(let i=180;i<n-200;i++){let isPk=true;for(let k=i-90;k<=i+90;k++)if(px[k]>px[i]){isPk=false;break;}
    if(isPk&&px[i]>px[i]*0.5){const fwd=Math.min(...px.slice(i,i+400));if(fwd<px[i]*0.7)peaks.push(i);}}
  console.log('顶部日期      价格      MA50转空   MA200转空    跌幅20%触发');
  for(const i of peaks.slice(0,8)){
    const f50=find(px,S50,i,k=>px[k]<S50[k]),f200=find(px,S200,i,k=>px[k]<S200[k]),f20=find(px,dd365,i,k=>dd365[k]<-0.2);
    console.log(`${dates[i]}  $${px[i].toFixed(0).padStart(7)}  ${lag(f50,i)}  ${lag(f200,i)}  ${lag(f20,i)}`);
  }
  function find(p,sg,i,cond){for(let k=i+1;k<Math.min(n,i+500);k++)if(cond(k))return k;return -1;}
  function lag(k,i){if(k<0)return'   未触发 '.padStart(10);return `${String(k-i).padStart(6)}天`.padStart(10);}

  // ── "确认熊市后再离场" vs "跟随均线" vs "买入不动"
  console.log('\n【等确认了再走，和跟着走，差多少】');
  const mk=fn=>{const p=new Float64Array(n);for(let i=0;i<n;i++)p[i]=fn(i);return st(dr(px,p));};
  const confirm=mk(i=>{ // 回撤20%离场 → 回撤回到5%以内复位
    let on=1;for(let k=1;k<i;k++){if(on&&dd365[k-1]<-0.2)on=0;else if(!on&&dd365[k-1]>-0.05)on=1;}
    return on;});
  const follow=mk(i=>px[i-1]>S50[i-1]?1:0);   // 跟随 MA50
  const only=mk(()=>1);                        // 买入不动
  console.log('方式'.padEnd(26)+'年化'.padStart(10)+'Sharpe'.padStart(9)+'回撤'.padStart(9));
  console.log('-'.repeat(54));
  console.log('回撤20%确认后离场'.padEnd(26)+pc(confirm.cagr).padStart(10)+confirm.sh.toFixed(2).padStart(9)+pc(confirm.mdd,0).padStart(9));
  console.log('跟随 MA50（不判断）'.padEnd(26)+pc(follow.cagr).padStart(10)+follow.sh.toFixed(2).padStart(9)+pc(follow.mdd,0).padStart(9));
  console.log('买入不动'.padEnd(26)+pc(only.cagr).padStart(10)+only.sh.toFixed(2).padStart(9)+pc(only.mdd,0).padStart(9));
  console.log(`\n  "等确认"比"跟随"少赚 ${((follow.cagr-confirm.cagr)*100).toFixed(0)}pp/年 —— 确认的代价就是这 ${((follow.cagr-confirm.cagr)*100).toFixed(0)}pp。`);
})().catch(e=>{console.error(e);process.exit(1);});
