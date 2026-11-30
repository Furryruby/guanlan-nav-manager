const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const days=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/86400000);
const add=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
let currentState,redraw,filter='all',order='overdue',storageKey,rules={};
const labels={missing:'无有效净值',unknown:'频率待设置',late:'待核查逾期',current:'未超期'};
function rows(state){
 const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'});
 return state.summary.products.filter(p=>p.shares>1e-8).map(p=>{
  const all=state.navs.filter(n=>n.productId===p.id&&Number.isFinite(n.value)&&n.value>0&&/^\d{4}-\d{2}-\d{2}$/.test(n.date));
  const navs=[...new Map(all.filter(n=>n.date<=today).sort((a,b)=>a.date.localeCompare(b.date)).map(n=>[n.date,n])).values()];
  const latest=navs.at(-1),recent=navs.slice(-61),gaps=recent.slice(1).map((n,i)=>days(recent[i].date,n.date)),sorted=[...gaps].sort((a,b)=>a-b);
  const inferred=gaps.length>=5?Math.max(1,Math.round((sorted[Math.floor((sorted.length-1)/2)]+sorted[Math.floor(sorted.length/2)])/2)):null;
  const rule=rules[p.id]||{},interval=rule.interval||inferred,grace=rule.grace??2;
  const due=latest&&interval?add(latest.date,interval+grace):null,overdue=due?Math.max(0,days(due,today)):null;
  const status=!latest?'missing':!interval?'unknown':overdue>0?'late':'current';
  return {id:p.id,name:p.name,code:p.code,latest,interval,inferred,grace,due,overdue,status,age:latest?days(latest.date,today):null,
   gaps:interval?gaps.filter(g=>g>interval+grace).length:null,gapDetails:interval?gaps.flatMap((g,i)=>g>interval+grace?[`${recent[i].date} 至 ${recent[i+1].date}：间隔 ${g} 天`]:[]):[],samples:gaps.length,future:all.filter(n=>n.date>today).length,
   pending:state.candidates.filter(c=>c.productId===p.id&&c.status==='pending').length};
 });
}
export function renderCoverage(state,onChange){
 currentState=state;redraw=onChange;const key='guanlan.coverage.'+(state.runtime?.ledgerId||'main');
 if(key!==storageKey){storageKey=key;try{rules=JSON.parse(localStorage.getItem(key)||'{}')||{};}catch{rules={};}}
 const all=rows(state),shown=all.filter(r=>filter==='all'||(filter==='attention'?r.status!=='current':r.status===filter));
 shown.sort((a,b)=>order==='name'?a.name.localeCompare(b.name,'zh-CN'):order==='date'?(a.latest?.date||'').localeCompare(b.latest?.date||''):(b.overdue??(b.status==='missing'?1e6:0))-(a.overdue??(a.status==='missing'?1e6:0))||b.age-a.age);
 const count=s=>all.filter(r=>r.status===s).length;
 return `<section class="card coverage-card"><div class="card-head"><div><h2>产品更新覆盖表 <span class="muted">${all.length} 个持仓</span></h2><div class="subtitle">北京时间 ${new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'})} · 未超期 ${count('current')} · 待核查逾期 ${count('late')} · 频率待设置 ${count('unknown')} · 无净值 ${count('missing')}</div></div><div class="actions"><select class="control" id="coverage-filter" aria-label="覆盖状态筛选">${[['all','全部持仓'],['attention','需要关注'],...Object.entries(labels)].map(([v,t])=>`<option value="${v}" ${filter===v?'selected':''}>${t}</option>`).join('')}</select><select class="control" id="coverage-order" aria-label="覆盖表排序">${[['overdue','逾期优先'],['date','净值日期从旧到新'],['name','产品名称']].map(([v,t])=>`<option value="${v}" ${order===v?'selected':''}>${t}</option>`).join('')}</select></div></div>
 <div class="table-scroll"><table><thead><tr><th>持仓产品</th><th>最新确认净值 / 日期</th><th>距今</th><th>预期频率（自然日）</th><th>宽限（天）</th><th>宽限后检查日</th><th>状态 / 逾期天数</th><th>历史间隔缺口</th><th>待确认 / 来源</th></tr></thead><tbody>${shown.map(r=>`<tr><td><strong>${esc(r.name)}</strong><small>${esc(r.code)}</small></td><td>${r.latest?r.latest.value.toLocaleString('zh-CN',{maximumFractionDigits:6}):'—'}<small>${r.latest?.date||'无有效净值'}</small></td><td>${r.age==null?'—':r.age+' 天'}</td><td><select class="control" data-coverage-rule="interval" data-id="${esc(r.id)}" aria-label="${esc(r.name)}更新频率">${[['','自动推断'],[1,'每日 / 1天'],[7,'每周 / 7天'],[14,'两周 / 14天'],[30,'每月 / 30天'],[90,'每季 / 90天']].map(([v,t])=>`<option value="${v}" ${(rules[r.id]?.interval||'')==v?'selected':''}>${t}</option>`).join('')}</select><small>${rules[r.id]?.interval?'手动设定':r.inferred?'历史推断约 '+r.inferred+' 天':'不足5个间隔，无法推断'}</small></td><td><select class="control" data-coverage-rule="grace" data-id="${esc(r.id)}" aria-label="${esc(r.name)}公告宽限">${[0,1,2,3,5,7,10,14,30].map(n=>`<option value="${n}" ${r.grace===n?'selected':''}>${n} 天</option>`).join('')}</select></td><td>${r.due||'—'}</td><td><span class="tag ${r.status==='current'?'green':''}">${labels[r.status]}</span><small>${r.overdue>0?'超期 '+r.overdue+' 天':'—'}</small>${r.future?'<small>另有未来日期，未用于覆盖判断</small>':''}</td><td>${r.gaps==null?'—':r.gaps+' 处'}<small>最近 ${r.samples} 个间隔</small>${r.gapDetails.length?`<details><summary>查看间隔</summary><small>${r.gapDetails.map(esc).join('<br>')}</small></details>`:''}</td><td>${r.pending} 条待确认<small title="${esc(r.latest?.source)}">${esc((r.latest?.source||'—').slice(0,32))}</small>${r.latest?.attachmentId?`<a href="/api/attachments/${esc(r.latest.attachmentId)}">查看原件 ↗</a>`:''}</td></tr>`).join('')||'<tr><td colspan="9">暂无符合条件的持仓</td></tr>'}</tbody></table></div>
 <div class="card-foot">历史频率取最近至多60个净值日期间隔的中位数，至少需要5个间隔；日期相同只计一次。检查日＝最新估值日＋频率＋公告宽限，检查日当天不算逾期。历史间隔大于频率＋宽限计为疑似缺口，未接入节假日日历，不等于确定漏抓。待确认净值不参与覆盖计算。频率与宽限仅保存在当前浏览器，不修改账本，也不代表管理人的披露承诺。</div></section>`;
}
document.addEventListener('change',e=>{
 const el=e.target;if(el.id==='coverage-filter')filter=el.value;else if(el.id==='coverage-order')order=el.value;
 else if(el.dataset.coverageRule&&currentState){
  const {id,coverageRule}=el.dataset;if(!currentState.summary.products.some(p=>p.id===id))return;
  const value=Number(el.value),allowed=coverageRule==='interval'?[1,7,14,30,90]:[0,1,2,3,5,7,10,14,30];
  if(el.value!==''&&!allowed.includes(value))return;
  rules[id]={...rules[id]};if(el.value==='')delete rules[id][coverageRule];else rules[id][coverageRule]=value;
  try{localStorage.setItem(storageKey,JSON.stringify(rules));}catch{alert('浏览器未能保存覆盖设置，本次页面内仍有效。');}
 }else return;void redraw?.();
});
