import {parse} from 'csv-parse/sync';
import crypto from 'node:crypto';
import {day,latest,position} from './analytics.mjs';
import {benchmarks} from './indices.mjs';
import {STRATEGIES,normalizeStrategy} from '../public/strategies.js';

export const schemas={
 products:{name:'产品',headers:['产品代码','产品名称','策略','基准代码','识别别名','备注','基准名称'],required:['产品代码','产品名称'],example:[['DEMO001','示例中证500指增A类','指数增强','000905','示例产品A类','示例行，请替换后导入','中证500']]},
 transactions:{name:'交易',headers:['流水号','产品代码','交易类型','确认日期','确认份额','确认单位净值','实际现金金额','费用','备注','除息日期','投资者','账户代码'],required:['流水号','产品代码','交易类型','确认日期'],example:[['DEMO-BUY-001','DEMO001','申购','2026-01-05',100000,1,100000,0,'实际现金金额为最终到账或扣款金额','','示例投资者','DEMO-ACCOUNT'],['DEMO-DIV-001','DEMO001','现金分红','2026-02-06',0,0,1000,0,'分红填实际到账金额','','示例投资者','DEMO-ACCOUNT'],['DEMO-REINV-001','DEMO001','红利转份额','2026-03-06',500,1.1,0,0,'现金金额必须填0','','示例投资者','DEMO-ACCOUNT'],['DEMO-SELL-001','DEMO001','赎回','2026-04-03',10000,1.2,11900,100,'已扣费用，不再扣100元','','示例投资者','DEMO-ACCOUNT']]},
 navs:{name:'净值',headers:['产品代码','净值日期','单位净值','来源'],required:['产品代码','净值日期','单位净值'],example:[['DEMO001','2026-01-05',1,'净值公告']]},
 indices:{name:'指数',headers:['基准代码','日期','收盘价','来源'],required:['基准代码','日期','收盘价'],example:[['000905','2026-01-05',7500,'手工补充指数日线']]}
};
export function csvText(headers,rows=[]){
 const cell=v=>{let text=String(v??'');if(/^[=+@\t\r]/.test(text))text="'"+text;return /[",\r\n]/.test(text)?`"${text.replaceAll('"','""')}"`:text;};
 return '\uFEFF'+[headers,...rows.map(r=>headers.map((h,i)=>r[i]))].map(r=>r.map(cell).join(',')).join('\r\n')+'\r\n';
}
const today=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'});
const types={申购:'buy',赎回:'sell',现金分红:'dividend',红利转份额:'reinvest'};
const number=(v,label,{required=false,positive=false}={})=>{
 if(v===''||v==null){if(required)throw new Error(`${label}不能为空`);return undefined;}
 const text=String(v).trim();if(!/^\d+(?:\.\d+)?$/.test(text))throw new Error(`${label}必须是普通数字，不带千位逗号、货币符号或公式`);
 const n=Number(text);if(!Number.isFinite(n)||n>1e12||positive&&n<=0)throw new Error(`${label}数值无效`);return n;
};
function date(v){if(!day(v)||v>today())throw new Error('日期须为不晚于今天的 YYYY-MM-DD');return v;}
function productFor(s,code){const ps=s.products.filter(p=>p.code===code);if(ps.length!==1)throw new Error('产品代码不存在或不唯一，请先导入产品');return ps[0];}
export function validateLedger(transactions){
 const balances=new Map();
 const ordered=[...transactions].sort((a,b)=>a.date.localeCompare(b.date)||(['buy','reinvest','dividend','sell'].indexOf(a.type)-['buy','reinvest','dividend','sell'].indexOf(b.type)));
 for(const t of ordered){const accountKey=(t.accountId||'')+'|'+t.productId;const balance=(balances.get(accountKey)||0)+(['buy','reinvest'].includes(t.type)?t.shares:t.type==='sell'?-t.shares:0);if(balance< -1e-6)throw new Error(`${t.date} 赎回份额超过当时可用份额`);balances.set(accountKey,balance);}
}
function txSame(a,b){return ['productId','type','date','shares','price','amount','fee','note','exDate','accountId'].every(k=>(a[k]??'')===(b[k]??''));}
export function prepareManual(type,text,state){
 const schema=schemas[type];if(!schema)throw new Error('导入类型无效');
 const raw=parse(text,{bom:true,skip_empty_lines:true,trim:true,columns:false});
 if(!raw.length)throw new Error('文件为空');
 const headers=raw.shift();if(new Set(headers).size!==headers.length)throw new Error('表头不能重复');
 for(const key of schema.required)if(!headers.includes(key))throw new Error(`缺少列：${key}`);
 for(const h of headers)if(!schema.headers.includes(h))throw new Error(`未知列：${h}，请使用对应模板`);
 const rows=[],errors=[],seen=new Map();
 const availableBenchmarks=[...benchmarks,...(state.customBenchmarks||[])];
 for(let i=0;i<raw.length;i++){
  const cells=raw[i];if(cells.every(c=>!c))continue;
  try{
   if(cells.length!==headers.length)throw new Error('列数与表头不一致');
   const r=Object.fromEntries(headers.map((h,j)=>[h,cells[j]]));let item,key,action='新增';
   if(type==='products'){
    const code=r.产品代码,name=r.产品名称;if(!/^[A-Za-z0-9_.-]{1,40}$/.test(code)||!name||name.length>150)throw new Error('产品代码限英文数字及 _ . -，产品名称必填');
    let benchmarkDefinition;
    if(r.基准代码&&!availableBenchmarks.some(b=>b.code===r.基准代码)){
     if(!/^[A-Za-z][A-Za-z0-9_.-]{1,39}$/.test(r.基准代码)||!r.基准名称||r.基准名称.length>100)throw new Error('自动指数请保留前导零；自定义基准使用字母开头的代码并填写基准名称');
     const prior=rows.find(x=>x.item.benchmark===r.基准代码)?.item.benchmarkDefinition;
     if(prior&&prior.name!==r.基准名称)throw new Error('相同自定义基准代码必须对应相同名称');
     benchmarkDefinition={code:r.基准代码,name:r.基准名称,automatic:false};
    }
    const matches=state.products.filter(p=>p.code===code);if(matches.length>1)throw new Error('现有产品代码不唯一');
    if(state.products.some(p=>p.name===name&&p.code!==code))throw new Error('同名产品已有不同代码，请先核对');
    if(r.策略&&!STRATEGIES.includes(r.策略))throw new Error('策略只填股票、期货、指数增强，留空则保留已有设置或自动判断');
    const existing=matches[0];item=normalizeStrategy({...existing,id:existing?.id||crypto.randomUUID(),code,name,strategy:r.策略||existing?.strategy||'',strategyMode:r.策略?'manual':existing?.strategyMode||'auto',benchmark:r.基准代码||existing?.benchmark||'',aliases:r.识别别名?r.识别别名.split(/[,，;；]/).map(x=>x.trim()).filter(Boolean):(existing?.aliases||[]),note:r.备注||existing?.note||''});
    key=code;action=existing?'更新设置':'新增';
    if(benchmarkDefinition)item.benchmarkDefinition=benchmarkDefinition;
   }else if(type==='transactions'){
    if(!r.流水号||r.流水号.length>100)throw new Error('流水号必填且不超过100字');
    const p=productFor(state,r.产品代码),typeKey=types[r.交易类型];if(!typeKey)throw new Error('交易类型只能是：申购、赎回、现金分红、红利转份额');
    const shares=number(r.确认份额,'确认份额',{required:typeKey!=='dividend',positive:typeKey!=='dividend'})??0;
    let price=number(r.确认单位净值,'确认单位净值',{positive:typeKey!=='dividend'});const fee=number(r.费用,'费用')??0;
    let amount=number(r.实际现金金额,'实际现金金额',{required:['dividend','reinvest'].includes(typeKey)});
    if(typeKey==='dividend'){if(shares!==0||(price??0)!==0||!(amount>0))throw new Error('现金分红份额、单位净值填0，现金金额填实际正数到账金额');price=0;}
    else if(typeKey==='reinvest'){if(amount!==0||!price)throw new Error('红利转份额现金金额须为0，确认净值须大于0');}
    else {if(!price&&!amount)throw new Error('申赎必须提供确认单位净值或实际现金金额');if(!price)price=(typeKey==='buy'?amount-fee:amount+fee)/shares;if(!(price>0))throw new Error('推算的确认单位净值无效');if(amount===undefined)amount=typeKey==='buy'?shares*price+fee:shares*price-fee;if(!(amount>0))throw new Error('申赎现金金额须大于0');}
    item={id:crypto.randomUUID(),externalId:r.流水号,productId:p.id,type:typeKey,date:date(r.确认日期),shares,price,amount,fee,note:r.备注||'',source:'标准手工交易导入'};key=item.externalId;
    if(r.除息日期){if(!['dividend','reinvest'].includes(typeKey))throw new Error('仅现金分红或红利转份额填写除息日期');item.exDate=date(r.除息日期);if(item.exDate>item.date)throw new Error('除息日期不能晚于确认日期');}
    if(state.ledgerBasis==='mail'||r.投资者||r.账户代码){if(!r.投资者||!r.账户代码)throw new Error('投资者与账户代码均须填写，账户代码使用文本保留前导零');const a=state.accounts?.find(a=>a.investor===r.投资者&&a.code===r.账户代码);item.accountId=a?.id||'acc-'+crypto.createHash('sha256').update(r.投资者+'|手工账户|'+r.账户代码).digest('hex').slice(0,16);if(!a)item.accountDefinition={id:item.accountId,investor:r.投资者,code:r.账户代码,provider:'手工账户'};}
    key=(item.accountId||'')+'|'+item.externalId;const existing=state.transactions.find(t=>t.externalId===item.externalId&&t.accountId===item.accountId);if(existing){if(!txSame(existing,item))throw new Error('相同流水号已有不同交易，请核对，不能重复覆盖');action='已存在，跳过';}
    else if(state.transactions.some(t=>t.accountId===item.accountId&&t.productId===item.productId&&t.date===item.date&&t.type===item.type&&Math.abs(t.shares-item.shares)<1e-8&&Math.abs((t.type==='reinvest'?0:(t.amount??(t.shares*t.price+(t.type==='buy'?t.fee:-t.fee))))-item.amount)<.011))throw new Error('发现相同日期、类型、份额和金额的现有交易，请勿给同一交易换流水号重复导入');
   }else if(type==='navs'){
    const p=productFor(state,r.产品代码);item={productId:p.id,date:date(r.净值日期),value:number(r.单位净值,'单位净值',{required:true,positive:true}),source:r.来源||'标准手工净值导入'};key=p.id+'|'+item.date;
    const old=state.navs.find(n=>n.productId===p.id&&n.date===item.date);if(old){if(Math.abs(old.value-item.value)>1e-8)throw new Error('同产品同日期已有不同净值，请在补录净值表单明确修订');action='已存在，跳过';}
   }else{
    if(!availableBenchmarks.some(b=>b.code===r.基准代码))throw new Error('基准代码无效，请保留前导零；自定义基准先在产品文件中建立代码和名称');
    item={code:r.基准代码,date:date(r.日期),value:number(r.收盘价,'收盘价',{required:true,positive:true}),source:r.来源||'标准手工指数导入',fetchedAt:new Date().toISOString()};key=item.code+'|'+item.date;
    const old=state.indexPoints.find(n=>n.code===item.code&&n.date===item.date);if(old){if(Math.abs(old.value-item.value)>1e-8)throw new Error('同指数同日期已有不同价格，请先核对来源');action='已存在，跳过';}
   }
   if(type==='products'&&rows.some(x=>x.item.name===item.name))throw new Error('文件内产品名称重复，请区分份额类别');
   if(type==='transactions'&&rows.some(x=>x.item.accountId===item.accountId&&x.item.productId===item.productId&&x.item.date===item.date&&x.item.type===item.type&&Math.abs(x.item.shares-item.shares)<1e-8&&Math.abs(x.item.amount-item.amount)<.011))throw new Error('文件中存在相同日期、类型、份额和金额的交易，请合并重复行');
   if(seen.has(key))throw new Error(`文件中重复键，与第${seen.get(key)}行重复`);seen.set(key,i+2);
   rows.push({line:i+2,action,item});
  }catch(e){errors.push({line:i+2,message:e.message});}
 }
 if(!rows.length&&!errors.length)errors.push({line:2,message:'请至少填写一行数据'});
 if(type==='transactions'&&!errors.length){try{validateLedger([...state.transactions,...rows.filter(r=>r.action==='新增').map(r=>r.item)]);}catch(e){errors.push({line:0,message:e.message});}}
 return {type,name:schema.name,rows,errors,canCommit:rows.length>0&&!errors.length,counts:{valid:rows.length,errors:errors.length,add:rows.filter(r=>r.action==='新增').length,update:rows.filter(r=>r.action==='更新设置').length,skip:rows.filter(r=>r.action==='已存在，跳过').length}};
}
export function applyManual(result,state){
 if(!result.canCommit)throw new Error('请修正全部错误后再导入');
 for(const {action,item} of result.rows){if(action==='已存在，跳过')continue;
  if(result.type==='products'){
   const {benchmarkDefinition,...p}=item;
   if(benchmarkDefinition){state.customBenchmarks||=[];if(!state.customBenchmarks.some(b=>b.code===benchmarkDefinition.code))state.customBenchmarks.push(benchmarkDefinition);}
   const i=state.products.findIndex(p=>p.code===item.code);if(i<0)state.products.push(p);else state.products[i]=p;
  }
  if(result.type==='transactions'){const {accountDefinition,...transaction}=item;if(accountDefinition){state.accounts||=[];if(!state.accounts.some(a=>a.id===accountDefinition.id))state.accounts.push(accountDefinition);}state.transactions.push(transaction);}
  if(result.type==='navs')state.navs.push({...item,confirmedAt:new Date().toISOString()});
  if(result.type==='indices')state.indexPoints.push(item);
 }
 return result.counts;
}
export function coverage(state,reference){
 const rows=state.products.map(p=>{
  const ns=state.navs.filter(n=>n.productId===p.id).sort((a,b)=>a.date.localeCompare(b.date));
  const ts=state.transactions.filter(t=>t.productId===p.id).sort((a,b)=>a.date.localeCompare(b.date));
  const ps=position(state,p.id),idx=state.indexPoints.filter(i=>i.code===p.benchmark),missingFlows=ts.filter(t=>t.type!=='reinvest'&&!latest(idx,t.date)).map(t=>t.date);
  const ref=reference?.products.find(r=>r.code===p.code),mailSample=ref&&state.candidates.some(c=>c.status!=='rejected'&&c.productId===p.id&&c.date===ref.date&&Math.abs(c.value-ref.value)<.00005);
  const gaps=[];
  if(ts.some(t=>['dividend','reinvest'].includes(t.type)&&!(t.exDate||t.economicDate)))gaps.push('分红缺少除息日期，历史曲线可能出现确认时差');
  if(!ns.length)gaps.push('缺少净值');
  if(ts.length&&!latest(ns,ts[0].date))gaps.push('首次交易当日或以前缺少净值');
  if(ps.shares>0&&!p.benchmark)gaps.push('需指定基准');
  if(ps.shares>0&&p.benchmark&&missingFlows.length)gaps.push('指数未覆盖部分现金流日期');
  if(ref&&!mailSample)gaps.push('参考日期未找到邮箱样本');
  return {productId:p.id,name:p.name,code:p.code,held:ps.shares>0,transactions:ts.length,navs:ns.length,navStart:ns[0]?.date||null,navEnd:ns.at(-1)?.date||null,firstTransaction:ts[0]?.date||null,benchmark:p.benchmark||'',missingIndexDates:[...new Set(missingFlows)],mailSample:!!mailSample,gaps};
 });
 return {asOf:today(),rows,counts:{products:rows.length,held:rows.filter(r=>r.held).length,missingBenchmark:rows.filter(r=>r.held&&!r.benchmark).length,missingInitialNav:rows.filter(r=>r.transactions&&r.gaps.includes('首次交易当日或以前缺少净值')).length,missingMailSample:rows.filter(r=>!r.mailSample).length},note:'覆盖报告只核对现有记录的字段、日期与来源。未录入的持仓或交易需要以你的完整清单确认，现有17笔交易不证明所有投资已完整。'};
}
