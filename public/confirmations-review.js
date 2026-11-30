const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=v=>Number.isFinite(v)?v.toLocaleString('zh-CN',{maximumFractionDigits:2}):'—';
const types={buy:'申购',sell:'赎回',dividend:'现金分红',reinvest:'红利转份额'};
let showAll=false;
export function confirmationReview(state){
 const draft=state.mailLedgerDraft||{},rows=(draft.transactions||[]).map(t=>{
 const account=(draft.accounts||[]).find(a=>a.id===t.accountId)||{},product=state.products.find(p=>p.id===t.productId);
 const same=state.transactions.find(x=>x.attachmentId&&x.attachmentId===t.attachmentId||x.productId===t.productId&&x.date===t.date&&x.type===t.type&&Math.abs(x.shares-t.shares)<1e-6&&Math.abs((x.amount??0)-(t.amount??0))<.011);
 const suspicious=state.transactions.some(x=>x.productId===t.productId&&x.type===t.type&&!same&&(x.date===t.date||Math.abs(x.shares-t.shares)<1e-6&&Math.abs((x.amount??0)-(t.amount??0))<.011));
 const delta=t.type==='sell'?-t.shares:['buy','reinvest'].includes(t.type)?t.shares:0;
 const related=state.transactions.filter(x=>x.productId===t.productId),balance=tx=>tx.reduce((s,x)=>s+(['buy','reinvest'].includes(x.type)?x.shares:x.type==='sell'?-x.shares:0),0);
 const before=balance(related.filter(x=>x.date<=t.date));let running=0,negative=false;
 for(const x of [...related,t].sort((a,b)=>a.date.localeCompare(b.date))){running+=['buy','reinvest'].includes(x.type)?x.shares:x.type==='sell'?-x.shares:0;if(running< -1e-6)negative=true;}
 const blocked=!product||!types[t.type]||!Number.isFinite(t.amount)||t.amount<0||!t.attachmentId||t.provisional||negative||suspicious;
 return {t,account,product,same,blocked,before,after:before+delta,remaining:balance(related)+delta,cash:t.type==='buy'?-t.amount:['sell','dividend'].includes(t.type)?t.amount:0,reason:same?'已入账/高度疑似重复':t.provisional?'临时确认，待正式原件':negative?'插入后历史份额出现负数':suspicious?'同产品已有同日或同份额金额交易，需人工比对':blocked?'字段或来源不完整':'待逐项审核'};
 });
 const shown=rows.filter(r=>showAll||!r.same);
 return `<section class="card"><div class="card-head"><div><h2>交易确认单待入账</h2><div class="subtitle">草稿 ${rows.length} 笔 · 已入账/疑似重复 ${rows.filter(r=>r.same).length} · 待核查 ${rows.filter(r=>!r.same).length}</div></div><button class="btn" data-action="confirmations-toggle">${showAll?'隐藏重复':'显示重复'}</button></div><div class="table-scroll"><table><thead><tr><th>产品 / 投资者</th><th>申请 / 确认日期</th><th>业务 / 净额 / 份额</th><th>核对状态</th><th>预览与原件</th></tr></thead><tbody>${shown.slice(0,200).map(r=>`<tr><td>${esc(r.product?.name||r.t.productId)}<small>${esc(r.account.investor||'投资者待核实')} · ${esc(r.account.provider||'')}</small><small>账户 ${esc(r.account.code==='待补充'?'待补充':r.account.code?'尾号'+r.account.code.slice(-4):'待补充')}</small></td><td>${esc(r.t.applicationDate||'—')}<small>${esc(r.t.date)}</small></td><td>${types[r.t.type]||'待识别'}<small>净额 ${fmt(r.t.amount)} 元</small><small>份额 ${fmt(r.t.shares)}</small></td><td>${r.reason}</td><td><details><summary>查看入账影响</summary><p>按当前完整合并主账逐笔独立预览：确认日已有份额 ${fmt(r.before)} → ${fmt(r.after)}；插入后最新份额 ${fmt(r.remaining)}。${r.same?'检测到重复，此假设不应执行。':''}</p><p>该笔外部现金流 ${fmt(r.cash)} 元；申购为负，赎回/现金分红为正，红利转份额为0。金额为确认净额，不重复扣费。</p><p>成交净值 ${fmt(r.t.price)}；交易费 ${fmt(r.t.fee)}；业绩报酬 ${fmt(r.t.performanceFee||0)}。不是分账户余额，不代表可按此草稿切换账本。</p></details>${r.t.attachmentId?`<a href="/api/attachments/${esc(r.t.attachmentId)}">下载确认单 ↗</a>`:''} <button class="btn" data-action="confirmation-review" data-id="${esc(r.t.id)}" ${r.same||r.blocked?'disabled':''}>核对并填写入账</button></td></tr>`).join('')||'<tr><td colspan="5">暂无待审核交易；可切换显示重复记录。新确认单随邮箱解析进入草稿。</td></tr>'}</tbody></table></div><div class="card-foot">每笔预览独立假设插入当前账本，不合并多笔草稿。最多展示200条，原草稿完整保留。重复、临时确认、负份额或同日交易疑点禁止快捷入账。必须核对原件及流水号、账户归属后，在交易表单勾选审核再提交；不会自动录入任何草稿。格式未识别的确认单仍需人工补录。</div></section>`;
}
export function toggleConfirmations(){showAll=!showAll;}
