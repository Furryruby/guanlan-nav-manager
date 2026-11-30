import {position,day} from './analytics.mjs';
import {portfolioReport} from './portfolio-report.mjs';
export function returnMethods(state,end){
 if(!day(end))throw Error('截止日期无效');
 const dates=[...new Set([...state.navs.map(n=>n.date),...state.transactions.map(t=>t.date),...state.transactions.map(t=>t.exDate||t.economicDate).filter(Boolean)])].filter(d=>d<=end).sort();
 let prev=0,units=0,factor=1,beginFactor=1,started=false,invalid=false,beginInvalid=false;const points=[],issues=[];
 for(const date of dates){
  const positions=state.products.map(p=>position(state,p.id,date));
  if(positions.some(p=>!Number.isFinite(p.value))){if(started)invalid=true;issues.push({date,reason:'持仓或净值不完整'});continue;}
  const value=positions.reduce((s,p)=>s+p.value,0),tx=state.transactions.filter(t=>t.date===date),flow=tx.reduce((s,t)=>s+(t.type==='buy'?(t.amount??t.shares*t.price+(t.fee||0)):t.type==='sell'?-(t.amount??t.shares*t.price-(t.fee||0)):t.type==='dividend'?-t.amount:0),0);
  if(!started){if(value<=0)continue;started=true;units=value;prev=value;points.push({date,value,flow,nav:1,units,endReturn:0,beginNav:1,beginReturn:0,first:true});continue;}
  if(invalid){prev=value;continue;}
  const preFlow=value-flow,denominator=prev+flow;
  if(!(prev>0)||!(preFlow>0)||!(units>0)){invalid=true;issues.push({date,reason:'资产归零或现金流调整后非正，无法连续份额化；需核实估值与现金流时点'});prev=value;continue;}
  const r=preFlow/prev-1;factor*=1+r;const newNav=preFlow/units;units+=flow/newNav;
  if(denominator>0&&!beginInvalid)beginFactor*=value/denominator;else {beginInvalid=true;issues.push({date,reason:'日初现金流假设下分母非正，敏感性曲线不再延续'});}
  points.push({date,value,flow,preFlow,nav:newNav,units,endReturn:r,beginNav:beginInvalid?null:beginFactor,beginReturn:beginInvalid?null:value/denominator-1,identityResidual:value-units*newNav,linkResidual:factor-newNav,staleProducts:state.products.filter((p,i)=>positions[i].shares>0&&positions[i].nav?.date!==date).length});prev=value;
 }
 const first=points[0],last=points.at(-1),report=first?portfolioReport(state,{start:first.date,end,frequency:'weekly',benchmark:'000852',rf:.02}):null;
 return {requestedEnd:end,start:first?.date,end:last?.date,points,issues,valid:started&&!invalid,beginValid:started&&!beginInvalid&&!invalid,nav:invalid?null:last?.nav,return:invalid?null:(last?.nav??1)-1,beginReturn:invalid||beginInvalid?null:beginFactor-1,weightedAnnual:report?.summary?.weightedAnnual??null,weightedPeriod:report?.summary?.weightedPeriod??null,maxIdentityResidual:points.length?Math.max(...points.map(p=>Math.abs(p.identityResidual||0))):null,maxLinkResidual:points.length?Math.max(...points.map(p=>Math.abs(p.linkResidual||0))):null,scope:'仅基金持仓及已明确在途分配；不含银行现金账户',notes:['首个有效观察点归一为1，初始组合份额取该点市值，不能解释为法律份额。','申购为流入，赎回/现金分红为流出，红利转份额为内部变化。','日末假设：收益=(期末市值-净流入)/期初市值-1；在调整后净值上增减模拟组合份额。','日初假设：收益=期末市值/(期初市值+净流入)-1，仅作时点敏感性对照。','同日净流入合并；未知真实成交/收付时点，不声称精确日内TWR。','未公告日期沿用最近净值，非同步估值会影响结果。银行结算现金与完整账户历史缺口仍未解决。']};
}
