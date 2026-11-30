import {position,day} from './analytics.mjs';
const navKey=n=>n.productId+'|'+n.date;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const relevant=t=>({productId:t.productId,accountId:t.accountId,type:t.type,date:t.date,shares:t.shares,price:t.price,amount:t.amount,fee:t.fee,performanceFee:t.performanceFee,reinvestmentAmount:t.reinvestmentAmount,exDate:t.exDate,economicDate:t.economicDate});
export function explainChanges(before,current,date){
 if(!day(date))throw Error('截止日期无效');
 if(before.metadata?.ledgerId!==current.metadata?.ledgerId||before.ledgerBasis!=='reference'||current.ledgerBasis!=='reference')throw Error('此快照不属于当前完整合并账本，不能直接比较');
 const products=[...new Map([...before.products,...current.products].map(p=>[p.id,p])).values()];
 const oldNav=new Map(before.navs.map(n=>[navKey(n),n])),oldTx=new Map(before.transactions.map(t=>[t.id,t]));
 const latestOld=new Map();for(const n of before.navs.filter(n=>n.date<=date))if(n.date>(latestOld.get(n.productId)||''))latestOld.set(n.productId,n.date);
 const forward=current.navs.filter(n=>n.date<=date&&!oldNav.has(navKey(n))&&n.date>(latestOld.get(n.productId)||''));
 const newTransactions=current.transactions.filter(t=>t.date<=date&&!oldTx.has(t.id));
 const historicalNav=current.navs.filter(n=>n.date<=date&&!forward.includes(n)&&(!oldNav.has(navKey(n))||['value','cumulativeValue'].some(k=>n[k]!==oldNav.get(navKey(n))[k])));
 const removedNav=before.navs.filter(n=>n.date<=date&&!current.navs.some(x=>navKey(x)===navKey(n)));
 const editedTransactions=current.transactions.filter(t=>t.date<=date&&oldTx.has(t.id)&&!same(relevant(t),relevant(oldTx.get(t.id))));
 const removedTransactions=before.transactions.filter(t=>t.date<=date&&!current.transactions.some(x=>x.id===t.id));
 const stages=[before,{...before,navs:[...before.navs,...forward]}, {...before,navs:[...before.navs,...forward],transactions:[...before.transactions,...newTransactions]},current];
 const snapshots=stages.map(s=>products.map(p=>({id:p.id,name:p.name,...position({...s,products},p.id,date)})));
 const sum=(rs,k)=>rs.every(r=>Number.isFinite(r[k]))?rs.reduce((s,r)=>s+r[k],0):null;
 const totals=snapshots.map(rs=>({value:sum(rs,'value'),profit:sum(rs,'profit')}));
 const delta=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)?b-a:null;
 const rows=products.map((p,i)=>({id:p.id,name:p.name,before:snapshots[0][i].profit,after:snapshots[3][i].profit,nav:delta(snapshots[0][i].profit,snapshots[1][i].profit),trade:delta(snapshots[1][i].profit,snapshots[2][i].profit),correction:delta(snapshots[2][i].profit,snapshots[3][i].profit)}));
 return {date,baselineUpdatedAt:before.metadata?.updatedAt,currentUpdatedAt:current.metadata?.updatedAt,totals,rows,counts:{forwardNav:forward.length,newTransactions:newTransactions.length,historicalNav:historicalNav.length,removedNav:removedNav.length,editedTransactions:editedTransactions.length,removedTransactions:removedTransactions.length},details:{forwardNav:forward.map(n=>({productId:n.productId,date:n.date,value:n.value})),newTransactions:newTransactions.map(t=>({...relevant(t),externalId:t.externalId})),historicalNav:historicalNav.map(n=>({productId:n.productId,date:n.date,before:oldNav.get(navKey(n))?.value??null,after:n.value})),removedNav:removedNav.map(n=>({productId:n.productId,date:n.date,value:n.value})),editedTransactions:editedTransactions.map(t=>({before:relevant(oldTx.get(t.id)),after:relevant(t)})),removedTransactions:removedTransactions.map(relevant)}};
}
