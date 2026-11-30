const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num=v=>Number.isFinite(v)?v.toLocaleString('zh-CN',{maximumFractionDigits:2}):'待核实';
const pct=v=>Number.isFinite(v)?num(v*100)+'%':'待核实';
let result=null,savedKind='week',savedDate='';
const table=(headers,rows)=>`<div class="table-scroll"><table><thead><tr>${headers.map(x=>`<th>${esc(x)}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(x=>`<td>${esc(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
export function periodReportPanel(end){return `<section class="card"><div class="card-head pf-filters"><h2>周报 / 月报</h2><label>报告周期<select class="control" id="report-kind" aria-label="报告周期"><option value="week" ${savedKind==='week'?'selected':''}>周报（周一至周日）</option><option value="month" ${savedKind==='month'?'selected':''}>月报（自然月）</option></select></label><label>周期内日期<input class="control" type="date" id="report-date" aria-label="报告周期内日期" value="${savedDate||end}"></label><button class="btn" data-action="pf-report-generate">生成报告预览</button><button class="btn" data-action="pf-report-download" ${result?'':'disabled'}>导出报告 HTML</button></div><div class="card-body">${result?result.body:'选择周期内任一天，生成含持仓、交易、收益、贡献和数据缺口的报告。导出独立HTML可离线查看及通过浏览器打印为PDF，仅保存本地。'}</div></section>`;}
export async function performPeriodReport(action,api,benchmarks){
 if(action==='pf-report-download'){
  if(!result)throw Error('请先生成报告');const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>${esc(result.title)}</title><style>body{font:14px/1.7 system-ui,sans-serif;margin:35px;color:#243b31}table{border-collapse:collapse;width:100%;margin:16px 0}th,td{border:1px solid #ddd;padding:7px;text-align:left}h1,h2{color:#315e49}.table-scroll{overflow:auto}@media print{body{margin:0;font-size:10px}tr{break-inside:avoid}h2{break-after:avoid}}</style><body>${result.body}</body></html>`;
  const url=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download=result.title+'.html';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return;
 }
 const kind=document.querySelector('#report-kind').value,date=document.querySelector('#report-date').value;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('请选择报告周期内日期');
 const d=new Date(date+'T00:00:00Z'),fmt=d=>d.toISOString().slice(0,10);let start,end;
 if(kind==='month'){start=date.slice(0,7)+'-01';end=fmt(new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)));}
 else{d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);start=fmt(d);d.setUTCDate(d.getUTCDate()+6);end=fmt(d);}
 const r=await api('/api/portfolio?'+new URLSearchParams({start,end,frequency:'daily',benchmark:benchmarks,rf:'.02'}));
 if(r.empty)throw Error(r.reason||'该周期没有足够估值数据');
 const title=`观澜${kind==='month'?'月报':'周报'}-${start}-${end}`,a=r.returnContribution;
 const warning=`请求周期 ${start} 至 ${end}；实际收益曲线 ${r.start} 至 ${r.end}，基准 ${benchmarks}。生成于 ${new Date().toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}（北京时间）。未完整覆盖所选周期时属于阶段报告，不能视为完整周/月结果。`;
 const body=`<h1>${title}</h1><p>${esc(warning)}</p><h2>组合摘要</h2>${table(['指标','数值'],[['期末基金市值（元）',num(r.summary.value)],['周期现金损益（元）',num(r.summary.periodProfit)],['累计现金盈亏（元）',num(r.summary.profit)],['有效观察区间收益',pct(r.metrics?.return)],['同区间基准收益',pct(r.benchmarkMetrics?.return)],['区间最大回撤',pct(Number.isFinite(r.metrics?.maxDrawdown)?-r.metrics.maxDrawdown:null)],['在持产品数',r.summary.held]])}<h2>期末持仓与历史盈亏</h2>${table(['产品','策略','份额','净值日期','单位净值','市值（元）','周期现金损益（元）','累计盈亏（元）'],r.rows.map(p=>[p.name,p.strategy,num(p.shares),p.navDate||'缺失',p.nav??'缺失',num(p.value),num(p.periodProfit),num(p.profit)]))}<h2>周期确认交易</h2>${table(['日期','产品','类型','份额','确认现金（元）'],r.transactions.map(t=>[t.date,t.productName,{buy:'申购',sell:'赎回',dividend:'现金分红',reinvest:'红利转份额'}[t.type],num(t.shares),t.type==='reinvest'?'0（内部转份额）':num(t.amount)]))}<h2>组合收益贡献</h2>${a?.available?table(['产品 / 策略','贡献（百分点）'],[...a.rows.map(p=>[p.name,num(p.contribution*100)]),['合计',num(a.total*100)]]):`<p>${esc(a?.reason||'数据不足')}</p>`}<h2>数据口径与缺口</h2><p>基金市值不含银行现金或已赎回回款余额，银行期初及结算状态待核实，不能当作总资产。现金损益按请求周期起点前至期末的差额；曲线收益与贡献从区间首个有效观察日起算，两者基期不同。净值日期逐产品展示，未披露期间可能沿用旧值，不伪造同日净值。历史账户归属和火富牛完整历史对账仍待补齐。报告保留已清仓产品损益；不是火富牛官方报表。</p>${r.notes.map(n=>`<p>${esc(n)}</p>`).join('')}`;
 savedKind=kind;savedDate=date;result={title,body};
}
