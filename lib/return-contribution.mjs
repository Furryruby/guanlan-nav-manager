// Forward-linked contributions to the existing day-end cash-flow-adjusted curve.
export function returnContribution(series,snap){
 const first=snap(series[0].date),last=snap(series.at(-1).date);
 const values=new Map(last.rows.map(p=>[p.id,0]));let prior=first;
 for(let i=1;i<series.length;i++){
  const current=snap(series[i].date),growth=series[i].value/series[i-1].value;
  if(!(prior.value>0)||!Number.isFinite(growth))return {available:false,reason:'区间存在零估值或收益链接缺口'};
  for(const p of current.rows){const old=prior.rows.find(q=>q.id===p.id);if(!old||!Number.isFinite(p.profit)||!Number.isFinite(old.profit))return {available:false,reason:'产品历史成本或估值不完整'};
   values.set(p.id,values.get(p.id)*growth+(p.profit-old.profit)/prior.value);
  }prior=current;
 }
 const total=series.at(-1).value/series[0].value-1;
 const rows=last.rows.map(p=>({id:p.id,name:p.name,strategy:p.strategy,contribution:values.get(p.id)}));
 const sum=rows.reduce((n,p)=>n+p.contribution,0),residual=sum-total;
 if(!Number.isFinite(total)||Math.abs(residual)>1e-7)return {available:false,reason:'贡献合计与组合收益未通过恒等核对',residual};
 const groups=[...new Set(rows.map(p=>p.strategy))].map(name=>({name,contribution:rows.filter(p=>p.strategy===name).reduce((n,p)=>n+p.contribution,0)}));
 return {available:true,start:series[0].date,end:series.at(-1).date,rows,groups,total,sum,residual};
}
