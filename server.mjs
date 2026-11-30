import express from 'express';
import multer from 'multer';
import {parse} from 'csv-parse/sync';
import {readFileSync,writeFileSync,mkdirSync,existsSync,copyFileSync,renameSync,readdirSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import crypto from 'node:crypto';
import {summary,comparison,investorComparison,day} from './lib/analytics.mjs';
import {parseFile,asDate} from './lib/parsers.mjs';
import {syncMailbox,localSecret} from './lib/mailbox.mjs';
import {benchmarks,fetchIndex} from './lib/indices.mjs';
import {schemas,csvText,prepareManual,applyManual,coverage} from './lib/manual.mjs';
import {accountView,restoreCompleteLedger,stageMailboxLedger,inferDistributionObservationDates} from './lib/accounts.mjs';
import {parseConfirmation} from './lib/confirmations.mjs';
import {STRATEGIES,normalizeStrategy} from './public/strategies.js';
import {runtimeConfig,projectConfig} from './lib/runtime.mjs';
import {acquireWriterLock} from './lib/store-lock.mjs';
import {portfolioReport} from './lib/portfolio-report.mjs';
import {reconcile} from './lib/reconciliation.mjs';
import {explainChanges} from './lib/change-explanation.mjs';
import {returnMethods} from './lib/return-methods.mjs';

const root=path.dirname(fileURLToPath(import.meta.url));
const runtime=runtimeConfig();
const storeDir=runtime.dataDir;mkdirSync(storeDir,{recursive:true});
const dbFile=path.join(storeDir,'portfolio.json');
if(runtime.canonical&&projectConfig.requiresExistingDatabase&&!existsSync(dbFile))throw new Error('正式数据库 data/portfolio.json 不存在。请按交接文档恢复完整备份，禁止用初始样本重建正式账本。');
const id=()=>crypto.randomUUID();
const now=()=>new Date().toISOString();
const reference={products:[]};
function initial(){
 return {version:1,products:[],navs:[],transactions:[],indexPoints:[],candidates:[],messages:[],processed:[],logs:[],accounts:[],holdingSnapshots:[],profitAdjustments:[],ledgerBasis:'reference',
 metadata:{ledgerId:runtime.ledgerId},
 settings:{account:'',host:'imap.126.com',port:993,secure:true,folder:'INBOX',since:new Date(Date.now()-90*86400000).toISOString().slice(0,10),limit:120,autoMail:false,autoIndex:false}};
}
let state=existsSync(dbFile)?JSON.parse(readFileSync(dbFile,'utf8')):initial();
if(runtime.canonical&&state.metadata?.ledgerId!==runtime.ledgerId)throw new Error('正式数据库账本标识不符，可能载入了旧版或示例库。请按交接文档恢复正式数据库。');
acquireWriterLock(storeDir);
restoreCompleteLedger(state);
state.products=state.products.map(normalizeStrategy);
inferDistributionObservationDates(state);
function save(){
 state.metadata={...state.metadata,updatedAt:now(),lastSavedRelease:runtime.release};
 if(existsSync(dbFile))copyFileSync(dbFile,dbFile+'.bak');
 writeFileSync(dbFile+'.tmp',JSON.stringify(state,null,2));renameSync(dbFile+'.tmp',dbFile);
}
save();
function log(kind,message){state.logs.unshift({id:id(),time:now(),kind,message});state.logs=state.logs.slice(0,200);}
function diskMatchesMemory(){try{const disk=JSON.parse(readFileSync(dbFile,'utf8'));return disk.metadata?.ledgerId===state.metadata?.ledgerId&&JSON.stringify(disk.transactions)===JSON.stringify(state.transactions)&&JSON.stringify(disk.navs)===JSON.stringify(state.navs);}catch{return false;}}
function candidateKey(c){return [c.productId||c.rawName,c.date,Number(c.value).toFixed(8)].join('|');}
function mergeSources(target,c){
 target.sources||=[{source:target.source,attachmentId:target.attachmentId}];
 for(const source of c.sources||[{source:c.source,attachmentId:c.attachmentId}])if(!target.sources.some(x=>x.source===source.source&&x.attachmentId===source.attachmentId))target.sources.push(source);
}

function stage(candidates,activeMailRun=null){let added=0;for(const c of candidates){const existing=state.candidates.find(x=>candidateKey(x)===candidateKey(c));if(existing){mergeSources(existing,c);if(activeMailRun)activeMailRun.duplicates++;continue;}if(activeMailRun&&c.productId&&[...state.navs,...state.candidates.filter(n=>n.status!=='rejected')].some(n=>n.productId===c.productId&&n.date===c.date&&Math.abs(n.value-c.value)>1e-8))activeMailRun.conflicts++;state.candidates.unshift(c);added++;}if(activeMailRun)activeMailRun.added+=added;return added;}
// Migration preserves provenance while combining repeated announcements.
const uniqueCandidates=new Map();
for(const c of state.candidates){
 if(/申购确认|赎回确认|分红确认|确认单/.test(c.source)){c.status='rejected';c.note='交易确认信息不作为估值净值导入';}
 const key=candidateKey(c),existing=uniqueCandidates.get(key);
 if(existing){mergeSources(existing,c);if(c.status==='approved')existing.status='approved';else if(existing.status==='rejected'&&c.status==='pending')existing.status='pending';}
 else uniqueCandidates.set(key,c);
}
state.candidates=[...uniqueCandidates.values()];save();
for(const c of state.candidates.filter(c=>c.status==='approved'&&c.attachmentId)){
 const n=state.navs.find(n=>n.productId===c.productId&&n.date===c.date&&Math.abs(n.value-c.value)<1e-8);if(n)n.attachmentId||=c.attachmentId;
}
save();
let sessionSecret='';const priorMail=state.logs.find(l=>l.kind==='mail');
const mailJob={running:false,progress:priorMail?.message||'尚未同步',lastRun:priorMail?.time||null,error:null};
for(const r of state.mailRuns||[])if(r.status==='running'){r.status='interrupted';r.finishedAt=now();r.error='服务重启中断；已保存的结果保留，请续抓或重试附件。';}save();
let indexRunning=false;
async function runMail(){
 if(mailJob.running)return;
 if(!diskMatchesMemory())return;
 mailJob.running=true;mailJob.error=null;mailJob.progress='连接 IMAP 邮箱…';
 const run={id:id(),type:'sync',startedAt:now(),status:'running',folder:state.settings.folder,scanned:0,matched:0,skipped:0,read:0,attachments:0,failed:0,added:0,duplicates:0,conflicts:0,warnings:[],files:[]};
 state.mailRuns||=[];state.mailRuns.unshift(run);state.mailRuns=state.mailRuns.slice(0,50);save();
 try{
   const secret=sessionSecret||localSecret(root);if(!secret)throw new Error('未提供授权码，请填写授权码或将其放入项目的 mail-secret.txt');
   let added=0;
   const result=await syncMailbox({...state.settings,secret,products:state.products,processed:state.processed,root,attachmentDir:path.join(storeDir,'attachments'),onStats:s=>Object.assign(run,s),onProgress:p=>mailJob.progress=p,onMessage:async({message,candidates,key})=>{run.files.push(...(message.attachments||[]).map(a=>({...a,subject:message.subject})));for(const a of message.attachments||[]){if(!/确认.*\.pdf$/i.test(a.filename))continue;try{const parsed=await parseConfirmation(readFileSync(path.join(storeDir,'attachments',a.id)),a.filename,state.products);if(parsed?.transaction)stageMailboxLedger(state,{accounts:[parsed.account],transactions:[{...parsed.transaction,attachmentId:a.id}],conflicts:state.ledgerReview?.conflicts||[],unparsed:state.ledgerReview?.unparsed||[],capturedAt:now()});else if(parsed?.error)log('warning',a.filename+'：'+parsed.error);}catch{log('warning',a.filename+'：确认单待人工核对');}}added+=stage(candidates,run);state.messages.unshift(message);state.processed.push(key);inferDistributionObservationDates(state);save();}});
   state.messages=state.messages.slice(0,2000);mailJob.progress=`发现 ${result.matched} 封相关邮件，本轮读取 ${result.messages.length} 封，新增 ${added} 条待确认净值`;
   run.warnings=result.warnings.slice(0,200);run.status=run.failed||run.warnings.length?'warning':'completed';
   for(const warning of result.warnings.slice(0,30))log('warning',warning);
   log('mail',mailJob.progress);mailJob.lastRun=now();save();
 }catch(e){mailJob.error=e.authenticationFailed?'IMAP 邮箱拒绝认证，请检查 IMAP 服务和授权码。':'同步未完成，请检查网络、邮箱文件夹或授权码。'+(e.message?.startsWith('未提供')?e.message:'');mailJob.progress=mailJob.error;log('error',mailJob.error);save();}
 finally{if(mailJob.error){run.status='failed';run.error=mailJob.error;}run.finishedAt=now();mailJob.running=false;save();}
}
async function runIndices(){
 if(indexRunning)throw new Error('指数正在同步');indexRunning=true;
 const results=[];
 try{
   for(const b of benchmarks){
     try{const ids=new Set(state.products.filter(p=>p.benchmark===b.code).map(p=>p.id));const dates=[state.settings.since,...state.navs.filter(n=>ids.has(n.productId)).map(n=>n.date),...state.transactions.filter(t=>ids.has(t.productId)).map(t=>t.date)].filter(Boolean).sort();const since=new Date(Date.parse(dates[0]||'2024-01-01')-10*86400000).toISOString().slice(0,10);const points=await fetchIndex(b.code,since);const map=new Map(state.indexPoints.filter(p=>p.code===b.code).map(p=>[p.date,p]));for(const p of points)map.set(p.date,p);state.indexPoints=state.indexPoints.filter(p=>p.code!==b.code).concat([...map.values()]);results.push(`${b.name}：${points.length} 条`);}
     catch{results.push(`${b.name}：同步失败，可导入 CSV`);}
   }
   log('index',results.join('；'));save();return results;
 }finally{indexRunning=false;}
}
const app=express();app.disable('x-powered-by');
const allBenchmarks=()=>[...benchmarks,...(state.customBenchmarks||[])];
const port=runtime.port;
app.use((req,res,next)=>{
 if(![`127.0.0.1:${port}`,`localhost:${port}`].includes(req.headers.host))return res.status(403).json({error:'仅允许本机访问'});
 res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Cache-Control','no-store');
 res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'");
 if(!['GET','HEAD'].includes(req.method)){
   if(req.headers['x-local-request']!=='1'||(req.headers.origin&&req.headers.origin!==`http://${req.headers.host}`))return res.status(403).json({error:'请求来源无效'});
   if(!diskMatchesMemory())return res.status(409).json({error:'磁盘账本与运行中账本不一致，已暂停写入。请先导出运行中完整快照并按交接文档排查外部覆盖，不要直接重启或初始化。'});
 }
 next();
});
app.use(express.json({limit:'8mb'}));
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:20*1024*1024,files:10}});
function requireProduct(productId){if(!state.products.some(p=>p.id===productId))throw new Error('请选择有效产品');}
function validNav(n){requireProduct(n.productId);if(!day(n.date)||n.date>new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'})||!Number.isFinite(n.value)||n.value<=0)throw new Error('净值日期或数值无效');}
function commitNav(n,replace=false){
 const index=state.navs.findIndex(x=>x.productId===n.productId&&x.date===n.date);
 if(index>=0&&Math.abs(state.navs[index].value-n.value)>1e-8&&!replace)throw new Error('同日期已有不同净值，请核对后勾选覆盖');
 if(index>=0&&Math.abs(state.navs[index].value-n.value)<=1e-8){const existing=state.navs[index];existing.attachmentId||=n.attachmentId;if(Number.isFinite(n.cumulativeValue)&&n.cumulativeValue>=n.value)existing.cumulativeValue=n.cumulativeValue;existing.sources||=[];if(!existing.sources.some(s=>s.source===n.source))existing.sources.push({source:n.source,attachmentId:n.attachmentId});return;}
 if(index>=0){log('revision',`${n.productId} ${n.date} 净值由 ${state.navs[index].value} 修订为 ${n.value}`);state.navs[index]=n;}else state.navs.push(n);
}
app.get('/api/health',(req,res)=>res.json({ok:true,...runtime,pid:process.pid,diskMatchesMemory:diskMatchesMemory(),ledgerId:state.metadata?.ledgerId||null,ledgerBasis:state.ledgerBasis,counts:{products:state.products.length,transactions:state.transactions.length,navs:state.navs.length},mailRunning:mailJob.running,indexRunning}));
app.get('/api/state',(req,res)=>res.json({...state,runtime,transactions:accountView(state,req.query.accountId).transactions,selectedAccountId:req.query.accountId||'',summary:summary(accountView(state,req.query.accountId)),benchmarks:allBenchmarks(),mailJob,indexRunning,hasLocalSecret:!!localSecret(root),hasSessionSecret:!!sessionSecret,reference}));
app.get('/api/coverage',(req,res)=>res.json(coverage(state,reference)));
app.get('/api/return-methods',(req,res)=>res.json(returnMethods(state,req.query.end||new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'}))));
app.get('/api/change-explanation',(req,res)=>{
 const backupRoot=path.join(root,'backups');
 const backups=existsSync(backupRoot)?readdirSync(backupRoot,{withFileTypes:true}).filter(f=>f.isDirectory()&&/^\d{4}-\d{2}-\d{2}T[\d-Z]+$/.test(f.name)&&existsSync(path.join(backupRoot,f.name,'data/portfolio.json'))).map(f=>f.name).sort().reverse():[];
 if(!backups.length)return res.json({backups,empty:true});
 const selected=String(req.query.baseline||backups[0]);if(!backups.includes(selected))return res.status(400).json({error:'请选择已存在的完整备份'});
 const date=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'}),before=JSON.parse(readFileSync(path.join(backupRoot,selected,'data/portfolio.json'),'utf8'));
 res.json({...explainChanges(before,state,date),backups,selected});
});
app.get('/api/reconciliation',(req,res)=>{const file=path.join(root,'reference/fof99-combo-20261027.json');if(!existsSync(file))return res.status(404).json({error:'缺少火富牛组合快照'});const report=reconcile(state,JSON.parse(readFileSync(file,'utf8')));const metricsFile=path.join(root,'reference/combo-reconciliation-20261027.json');const raw=existsSync(metricsFile)?JSON.parse(readFileSync(metricsFile,'utf8')).fof:null;report.platform=raw;report.analysis=portfolioReport(state,{end:report.date,frequency:'weekly',benchmark:'000852',rf:.02});res.json(report);});
let portfolioCache;
app.get('/api/portfolio',(req,res)=>{
 const options={start:req.query.start||'',end:req.query.end||'',frequency:req.query.frequency||'weekly',benchmark:req.query.benchmark||'000852',rf:req.query.rf==null?.02:Number(req.query.rf)};
 if(!allBenchmarks().some(b=>b.code===options.benchmark))throw new Error('请选择有效组合基准');
 const key=JSON.stringify([state.metadata?.updatedAt,req.query.accountId||'',options]);
 if(portfolioCache?.key!==key)portfolioCache={key,report:portfolioReport(accountView(state,req.query.accountId),options)};
 res.json(portfolioCache.report);
});
app.get('/api/manual/schema',(req,res)=>res.json(schemas));
app.get('/api/manual/template/:type',(req,res)=>{
 const type=req.params.type,schema=schemas[type];if(!schema)return res.sendStatus(404);
 let rows=[];
 if(req.query.examples==='1')rows=schema.example;
 if(type==='products'&&req.query.current==='1')rows=state.products.map(p=>[p.code,p.name,p.strategy,p.benchmark,(p.aliases||[]).join('；'),p.note,allBenchmarks().find(b=>b.code===p.benchmark)?.name||'']);
 res.attachment(type+'-template.csv').type('text/csv; charset=utf-8').send(csvText(schema.headers,rows));
});
app.post('/api/manual/preview',upload.single('file'),(req,res)=>{
 if(!req.file)throw new Error('请选择 UTF-8 CSV 文件');
 res.json(prepareManual(req.body.type,req.file.buffer.toString('utf8'),state));
});
app.post('/api/manual/commit',upload.single('file'),(req,res)=>{
 if(!req.file)throw new Error('请选择 UTF-8 CSV 文件');
 const result=prepareManual(req.body.type,req.file.buffer.toString('utf8'),state);
 if(!result.canCommit)return res.status(400).json({error:'导入被阻止：请修正全部错误',errors:result.errors});
 const previous=structuredClone(state);
 try{const counts=applyManual(result,state);log('manual',`标准${result.name}导入：新增 ${counts.add}，更新 ${counts.update}，跳过 ${counts.skip}`);save();res.json({counts});}catch(e){state=previous;throw e;}
});
app.post('/api/transactions/:id/distribution',(req,res)=>{
 const tx=state.transactions.find(t=>t.id===req.params.id);
 if(!tx||!['dividend','reinvest'].includes(tx.type))throw new Error('请选择现有分红交易');
 const exDate=String(req.body.exDate||''),source=String(req.body.source||'').trim();
 if(!day(exDate)||exDate>tx.date||!source||source.length>500)throw new Error('请填写不晚于确认日期的公告除息日期及来源');
 const old=tx.exDate;tx.exDate=exDate;tx.distributionSource=source;
 log('distribution',`${state.products.find(p=>p.id===tx.productId)?.name} 分红除息日期 ${old||'未填'} → ${exDate}；来源：${source}`);save();res.json({id:tx.id,exDate,source});
});
app.get('/api/analysis/:id',(req,res)=>res.json({...comparison(accountView(state,req.query.accountId),req.params.id,req.query.start||undefined,req.query.end||undefined,req.query.mode==='totalReturn'?'totalReturn':'raw'),investor:investorComparison(accountView(state,req.query.accountId),req.params.id,req.query.end||undefined)}));
app.post('/api/products',(req,res)=>{
 const b=req.body;const name=String(b.name||'').trim();if(!name||name.length>150)throw new Error('请填写产品名称');
 if(state.products.some(p=>p.name===name&&p.id!==b.id))throw new Error('该产品已存在');
 if(b.benchmark&&!allBenchmarks().some(x=>x.code===b.benchmark))throw new Error('基准无效');
 if(b.strategy&&b.strategy!=='auto'&&!STRATEGIES.includes(b.strategy))throw new Error('策略请选择股票、期货、指数增强，或自动判断');
 const previous=state.products.find(p=>p.id===b.id)||{};
 const p=normalizeStrategy({...previous,id:b.id||id(),name,code:String(b.code||'').slice(0,40),aliases:String(b.aliases||'').split(/[,，\n]/).map(s=>s.trim()).filter(Boolean),strategy:b.strategy&&b.strategy!=='auto'?b.strategy:previous.strategy,strategyMode:b.strategy&&b.strategy!=='auto'?'manual':'auto',benchmark:b.benchmark||'',note:String(b.note||'').slice(0,500)});
 if(b.id){const i=state.products.findIndex(x=>x.id===b.id);if(i<0)throw new Error('产品不存在');state.products[i]=p;}else state.products.push(p);
 save();res.json(p);
});
app.post('/api/transactions',(req,res)=>{
 const b=req.body;requireProduct(b.productId);if(state.ledgerBasis==='mail'&&!state.accounts?.some(a=>a.id===b.accountId))throw new Error('请选择投资者账户');
 const t={id:id(),productId:b.productId,accountId:b.accountId||undefined,type:b.type,date:b.date,shares:Number(b.shares||0),price:Number(b.price||0),fee:Number(b.fee||0),amount:b.amount===''||b.amount==null?undefined:Number(b.amount),note:String(b.note||'').slice(0,500)};
 for(const key of ['externalId','source','investorName','accountCode','transactionAccountCode','sourceProductCode'])if(b[key])t[key]=String(b[key]).slice(0,200);
 for(const key of ['applicationDate','navDate'])if(b[key]){if(!day(b[key]))throw new Error('申请日期或净值日期无效');t[key]=b[key];}
 if(b.attachmentId){if(!/^[a-f0-9]{64}\.pdf$/.test(b.attachmentId)||!existsSync(path.join(storeDir,'attachments',b.attachmentId)))throw new Error('原始确认单附件不存在');t.attachmentId=b.attachmentId;}
 if(b.performanceFee!=null){t.performanceFee=Number(b.performanceFee);if(!Number.isFinite(t.performanceFee)||t.performanceFee<0)throw new Error('业绩报酬必须为非负数');}
 if(!day(t.date)||!['buy','sell','dividend','reinvest'].includes(t.type))throw new Error('交易日期或类型无效');
 if(![t.shares,t.price,t.fee].every(x=>Number.isFinite(x)&&x>=0)||t.amount!==undefined&&(!Number.isFinite(t.amount)||t.amount<0))throw new Error('金额及份额必须为非负数');
 if(t.type!=='dividend'&&(t.shares<=0||t.price<=0))throw new Error('份额与价格必须大于零');
 if(t.type==='dividend'&&!(t.amount>0))throw new Error('现金分红实际到账金额须大于零');
 const existing=state.transactions.find(x=>t.externalId&&x.externalId===t.externalId||x.productId===t.productId&&x.accountId===t.accountId&&x.type===t.type&&x.date===t.date&&Math.abs(x.shares-t.shares)<1e-8&&Math.abs((x.amount??0)-(t.amount??0))<.011);
 if(existing){if(existing.productId!==t.productId||existing.type!==t.type||existing.date!==t.date||Math.abs(existing.shares-t.shares)>1e-8||Math.abs((existing.amount??0)-(t.amount??0))>.011||Math.abs(existing.price-t.price)>1e-8)throw new Error('同一流水号已有不同交易，需核对原始确认单');return res.json({...existing,alreadyExists:true});}
 const all=[...state.transactions,t].filter(x=>x.productId===t.productId&&x.accountId===t.accountId).sort((a,b)=>a.date.localeCompare(b.date));let balance=0;
 for(const x of all){balance+=['buy','reinvest'].includes(x.type)?x.shares:x.type==='sell'?-x.shares:0;if(balance< -1e-6)throw new Error('赎回份额超过当时可用份额');}
 state.transactions.push(t);log('transaction','录入一笔'+t.type+'交易');save();res.json(t);
});
app.post('/api/navs',(req,res)=>{const n={productId:req.body.productId,date:req.body.date,value:Number(req.body.value),source:'手工录入',confirmedAt:now()};validNav(n);commitNav(n,req.body.replace===true);save();res.json({ok:true});});
app.post('/api/import',upload.array('files',10),async(req,res)=>{
 let added=0;const warnings=[];
 for(const f of req.files||[]){const name=Buffer.from(f.originalname,'latin1').toString('utf8');const result=await parseFile(f.buffer,name,state.products);added+=stage(result.candidates);warnings.push(...result.warnings);}
 log('import',`文件导入：${added} 条待确认净值`);save();res.json({added,warnings});
});
app.post('/api/candidates/approve',(req,res)=>{
 const edits=req.body.items;if(!Array.isArray(edits)||!edits.length)throw new Error('请选择待确认记录');
 const ready=edits.map(edit=>{const c=state.candidates.find(c=>c.id===edit.id&&c.status==='pending');if(!c)throw new Error('记录已处理，请刷新');const n={productId:edit.productId,date:edit.date,value:Number(edit.value),source:c.source,attachmentId:c.attachmentId,cumulativeValue:c.cumulativeValue,confirmedAt:now()};validNav(n);return {c,n};});
 const original=structuredClone(state);
 try{for(const {c,n} of ready){commitNav(n,req.body.replace===true);c.productId=n.productId;c.date=n.date;c.value=n.value;c.status='approved';}log('approve',`确认 ${ready.length} 条净值`);save();}catch(e){state=original;throw e;}
 res.json({approved:ready.length});
});
app.post('/api/candidates/reject',(req,res)=>{if(!Array.isArray(req.body.ids))throw new Error('参数无效');for(const c of state.candidates)if(req.body.ids.includes(c.id))c.status='rejected';save();res.json({ok:true});});
app.post('/api/candidates/approve-matched',(req,res)=>{
 const pending=state.candidates.filter(c=>c.status==='pending'&&c.productId);
 const safe=[];let skipped=0;
 for(const c of pending){
   try{validNav(c);}catch{skipped++;continue;}
   const other=pending.some(x=>x.id!==c.id&&x.productId===c.productId&&x.date===c.date&&Math.abs(x.value-c.value)>1e-8);
   const existing=state.navs.find(n=>n.productId===c.productId&&n.date===c.date);
   if(other||existing&&Math.abs(existing.value-c.value)>1e-8){skipped++;continue;}
   safe.push(c);
 }
 for(const c of safe){commitNav({productId:c.productId,date:c.date,value:c.value,cumulativeValue:c.cumulativeValue,source:c.source,attachmentId:c.attachmentId,confirmedAt:now()});c.status='approved';}
 log('approve',`批量确认 ${safe.length} 条已匹配且无冲突的净值，跳过 ${skipped} 条`);save();res.json({approved:safe.length,skipped});
});
app.post('/api/mail/settings',(req,res)=>{
 const b=req.body;if(b.account&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.account))throw new Error('请填写有效邮箱地址');
 if(b.since&&!day(b.since))throw new Error('起始日期无效');
 if(b.host&&!/^[a-zA-Z0-9.-]+$/.test(b.host))throw new Error('IMAP主机格式无效');
 if(b.port!=null&&(!Number.isInteger(Number(b.port))||Number(b.port)<1||Number(b.port)>65535))throw new Error('IMAP端口无效');
 state.settings={...state.settings,host:b.host||state.settings.host||'imap.126.com',port:Number(b.port||state.settings.port||993),secure:true,account:b.account||state.settings.account,folder:String(b.folder||'INBOX'),since:b.since||state.settings.since,limit:Math.max(1,Math.min(500,Number(b.limit)||120)),autoMail:!!b.autoMail,autoIndex:!!b.autoIndex};
 if(typeof b.secret==='string'&&b.secret.trim())sessionSecret=b.secret.trim();
 save();res.json({ok:true});
});
app.post('/api/mail/sync',(req,res)=>{if(mailJob.running)return res.status(409).json({error:'邮箱正在同步'});void runMail();res.json({started:true});});
app.post('/api/mail/retry-attachment',async(req,res)=>{
 if(mailJob.running)return res.status(409).json({error:'邮箱任务正在执行'});
 const attachmentId=String(req.body.attachmentId||'');
 if(!/^[a-f0-9]{64}\.(xlsx|xls|pdf|csv|txt|zip|rar)$/.test(attachmentId))throw new Error('附件标识无效');
 const message=state.messages.find(m=>m.attachments?.some(a=>a.id===attachmentId)),attachment=message?.attachments.find(a=>a.id===attachmentId);
 if(!attachment||!existsSync(path.join(storeDir,'attachments',attachmentId)))return res.status(404).json({error:'未找到本地邮件附件，请同步或手工导入'});
 const run={id:id(),type:'retry',startedAt:now(),status:'running',scanned:0,matched:0,skipped:0,read:0,attachments:1,failed:0,added:0,duplicates:0,conflicts:0,warnings:[],files:[],retryOf:attachmentId};
 state.mailRuns||=[];state.mailRuns.unshift(run);state.mailRuns=state.mailRuns.slice(0,50);mailJob.running=true;mailJob.progress='重试单个附件…';save();
 try{
  const result=await parseFile(readFileSync(path.join(storeDir,'attachments',attachmentId)),attachment.filename,state.products,message.subject);
  for(const c of result.candidates)c.attachmentId=attachmentId;stage(result.candidates,run);
  run.warnings=result.warnings;run.status=result.warnings.length?'warning':'completed';
  run.files=[{...attachment,candidates:result.candidates.length,warnings:result.warnings,parseStatus:result.warnings.length?'warning':'ok'}];
 }catch{run.status='failed';run.failed=1;run.error='附件解析失败；可能加密或格式特殊，请下载原件核对。';run.files=[{...attachment,parseStatus:'failed',warnings:[run.error]}];}
 finally{run.finishedAt=now();mailJob.running=false;mailJob.progress=`单附件重试：新增 ${run.added} 条，重复 ${run.duplicates} 条`;save();}
 res.json({run});
});
app.post('/api/mail/reparse',async(req,res)=>{
 let added=0;const warnings=[];
 for(const m of state.messages)for(const a of m.attachments){
   if(/业绩报酬流水/.test(a.filename))continue;
   if(!/^[a-f0-9]{64}\.(xlsx|xls|pdf|csv|txt|zip|rar)$/.test(a.id))continue;
   const file=path.join(storeDir,'attachments',a.id);if(!existsSync(file))continue;
   try{const result=await parseFile(readFileSync(file),a.filename,state.products,m.subject);for(const c of result.candidates)c.attachmentId=a.id;added+=stage(result.candidates);warnings.push(...result.warnings);}catch{warnings.push(a.filename+'：解析失败');}
 }
 log('import',`重新解析已下载附件：新增 ${added} 条待确认净值`);save();res.json({added,warnings});
});
app.post('/api/indices/sync',async(req,res)=>res.json({results:await runIndices()}));
app.post('/api/indices/import',upload.single('file'),(req,res)=>{
 const code=req.body.code;if(!allBenchmarks().some(b=>b.code===code))throw new Error('指数无效');if(!req.file)throw new Error('请选择 CSV');
 const rows=parse(req.file.buffer.toString('utf8'),{bom:true,columns:true,skip_empty_lines:true});
 const points=rows.map(r=>({code,date:asDate(r.date||r.日期),value:Number(r.close||r.收盘价||r.value),source:'手工导入 · '+req.file.originalname,fetchedAt:now()}));
 if(!points.length||points.some(p=>!day(p.date)||!Number.isFinite(p.value)||p.value<=0))throw new Error('CSV 需包含 date、close 两列，日期格式为 YYYY-MM-DD');
 const map=new Map(state.indexPoints.filter(p=>p.code===code).map(p=>[p.date,p]));for(const p of points)map.set(p.date,p);state.indexPoints=state.indexPoints.filter(p=>p.code!==code).concat([...map.values()]);save();res.json({count:points.length});
});
app.get('/api/attachments/:id',(req,res)=>{
 if(!/^[a-f0-9]{64}\.(xlsx|xls|pdf|csv|txt|zip|rar)$/.test(req.params.id))return res.sendStatus(404);
 const p=path.join(storeDir,'attachments',req.params.id);if(!existsSync(p))return res.sendStatus(404);res.download(p);
});
app.get('/api/export',(req,res)=>{res.attachment('investment-backup.json').json(state);});
app.get('/api/nav-template',(req,res)=>res.attachment('nav-template.csv').type('text/csv').send('\uFEFF产品名称,净值日期,单位净值\r\n示例产品,2026-10-09,1.2345\r\n'));
app.get('/api/transactions/export',(req,res)=>res.attachment('transactions.json').json(state.transactions));
app.use(express.static(path.join(root,'public')));
app.use((err,req,res,next)=>res.status(400).json({error:err instanceof multer.MulterError?'单个文件限 20MB，最多 10 个文件':req.path==='/api/import'?'附件解析失败，请检查格式或是否加密':err.message||'操作失败'}));
app.listen(port,'127.0.0.1',()=>{writeFileSync(path.join(storeDir,'server.pid'),String(process.pid));console.log(`Local: http://127.0.0.1:${port} · ${runtime.canonical?'正式账本':'隔离副本'} · ${runtime.release} · ${storeDir}`);});
let lastAutoMail=0,lastAutoIndex=0;
setInterval(()=>{
 if(state.settings.autoMail&&!mailJob.running&&Date.now()-lastAutoMail>30*60000){lastAutoMail=Date.now();void runMail();}
 if(state.settings.autoIndex&&!indexRunning&&Date.now()-lastAutoIndex>6*3600000){lastAutoIndex=Date.now();void runIndices().catch(()=>{});}
},60000).unref();
