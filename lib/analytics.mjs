export function historicalProfit(state,date='9999-12-31'){return (state.profitAdjustments||[]).filter(a=>a.date<=date).reduce((n,a)=>n+a.amount,0);}
export const day = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value)) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
export function latest(series, date = '9999-12-31') { return series.filter(x => x.date <= date).sort((a,b)=>a.date.localeCompare(b.date)).at(-1); }
export function drawdown(points) { let peak=0, worst=0; for(const p of points){ peak=Math.max(peak,p.value); if(peak) worst=Math.min(worst,p.value/peak-1); } return worst; }
export function proportionalCost(state,productId,date='9999-12-31'){
 const tx=state.transactions.filter(t=>t.productId===productId&&t.date<=date).sort((a,b)=>a.date.localeCompare(b.date));
 let shares=0,cost=0,realized=0;const events=[];
 for(const t of tx){let capital=0,profit=0,distribution=0,originalCostAfterDistribution,reinvestmentCost;
  if(t.type==='buy'){cost+=t.amount??t.shares*t.price+t.fee;shares+=t.shares;}
  else if(t.type==='sell'){
   if(!(shares>0)||t.shares>shares+1e-6)return {remainingCost:null,realizedProfit:null,events,reason:'交易历史不足，无法分摊成本'};
   capital=cost*Math.min(1,t.shares/shares);profit=(t.amount??t.shares*t.price-t.fee)-capital;cost-=capital;shares-=t.shares;realized+=profit;
  }else if(['dividend','reinvest'].includes(t.type)){
   const net=t.type==='reinvest'?(t.reinvestmentAmount??t.shares*t.price):t.amount;
   const fee=t.performanceFee||0;distribution=net+fee;
   const nav=t.type==='reinvest'?t.price:latest(state.navs.filter(n=>n.productId===productId),t.exDate||t.date)?.value;
   if(!(shares>0)||!(nav>0))return {remainingCost:null,realizedProfit:null,events,reason:'缺少分红前持仓或除息净值，无法分摊成本'};
   const before=shares*nav+distribution;
   capital=cost*distribution/before;profit=net-capital;cost-=capital;realized+=profit;
   originalCostAfterDistribution=cost;
   if(t.type==='reinvest'){reinvestmentCost=net;cost+=net;shares+=t.shares;}
  }
  events.push({transactionId:t.id,date:t.date,type:t.type,distribution,capital,profit,originalCostAfterDistribution,reinvestmentCost,remainingCost:Math.abs(cost)<1e-6?0:cost,remainingShares:Math.abs(shares)<1e-6?0:shares});
 }
 return {remainingCost:Math.abs(cost)<1e-6?0:cost,realizedProfit:realized,events,reason:''};
}
export function position(state, productId, date='9999-12-31') {
  if(state.ledgerBasis==='mail'&&state.accounts?.length&&!state._accountPosition){
    const accounts=state.selectedAccountId?state.accounts.filter(a=>a.id===state.selectedAccountId):state.accounts;
    const ps=accounts.map(a=>position({...state,_accountPosition:true,transactions:state.transactions.filter(t=>t.accountId===a.id),holdingSnapshots:(state.holdingSnapshots||[]).filter(t=>t.accountId===a.id)},productId,date));
    const sum=k=>ps.reduce((s,p)=>s+(p[k]||0),0),bought=sum('bought'),value=ps.every(p=>p.value!==null)?sum('value'):null,profit=ps.every(p=>p.profit!==null)?sum('profit'):null;
    return {shares:sum('shares'),pendingShares:sum('pendingShares'),pendingCash:sum('pendingCash'),bought,proceeds:sum('proceeds'),dividends:sum('dividends'),nav:latest(state.navs.filter(n=>n.productId===productId),date),value,profit,return:bought>0&&profit!==null?profit/bought:null,ledgerIncomplete:ps.some(p=>p.ledgerIncomplete),remainingCost:ps.every(p=>p.remainingCost!==null)?sum('remainingCost'):null,realizedProfit:ps.every(p=>p.realizedProfit!==null)?sum('realizedProfit'):null,unrealizedProfit:ps.every(p=>p.unrealizedProfit!==null)?sum('unrealizedProfit'):null,costEvents:ps.flatMap(p=>p.costEvents||[])};
  }
  const tx=state.transactions.filter(t=>t.productId===productId && t.date<=date);
  const bought=tx.filter(t=>t.type==='buy').reduce((s,t)=>s+(t.amount??t.shares*t.price+t.fee),0);
  const proceeds=tx.filter(t=>t.type==='sell').reduce((s,t)=>s+(t.amount??t.shares*t.price-t.fee),0);
  const dividends=tx.filter(t=>t.type==='dividend').reduce((s,t)=>s+t.amount,0);
  let shares=tx.reduce((s,t)=>s+(['buy','reinvest'].includes(t.type)?t.shares:t.type==='sell'?-t.shares:0),0);
  const snapshot=latest((state.holdingSnapshots||[]).filter(s=>s.productId===productId),date);
  const lastTransaction=tx.map(t=>t.date).sort().at(-1)||'0000-01-01';
  const ledgerIncomplete=!!snapshot&&snapshot.date>=lastTransaction&&Math.abs(snapshot.shares-shares)>.02;
  if(ledgerIncomplete)shares=snapshot.shares;
  const nav=latest(state.navs.filter(n=>n.productId===productId),date);
  // Recognize distributions only with an explicitly supplied ex-dividend date.
  // Application dates are not a substitute for this date.
  const distributions=state.transactions.filter(t=>t.productId===productId&&(t.exDate||t.economicDate)&&(t.exDate||t.economicDate)<=date&&date<t.date);
  const pendingShares=distributions.filter(t=>t.type==='reinvest').reduce((s,t)=>s+t.shares,0);
  const pendingCash=distributions.filter(t=>t.type==='dividend').reduce((s,t)=>s+t.amount,0);
  const value=shares< -1e-6?null:shares+pendingShares<1e-8?pendingCash:nav?(shares+pendingShares)*nav.value+pendingCash:null;
  const profit=value===null||ledgerIncomplete?null:value+proceeds+dividends-bought;
  const basis=proportionalCost(state,productId,date),remainingCost=ledgerIncomplete?null:basis.remainingCost,realizedProfit=ledgerIncomplete?null:basis.realizedProfit;
  return {shares,pendingShares,pendingCash,bought,proceeds,dividends,nav,value,profit,ledgerIncomplete,remainingCost,realizedProfit,unrealizedProfit:remainingCost!==null&&value!==null?value-remainingCost:null,costEvents:basis.events,return: bought>0&&profit!==null?profit/bought:null};
}
export function comparison(state,productId,start='0000-01-01',end='9999-12-31',mode='raw') {
  const product=state.products.find(p=>p.id===productId);
  let series=state.navs.filter(n=>n.productId===productId&&n.date>=start&&n.date<=end).sort((a,b)=>a.date.localeCompare(b.date));
  const index=state.indexPoints.filter(n=>n.code===product?.benchmark);
  if(!series.length) return {points:[],return:null,benchmarkReturn:null,excess:null,maxDrawdown:null};
  const requestedStart=series[0].date;let reason='';
  if(product?.benchmark&&!latest(index,requestedStart)){
    const overlap=series.find(n=>latest(index,n.date));
    if(overlap){series=series.filter(n=>n.date>=overlap.date);reason=`基准历史未覆盖原起点 ${requestedStart}，产品与基准均从 ${overlap.date} 重新计算，超额仅统计共同区间。`;}
    else reason='所选区间缺少基准历史行情，请同步指数或导入历史数据。';
  }
  const base=series[0], indexBase=latest(index,base.date), indexThrough=latest(index)?.date;
  const full=state.navs.filter(n=>n.productId===productId).sort((a,b)=>a.date.localeCompare(b.date));
  const distributions=new Map();let offset;
  for(const n of full){if(!Number.isFinite(n.cumulativeValue))continue;const current=n.cumulativeValue-n.value;
    if(offset!==undefined&&current-offset>.00015)distributions.set(n.date,current-offset);
    offset=current;
  }
  let factor=1,prior=base;
  const points=series.map((n,i)=>{const b=latest(index,n.date);if(i){factor*=mode==='totalReturn'?(n.value+(distributions.get(n.date)||0))/prior.value:n.value/prior.value;}prior=n;
    return {date:n.date,value:factor,rawValue:n.value/base.value,cashDistribution:distributions.get(n.date)||0,benchmark:indexBase&&b&&n.date<=indexThrough?b.value/indexBase.value:null,benchmarkDate:b?.date};});
  const last=points.at(-1), r=last.value-1, br=last.benchmark===null?null:last.benchmark-1;
  if(indexThrough&&last.date>indexThrough)reason=[reason, "基准行情仅覆盖至 "+indexThrough+"，超出覆盖范围的超额留空。可同步指数或选择共同截止日。"].filter(Boolean).join(" ");
  return {points,return:r,benchmarkReturn:br,excess:br===null?null:r-br,maxDrawdown:drawdown(points),start:base.date,end:last.date,indexBaseDate:indexBase?.date,requestedStart,reason,mode,distributionEvents:[...distributions].map(([date,perShare])=>({date,perShare})),cumulativeCoverage:series.filter(n=>Number.isFinite(n.cumulativeValue)).length,observations:series.length};
}
export function portfolio(state) {
  if(state.ledgerBasis==='mail'&&state.products.some(p=>position(state,p.id).ledgerIncomplete))return [];
  const dates=[...new Set([...state.navs.map(n=>n.date),...state.transactions.map(t=>t.date),...state.transactions.map(t=>t.exDate||t.economicDate).filter(Boolean)])].sort();
  let prev=0, factor=1; const points=[];
  for(const date of dates){
    const positions=state.products.map(p=>position(state,p.id,date));
    if(positions.some(p=>p.value===null)) {prev=null;factor=1;points.length=0;continue;}
    const value=positions.reduce((s,p)=>s+p.value,0);
    const flows=state.transactions.filter(t=>t.date===date).reduce((s,t)=>s+(t.type==='buy'?(t.amount??t.shares*t.price+t.fee):t.type==='sell'?-(t.amount??t.shares*t.price-t.fee):t.type==='dividend'?-t.amount:0),0);
    if(prev===null){prev=value;if(value>0)points.push({date,value:1,marketValue:value});continue;}
    if(prev>0){const r=(value-flows)/prev; if(r>=0) factor*=r;else {prev=null;continue;} }
    if(value>0||points.length)points.push({date,value:factor,marketValue:value});
    prev=value;
  }
  return points;
}
export function summary(state) {
  const products=state.products.map(p=>({...p,...position(state,p.id),comparison:comparison(state,p.id),investor:investorComparison(state,p.id)}));
  const complete=products.every(p=>p.value!==null);
  return {products,totalValue:complete?products.reduce((s,p)=>s+p.value,0):null,historicalRealizedProfit:historicalProfit(state),totalProfit:complete&&products.every(p=>p.profit!==null)?products.reduce((s,p)=>s+p.profit,0)+historicalProfit(state):null,totalBought:products.reduce((s,p)=>s+p.bought,0),curve:portfolio(state),historyIncomplete:products.some(p=>p.ledgerIncomplete)};
}

export function investorComparison(state,productId,end='9999-12-31') {
  if(position(state,productId,end).ledgerIncomplete)return {points:[],return:null,benchmarkReturn:null,excess:null,reason:'当前账户有持仓快照，但缺少完整交易与成本；请选择交易已完整的账户，或补齐该账户交易。'};
  const product=state.products.find(p=>p.id===productId);
  const tx=state.transactions.filter(t=>t.productId===productId&&t.date<=end).sort((a,b)=>a.date.localeCompare(b.date));
  const series=state.navs.filter(n=>n.productId===productId&&n.date<=end&&n.date>=(tx[0]?.date||'9999')).sort((a,b)=>a.date.localeCompare(b.date));
  const index=state.indexPoints.filter(p=>p.code===product?.benchmark);
  if(!tx.length||!series.length)return {points:[],return:null,benchmarkReturn:null,excess:null,reason:'尚无持仓或持仓期间净值'};
  const indexThrough=latest(index)?.date;
  let units=0,valid=!!product.benchmark,cursor=0;
  const points=[];
  for(const n of series){
    while(cursor<tx.length&&tx[cursor].date<=n.date){
      const t=tx[cursor++];if(t.type==='reinvest')continue;
      const price=latest(index,t.date);
      if(!price){valid=false;continue;}
      const flow=t.type==='buy'?(t.amount??t.shares*t.price+t.fee):t.type==='sell'?-(t.amount??t.shares*t.price-t.fee):-t.amount;
      units+=flow/price.value;
      if(units< -1e-8)valid=false;
    }
    const p=position(state,productId,n.date),b=latest(index,n.date);
    if(!p.bought||p.value===null||p.return===null)continue;
    const benchmark=valid&&b&&n.date<=indexThrough?(units*b.value+p.proceeds+p.dividends-p.bought)/p.bought:null;
    points.push({date:n.date,value:1+p.return,benchmark:benchmark===null?null:1+benchmark,benchmarkDate:b?.date});
  }
  const last=points.at(-1),r=last?last.value-1:null,br=last?.benchmark!=null?last.benchmark-1:null;
  return {points,return:r,benchmarkReturn:br,excess:br===null||r===null?null:r-br,start:tx[0].date,end:last?.date,indexEndDate:last?.benchmarkDate,reason:br===null?'需设置基准，并补齐每个现金流日期之前的指数数据；若基准资金不足以匹配赎回则不显示':''};
}
