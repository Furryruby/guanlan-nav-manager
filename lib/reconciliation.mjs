import {position} from './analytics.mjs';
const number=v=>{const s=String(v??'').replaceAll(',','').trim();return /^[-+]?\d+(\.\d+)?$/.test(s)?Number(s):null;};
export function reconcile(state,snapshot){
 const date='2026-10-23',types={'申购':'buy','赎回':'sell','现金分红':'dividend','红利再投':'reinvest','红利转份额':'reinvest'};
 const holdings=snapshot.tables[1].filter(r=>state.products.some(p=>p.name===r[3])).map(r=>{const p=state.products.find(p=>p.name===r[3]),local=position(state,p.id,date),ref={shares:number(r[7]),nav:number(r[5]),navDate:r[6],value:number(r[8]),unrealized:number(r[13]),cost:number(r[14])};
 const shareImpact=ref.nav!=null&&ref.shares!=null?(local.shares-ref.shares)*ref.nav:null,navImpact=local.nav&&ref.nav!=null?local.shares*(local.nav.value-ref.nav):null;
 return {code:p.code,name:p.name,reference:ref,local:{shares:local.shares,nav:local.nav?.value??null,navDate:local.nav?.date,value:local.value,cost:local.remainingCost,unrealized:local.unrealizedProfit,profit:local.profit},shareImpact,navImpact,reasons:[Math.abs(local.shares-ref.shares)>.01?'份额不同：先查申赎和红利转份额':null,local.nav?.date!==ref.navDate?'估值日期不同：不能称为同日净值差':null,Math.abs((local.nav?.value??0)-ref.nav)>.00005?'估值不同：核对虚拟净值及来源':null].filter(Boolean)};});
 const refTx=snapshot.tables[2].filter(r=>types[r[2]]).map((r,i)=>({id:'ref-'+i,productId:state.products.find(p=>p.name===r[1])?.id,name:r[1],type:types[r[2]],applicationDate:r[3],date:r[4],amount:number(r[5]),shares:number(r[6]),price:number(r[7])}));
 const localTx=state.transactions.filter(t=>t.date<=date),used=new Set();
 const differences=refTx.map(r=>{let match=localTx.find(t=>!used.has(t.id)&&t.productId===r.productId&&t.type===r.type&&t.date===r.date&&Math.abs(t.shares-r.shares)<.01&&Math.abs((t.amount??0)-(r.amount??0))<.011);if(match){used.add(match.id);return null;}return {status:'快照交易未精确匹配',reference:r,local:null};}).filter(Boolean);
 for(const t of localTx.filter(t=>!used.has(t.id)))differences.push({status:'本地新增或字段不同',reference:null,local:{...t,name:state.products.find(p=>p.id===t.productId)?.name}});
 const sum=(items,key)=>items.reduce((s,r)=>s+(Number.isFinite(r[key])?r[key]:0),0),cash=(tx,type)=>sum(tx.filter(t=>t.type===type),'amount');
 const refValue=sum(holdings.map(h=>h.reference),'value'),localValue=sum(holdings.map(h=>h.local),'value');
 return {date,capturedAt:snapshot.capturedAt,source:snapshot.url,holdings,differences,referenceTransactionCount:refTx.length,localTransactionCount:localTx.length,totals:{reference:{value:refValue,bought:cash(refTx,'buy'),proceeds:cash(refTx,'sell'),dividends:cash(refTx,'dividend'),profit:refValue+cash(refTx,'sell')+cash(refTx,'dividend')-cash(refTx,'buy')},local:{value:localValue,bought:cash(localTx,'buy'),proceeds:cash(localTx,'sell'),dividends:cash(localTx,'dividend'),profit:localValue+cash(localTx,'sell')+cash(localTx,'dividend')-cash(localTx,'buy')}}};
}
