import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
const execute=promisify(execFile);
export const benchmarks=[
 {code:'000300',name:'沪深300',secid:'1.000300'},
 {code:'000905',name:'中证500',secid:'1.000905'},
 {code:'000852',name:'中证1000',secid:'1.000852'},
 {code:'932000',name:'中证2000',secid:'2.932000'},
 {code:'000001',name:'上证指数',secid:'1.000001'},
 {code:'399006',name:'创业板指',secid:'0.399006'},
 {code:'NHCI',name:'南华商品综合指数',kind:'商品期货收益率指数'}
];

async function fetchWithRetry(url, options = {}) {
 for (let attempt = 0; attempt < 2; attempt++) {
  try {
   const response = await fetch(url, {...options, signal: AbortSignal.timeout(15000)});
   if (!response.ok) throw new Error('行情接口 HTTP ' + response.status);
   return await response.json();
  } catch (error) {
   if (attempt === 1) throw error;
   await new Promise(resolve => setTimeout(resolve, 500));
  }
 }
}

async function fetchTencentIndex(code, since) {
 const symbol = code === '000001' ? 'sh000001' : 'sz399006';
 const today = new Date().toLocaleDateString('en-CA', {timeZone:'Asia/Shanghai'});
 const points = [];
 for (let start = since; start <= today;) {
  const stop = new Date(start + 'T00:00:00Z');
  stop.setUTCDate(stop.getUTCDate() + 364);
  const end = stop.toISOString().slice(0, 10) < today ? stop.toISOString().slice(0, 10) : today;
  const url = new URL('https://web.ifzq.gtimg.cn/appstock/app/fqkline/get');
  url.searchParams.set('param', [symbol, 'day', start, end, '640', ''].join(','));
  const json = await fetchWithRetry(url);
  const rows = json.data?.[symbol]?.day;
  if (json.code !== 0 || !Array.isArray(rows)) throw new Error('腾讯财经未返回指数日线');
  for (const row of rows) {
   const value = Number(row[2]), date = row[0];
   if (/^\d{4}-\d{2}-\d{2}$/.test(date) && date >= start && date <= end && value > 0 && Number.isFinite(value))
    points.push({code,date,value,source:'腾讯财经公开指数日线 · 收盘价',fetchedAt:new Date().toISOString()});
  }
  stop.setTime(Date.parse(end + 'T00:00:00Z') + 86400000);
  start = stop.toISOString().slice(0, 10);
 }
 if (!points.length) throw new Error('腾讯财经未返回有效日线');
 return points;
}

function completedCloses(points) {
 const now = new Date();
 const today = now.toLocaleDateString('en-CA', {timeZone:'Asia/Shanghai'});
 const hour = Number(new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Shanghai',hour:'2-digit',hourCycle:'h23'}).format(now));
 return points.filter(p => p.date < today || p.date === today && hour >= 16);
}

async function fetchStockIndex(code,since='2024-01-01'){
 const index=benchmarks.find(i=>i.code===code);if(!index)throw new Error('未知指数');
 if(code==='NHCI'){
  const {stdout}=await execute(process.execPath,['--openssl-legacy-provider',fileURLToPath(new URL('./nanhua-worker.mjs',import.meta.url)),since],{timeout:30000,maxBuffer:5*1024*1024,windowsHide:true});
  const points=JSON.parse(stdout);if(!Array.isArray(points)||!points.length)throw new Error('南华未返回完整交易日日线');return points;
 }
 const url=new URL('https://push2his.eastmoney.com/api/qt/stock/kline/get');
 Object.entries({secid:index.secid,klt:'101',fqt:'0',lmt:'10000',beg:since.replaceAll('-',''),end:'20500101',fields1:'f1,f2,f3,f4,f5,f6',fields2:'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61'}).forEach(([k,v])=>url.searchParams.set(k,v));
 try{
  const json=await fetchWithRetry(url,{headers:{'User-Agent':'Mozilla/5.0','Referer':'https://quote.eastmoney.com/'}});if(!json.data?.klines?.length)throw new Error('行情接口未返回日线');
  return json.data.klines.map(k=>{const cols=k.split(',');return {code,date:cols[0],value:Number(cols[2]),source:'东方财富公开日线 · 收盘价',fetchedAt:new Date().toISOString()};}).filter(p=>p.value>0);
 }catch(error){
  if(['000001','399006'].includes(code)) return fetchTencentIndex(code,since);
  if(!['000300','000905','000852','932000'].includes(code))throw error;
  const csi=new URL('https://www.csindex.com.cn/csindex-home/perf/index-perf');
  csi.searchParams.set('indexCode',code);csi.searchParams.set('startDate',since.replaceAll('-',''));csi.searchParams.set('endDate',new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'}).replaceAll('-',''));
  const res=await fetch(csi,{signal:AbortSignal.timeout(15000)});if(!res.ok)throw error;
  const json=await res.json();if(!Array.isArray(json.data)||!json.data.length)throw error;
  const points=json.data.filter(r=>String(r.indexCode)===code).map(r=>{const raw=String(r.tradeDate);return {code,date:raw.length===8?`${raw.slice(0,4)}-${raw.slice(4,6)}-${raw.slice(6,8)}`:raw.slice(0,10),value:Number(r.close),source:'中证指数官网 · 收盘价',fetchedAt:new Date().toISOString()};}).filter(p=>p.value>0&&![0,6].includes(new Date(p.date).getUTCDay()));
  if(!points.length)throw error;return points;
 }
}

export async function fetchIndex(code, since = '2024-01-01') {
 const points = await fetchStockIndex(code, since);
 if (code === 'NHCI') return points;
 const closes = completedCloses(points);
 if (!closes.length) throw new Error('没有已收盘的指数日线');
 return closes;
}
