import crypto from 'node:crypto';
import pdf from 'pdf-parse/lib/pdf-parse.js';
import {asDate} from './parsers.mjs';
const english=['Net amount of confirmation','Today Transaction confirmation','Transaction Account','Fund Account','Investor Name','Investor Profile','Fund Name','Fund Code','Fund Manager','Distributor','Application Date','Confirmation Date','Business Type','Confirmed Status','Applied Amount','Applied Shares','Confirmed Amount','Confirmed Shares','NAV per Share','Transaction Fee','Performance Fee'];
const norm=s=>s.replace(/私募证券投资基金|私募投资基金|证券投资基金|私募基金/g,'').replace(/\s/g,'');
export async function parseConfirmation(buffer,filename,products){
 if(!/确认.*\.pdf$/i.test(filename))return null;
 let text=(await pdf(buffer)).text.replace(/\s/g,'');
 for(const label of english.sort((a,b)=>b.length-a.length))text=text.replaceAll(label.replace(/\s/g,''),'');
 const part=(a,b)=>{const i=text.indexOf(a);if(i<0)return '';const tail=text.slice(i+a.length);return (b?tail.slice(0,tail.indexOf(b)>=0?tail.indexOf(b):0):tail).replace(/^[：:]/,'');};
 const number=(a,b)=>{const v=part(a,b).match(/\d[\d,]*(?:\.\d+)?/);return v?Number(v[0].replaceAll(',','')):undefined;};
 let investor=part('投资者名称','投资者类型'),accountCode=part('投资者基金账号','投资者交易账号'),provider='招商证券托管';
 let name=part('基金名称','基金代码'),code=part('基金代码','管理人'),date=asDate(part('确认日期','业务类型')),applicationDate=asDate(part('申请日期','确认日期'));
 let shares=number('确认份额','确认净额'),amount=number('确认净额','单位净值'),price=number('单位净值','手续费用'),fee=number('手续费用','业绩报酬')||0;
 let type=/赎回/.test(part('业务类型','确认状态'))?'sell':/分红/.test(part('业务类型','确认状态'))?(shares>0?'reinvest':'dividend'):/申购/.test(part('业务类型','确认状态'))?'buy':'';
 if(text.includes('基金投资人份额确认函')&&!text.includes('基金交易确认函'))return null;
 if(text.includes('国泰海通')&&text.includes('基金交易确认函')){
  provider='国泰海通证券托管';name=part('基金名称','基金代码');code=part('基金代码',text.includes('份额级别')?'份额级别':'币种');investor=part('投资人名称','投资人类型');accountCode=part('基金账号','交易账号');
  date=asDate(part('确认日期','确认状态'));applicationDate=asDate(part('申请日期',text.includes('申请金额')?'申请金额':'申请份额'));shares=number('确认份额','总费用');amount=number('确认净额','净值日期');price=number('单位净值','确认金额全额');fee=number('总费用',text.includes('交易费用')?'交易费用':'交易费')||0;type=/申购/.test(part('业务类型','销售商'))?'buy':/赎回/.test(part('业务类型','销售商'))?'sell':'';
 }
 if(text.includes('申购确认信息')&&text.includes('委托人名称')){
  provider='华泰证券托管';name=part('产品名称','产品代码');code=part('产品代码','币种');investor=part('委托人名称','确认金额');accountCode='';
  amount=number('确认金额','申请金额');shares=number('确认份额','申请日期');price=number('单位净值','证件号码');date=asDate(part('确认日期','证件类型'));applicationDate=asDate(part('申请日期','确认日期'));type='buy';fee=number('交易费','产品管理人')||0;
 }
 const product=products.find(p=>p.code===code)||products.find(p=>norm(p.name)===norm(name));
 if(!product||!investor||!date||!type||!Number.isFinite(shares)||!Number.isFinite(amount)||!Number.isFinite(price))return {filename,error:'确认单格式或产品/投资者字段未识别，需人工补录'};
 if(!['已确认','申购确认信息','确认成功'].some(x=>text.includes(x)))return {filename,error:'确认状态不明确'};
 if(type==='reinvest')amount=0;
 if((type!=='dividend'&&(!(shares>0)||!(price>0)))||(['buy','sell','dividend'].includes(type)&&!(amount>0)))return {filename,error:'确认金额、份额或净值无效'};
 const accountId='acc-'+crypto.createHash('sha256').update(investor+'|'+provider+'|'+accountCode).digest('hex').slice(0,16);
 const applied=number('申请金额','申请份额');
 return {account:{id:accountId,investor,provider,code:accountCode||'待补充',needsAccountCode:!accountCode},transaction:{id:crypto.randomUUID(),productId:product.id,accountId,type,date,applicationDate,shares,price,amount,fee,reinvestmentAmount:type==='reinvest'&&Number.isFinite(applied)&&Math.abs(applied-shares*price)<.02?applied:undefined,performanceFee:number('业绩报酬','说明')||0,source:filename,note:'邮箱交易确认单；未使用火富牛份额',provisional:/实时|当日交易确认/.test(text)}};
}
