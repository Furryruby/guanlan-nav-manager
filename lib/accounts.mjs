import crypto from 'node:crypto';
export function accountView(state,accountId){
 if(!accountId||state.ledgerBasis!=='mail')return state;
 if(!state.accounts?.some(a=>a.id===accountId))throw new Error('账户不存在');
 return {...state,selectedAccountId:accountId,transactions:state.transactions.filter(t=>t.accountId===accountId),holdingSnapshots:(state.holdingSnapshots||[]).filter(t=>t.accountId===accountId)};
}
export function restoreCompleteLedger(state){
 if(state.ledgerBasis==='mail'){
  if(!Array.isArray(state.referenceTransactions)||!state.referenceTransactions.length)throw new Error('缺少完整账本备份，不能自动恢复');
  state.mailLedgerDraft={accounts:structuredClone(state.accounts||[]),transactions:structuredClone(state.transactions),holdingSnapshots:structuredClone(state.holdingSnapshots||[]),review:state.ledgerReview||{},status:'待逐项核对，未参与主账本'};
  state.transactions=structuredClone(state.referenceTransactions);
  state.accounts=[];state.holdingSnapshots=[];delete state.ledgerReview;delete state.selectedAccountId;
  state.logs||=[];state.logs.unshift({id:crypto.randomUUID(),kind:'ledger',time:new Date().toISOString(),message:'按用户要求恢复完整持仓账本；邮箱分账户记录移入待核对数据，未参与主汇总'});
 }
 state.ledgerBasis='reference';state.settings.ledgerBasis='reference';
}
export function stageMailboxLedger(state,ledger){
 const prior=state.mailLedgerDraft||{};
 const draft={ledgerBasis:'mail',accounts:prior.accounts||[],transactions:prior.transactions||[]};
 applyMailboxLedger(draft,ledger);
 state.mailLedgerDraft={...prior,accounts:draft.accounts,transactions:draft.transactions,review:draft.ledgerReview,status:'待逐项核对，未参与主账本'};
}
export function applyMailboxLedger(state,ledger){
 if(state.ledgerBasis!=='mail'){
  state.referenceTransactions=structuredClone(state.transactions);
  state.transactions=[];state.ledgerBasis='mail';
 }
 state.accounts||=[];const conflicts=[...(ledger.conflicts||[])];
 for(const a of ledger.accounts)if(!state.accounts.some(x=>x.id===a.id))state.accounts.push(a);
 for(const incoming of ledger.transactions){
  const old=state.transactions.find(t=>t.attachmentId===incoming.attachmentId);
  if(old){if(incoming.reinvestmentAmount!==undefined)old.reinvestmentAmount=incoming.reinvestmentAmount;continue;}
  const same=state.transactions.find(t=>t.accountId===incoming.accountId&&t.productId===incoming.productId&&t.date===incoming.date&&t.type===incoming.type);
  if(same){if(['shares','price','amount'].some(k=>same[k]!==incoming[k]))conflicts.push({accountId:incoming.accountId,productId:incoming.productId,date:incoming.date,reason:'同账户同日确认结果冲突'});continue;}
  state.transactions.push({...incoming,id:'mail-'+crypto.createHash('sha256').update(incoming.attachmentId).digest('hex').slice(0,24)});
 }
 state.ledgerReview={unparsed:ledger.unparsed||[],conflicts,capturedAt:ledger.capturedAt,historyComplete:false};
}
export function inferDistributionObservationDates(state){
 for(const t of state.transactions.filter(t=>t.type==='reinvest'&&!t.exDate&&!t.economicDate&&t.applicationDate)){
  const before=state.transactions.filter(x=>x.accountId===t.accountId&&x.productId===t.productId&&x.date<t.date).reduce((s,x)=>s+(['buy','reinvest'].includes(x.type)?x.shares:x.type==='sell'?-x.shares:0),0);
  if(!(before>0))continue;
  const gross=(t.reinvestmentAmount??t.shares*t.price)+(t.performanceFee||0),matches=[];let offset;
  for(const n of state.navs.filter(n=>n.productId===t.productId).sort((a,b)=>a.date.localeCompare(b.date))){if(!Number.isFinite(n.cumulativeValue))continue;
   const current=n.cumulativeValue-n.value,distribution=current-offset;
   if(offset!==undefined&&n.date>=t.applicationDate&&n.date<=t.date&&distribution>0&&Math.abs(distribution*before-gross)<.03)matches.push(n.date);
   offset=current;
  }
  if(matches.length===1){t.economicDate=matches[0];t.economicDateSource='由托管累计单位净值变化和交易分红金额交叉匹配的除息观察日，非公告日期';}
 }
}
