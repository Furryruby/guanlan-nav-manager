// Public web client protocol observed in https://webhq.nanhua.net/ (2026-10-16).
// The client identity below is published by that site; no user account is used.
import crypto from 'node:crypto';
const vi=n=>{const a=[];do{a.push((n%128)|(n>=128?128:0));n=Math.floor(n/128);}while(n);return Buffer.from(a);};
const blob=(f,b)=>Buffer.concat([vi(f*8+2),vi(b.length),b]);
function fields(buffer){
 const b=Buffer.from(buffer),out=new Map();let p=0;
 const read=()=>{let n=0,m=1,k=0,x;do{if(p>=b.length||k++>9)throw new Error('南华响应编码异常');x=b[p++];n+=(x&127)*m;m*=128;}while(x&128);return n;};
 while(p<b.length){const tag=read(),f=Math.floor(tag/8),w=tag%8;let v;
  if(w===0)v=read();else if(w===1){if(p+8>b.length)throw new Error('南华响应不完整');v=b.subarray(p,p+8);p+=8;}
  else if(w===2){const size=read();if(p+size>b.length)throw new Error('南华响应不完整');v=b.subarray(p,p+size);p+=size;}
  else if(w===5){if(p+4>b.length)throw new Error('南华响应不完整');v=b.subarray(p,p+4);p+=4;}
  else throw new Error('南华响应类型异常');
  if(!out.has(f))out.set(f,[]);out.get(f).push(v);
 }return out;
}
const first=(m,k)=>m.get(k)?.[0];
const cipher=crypto.createCipheriv('bf-cbc',Buffer.from('6eZYTeUf4{A3ZyG>'),Buffer.from('4W!?EEPb'));
const token=Buffer.concat([cipher.update('funbirdnhwebquo'+Date.now()),cipher.final()]);
const auth=Buffer.concat([blob(1,Buffer.from('nhwebquo')),blob(2,token)]);
const since=process.argv[2]||'2024-01-01';
const ws=new WebSocket('wss://ipv46hqgatewaycr.nanhua.net:9443/gateway');
let stage='auth',seq=0,finished=false;const points=new Map();
const timer=setTimeout(()=>fail('南华公开行情超时'),25000);
function fail(message){if(finished)return;finished=true;clearTimeout(timer);console.error(message);process.exitCode=1;ws.close();}
function send(id,{request,json}={}){ws.send(Buffer.concat([Buffer.from([8,id,16]),vi(seq++*2),...(request?[blob(4,request)]:[]),...(json?[blob(8,Buffer.from(JSON.stringify(json)))]:[])]));}
function daily(end){const cond=Buffer.concat([Buffer.from([8]),vi(1000),...(end?[Buffer.from([29]),(()=>{const b=Buffer.alloc(4);b.writeUInt32LE(end);return b;})()]:[])]);send(20,{request:Buffer.concat([blob(1,Buffer.from('NHCI')),blob(2,Buffer.from([10])),blob(3,cond)])});}
ws.onopen=()=>send(32,{request:blob(5,auth)});
ws.onmessage=async e=>{try{
 const m=fields(await e.data.arrayBuffer()),id=first(m,1);
 if(id===16||id===0)return;
 const responses=(m.get(5)||[]).map(fields);
 if(stage==='auth'){
  if(id!==32||!responses.some(r=>r.has(5)))throw new Error('南华公开客户端握手失败');
  stage='metadata';send(66,{json:{version:''}});return;
 }
 if(stage==='metadata'){
  const j=JSON.parse(first(m,9)?.toString()||'{}');
  const item=j.codes?.find(c=>c.code==='NHCI');
  if(!item||item.name!=='南华商品综合指数'||item.market!=='NANHUA')throw new Error('南华指数身份未核验');
  stage='daily';daily();return;
 }
 if(id!==20)return;
 let earliest=Infinity,added=0;
 for(const r of responses){
  if(first(r,3))throw new Error('南华日线查询失败');
  for(const raw of r.get(1)||[]){const q=fields(raw);if(first(q,1)?.toString()!=='NHCI'||first(q,2)!==10)continue;
   const stamp=first(q,3);const value=first(q,11)?.readDoubleLE(0);const timestamp=stamp?Number(stamp.readBigUInt64LE(0)):0;
   const date=new Date(timestamp).toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'});
   const freq=first(q,5);if(freq>0)earliest=Math.min(earliest,freq);
   if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(value)||value<=0||timestamp<946684800000||timestamp>Date.now()+86400000)throw new Error('南华日线日期或价格异常');
   if(!points.has(date)){points.set(date,{code:'NHCI',date,value,source:'南华期货官网公开行情 · 商品综合收益率指数日线',fetchedAt:new Date().toISOString()});added++;}
  }
 }
 if(!points.size)throw new Error('南华未返回日线');
 const sorted=[...points.values()].sort((a,b)=>a.date.localeCompare(b.date));
 if(sorted[0].date>since&&added&&Number.isFinite(earliest)&&points.size<10000){daily(earliest-1);return;}
 // The current trading day's bar can include the night session and is provisional.
 const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'});
 finished=true;clearTimeout(timer);ws.close();console.log(JSON.stringify(sorted.filter(p=>p.date>=since&&p.date<today)));
 }catch(error){fail(error.message);}};
ws.onerror=()=>fail('南华公开行情连接失败');
ws.onclose=()=>{if(!finished)fail('南华公开行情连接中断');};
