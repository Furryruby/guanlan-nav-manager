import ExcelJS from 'exceljs';
import pdf from 'pdf-parse/lib/pdf-parse.js';
import {parse} from 'csv-parse/sync';
import {day} from './analytics.mjs';
import crypto from 'node:crypto';
import XLSX from 'xlsx';

export function asDate(value){
  if(value instanceof Date) return value.toISOString().slice(0,10);
  if(typeof value==='number'&&value>30000&&value<80000) return new Date(Date.UTC(1899,11,30)+Math.round(value)*86400000).toISOString().slice(0,10);
  const m=String(value??'').match(/(20\d{2})[年/\.\-](\d{1,2})[月/\.\-](\d{1,2})日?/);
  const compact=String(value??'').match(/\b(20\d{2})(\d{2})(\d{2})\b/);
  const parts=m||compact; if(!parts)return null;
  const date=`${parts[1]}-${parts[2].padStart(2,'0')}-${parts[3].padStart(2,'0')}`; return day(date)?date:null;
}
function scalar(v){return v&&typeof v==='object'?(v.result??v.text??v.richText?.map(t=>t.text).join('')??''):v;}
const norm=s=>String(s??'').replace(/[\s（）()]/g,'').toLowerCase();
const fundNorm=s=>norm(s).replace(/私募证券投资基金|证券投资基金|私募投资基金|私募基金/g,'').replace(/([abcd])类?$/,'$1类');
function candidate(name,date,value,source,products,context=''){
  const rawName=String(name??'').trim();
  const combined=`${rawName} ${context} ${source}`;
  let matches=products.filter(p=>p.code&&combined.includes(p.code));
  if(!matches.length)matches=products.filter(p=>[p.name,...(p.aliases||[])].some(a=>a&&fundNorm(rawName)===fundNorm(a)));
  if(!matches.length){
    const ranked=products.map(p=>({p,score:Math.max(0,...[p.name,...(p.aliases||[])].filter(a=>a&&fundNorm(combined).includes(fundNorm(a))).map(a=>fundNorm(a).length))}));
    const best=Math.max(0,...ranked.map(x=>x.score)); matches=best?ranked.filter(x=>x.score===best).map(x=>x.p):[];
  }
  const product=matches.length===1?matches[0]:null;
  const num=Number(String(value).replace(/,/g,''));
  if(!date||!Number.isFinite(num)||num<=0||num>1000000)return null;
  return {id:crypto.randomUUID(),productId:product?.id||'',rawName,date,value:num,source,status:'pending',note:matches.length>1?'产品名称匹配到多个产品，请手动选择':!product?'请选择对应产品':'请核对原始附件；累计净值不会作为单位净值导入',context:context.slice(0,500)};
}
export function parseRows(rows,source,products,context=''){
  const result=[];
  for(let h=0;h<Math.min(rows.length,40);h++){
    const headers=rows[h].map(norm);
    const dateCol=headers.findIndex(x=>/净值日期|估值日期|截止日期|交易日期|业务日期|估值基准日|^日期$|^date$/.test(x));
    const valueCol=headers.findIndex(x=>!x.includes('累计')&&/单位净值|份额净值|^净值$|^nav$|^value$/.test(x));
    const nameCol=headers.findIndex(x=>/产品名称|基金名称|产品简称|基金简称|^产品$|^name$/.test(x));
    const codeCol=headers.findIndex(x=>/产品代码|基金代码|备案编码|^code$/.test(x));
    if(valueCol<0)continue;
    const title=rows.slice(0,h).flat().join(' ');
    for(const row of rows.slice(h+1)){
      const date=dateCol>=0?asDate(row[dateCol]):asDate(title)||asDate(context);
      const c=candidate(nameCol>=0?row[nameCol]:title,date,row[valueCol],source,products,`${context} ${title} ${codeCol>=0?row[codeCol]:''}`);
      if(c){const cumulativeCol=headers.findIndex(x=>/^累计单位净值$|^累计净值$/.test(x));const cumulative=Number(String(row[cumulativeCol]??'').replaceAll(',',''));if(cumulativeCol>=0&&Number.isFinite(cumulative)&&cumulative>=c.value)c.cumulativeValue=cumulative;result.push(c);}
    }
    if(result.length)break;
  }
  return result;
}
export function parseText(text,source,products,context=''){
  const result=[]; const lines=text.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  for(let i=0;i<lines.length;i++){
    const window=lines.slice(Math.max(0,i-2),i+3).join(' ');
    const m=lines[i].match(/(?:单位净值|份额净值)\s*[:：]?\s*(\d+(?:\.\d+)?)/);
    if(!m)continue;
    const date=asDate(window)||asDate(text)||asDate(context);
    const c=candidate('',date,m[1],source,products,`${context} ${window}`);
    if(c)result.push(c);
  }
  return result;
}
export async function parseFile(buffer,filename,products,context=''){
  const lower=filename.toLowerCase();let candidates=[];let warnings=[];
  if(/申购确认|赎回确认|分红确认|确认单|业绩报酬流水/.test(filename))return {candidates:[],warnings:[]};
  if(lower.endsWith('.xlsx')){
    const book=new ExcelJS.Workbook();await book.xlsx.load(buffer);
    book.eachSheet(sheet=>{const rows=[];sheet.eachRow({includeEmpty:true},row=>rows.push(Array.from({length:row.cellCount},(_,i)=>scalar(row.getCell(i+1).value))));candidates.push(...parseRows(rows,filename,products,`${context} ${sheet.name}`));});
  }else if(lower.endsWith('.csv')){
    const text=buffer.toString('utf8');candidates=parseRows(parse(text,{bom:true,relax_column_count:true,skip_empty_lines:true}),filename,products,context);
  }else if(lower.endsWith('.xls')){
    const book=XLSX.read(buffer,{type:'buffer',cellDates:true});
    for(const name of book.SheetNames)candidates.push(...parseRows(XLSX.utils.sheet_to_json(book.Sheets[name],{header:1,defval:''}),filename,products,`${context} ${name}`));
  }else if(lower.endsWith('.pdf')){
    const doc=await pdf(buffer);candidates=parseText(doc.text,filename,products,context);
    if(!candidates.length)warnings.push('PDF 未识别到带“单位净值”标签的文本；扫描件或复杂表格请人工录入，目前未接入 OCR。');
  }else if(lower.endsWith('.txt')){candidates=parseText(buffer.toString('utf8'),filename,products,context);}
  else warnings.push('暂不支持该格式；旧版 .xls 请另存为 .xlsx，加密附件请先解密。');
  if(!candidates.length&&!warnings.length)warnings.push('未找到可识别的日期及单位净值列，请使用导入模板或手工录入。');
  return {candidates,warnings};
}
