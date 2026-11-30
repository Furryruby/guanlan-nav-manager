import {ImapFlow} from 'imapflow';
import {simpleParser} from 'mailparser';
import {readFileSync,existsSync,mkdirSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {parseFile,parseText} from './parsers.mjs';

export function localSecret(root){
  if(process.env.INVEST_MAIL_SECRET)return process.env.INVEST_MAIL_SECRET.trim();
  const file=path.join(root,'mail-secret.txt');
  if(!existsSync(file))return '';
  let value=readFileSync(file,'utf8').replace(/^\uFEFF/,'').trim();
  // Also accept a plain labelled authorization code, without logging it.
  if(value.includes('：')||value.includes(':'))value=value.split(/[:：]/).at(-1).trim();
  return value.replace(/\s/g,'');
}
export async function syncMailbox({account,secret,since,folder='INBOX',host='imap.126.com',port=993,limit=80,products,processed=[],root,onProgress=()=>{},onStats=()=>{},onMessage=()=>{},attachmentDir=path.join(root,'data','attachments')}){
  const client=new ImapFlow({host,port,secure:true,auth:{user:account,pass:secret},logger:false,disableAutoIdle:true,connectionTimeout:20000,greetingTimeout:15000,socketTimeout:60000,clientInfo:{name:'InvestmentCompass',version:'1.0',vendor:'PersonalLocalTool', 'support-url':'https://help.mail.126.com/'}});
  // ImapFlow also emits transport failures. Handle them so a lost connection
  // cannot terminate the local web server; active commands reject normally.
  client.on('error',()=>{});
  const candidates=[],warnings=[],messages=[],keys=[],stats={scanned:0,matched:0,skipped:0,read:0,attachments:0,failed:0};
  try{
    await client.connect();await client.mailboxOpen(folder,{readOnly:true});
    const validity=String(client.mailbox.uidValidity);
    const picked=[];let matched=0;
    const minimum=new Date(`${since}T00:00:00Z`);let before=new Date();before.setUTCHours(0,0,0,0);before.setUTCDate(before.getUTCDate()+1);
    while(before>minimum&&picked.length<limit){
      const start=new Date(Math.max(+minimum,+before-30*86400000));
      onProgress(`检索净值邮件：${start.toISOString().slice(0,10)} 至 ${before.toISOString().slice(0,10)}`);
      const range=await client.search({since:start,before},{uid:true});
      stats.scanned+=range.length;
      const found=[];
      if(range.length){
        // Read lightweight headers first, then fetch only relevant messages.
        // Some managers send NAV attachments without “净值” in the subject.
        const tokens=[...new Set(products.map(p=>p.name.match(/^[\u4e00-\u9fff]{2,4}/)?.[0]).filter(Boolean))];
        for await(const meta of client.fetch(range.join(','),{envelope:true},{uid:true})){
          const subject=meta.envelope?.subject||'';
          if(/净值|估值|交易确认|份额.*确认|申购|赎回|分红/.test(subject)||tokens.some(t=>subject.includes(t))||products.some(p=>p.code&&subject.includes(p.code)))found.push(meta.uid);
        }
      }
      found.sort((a,b)=>a-b);
      matched+=found.length;
      stats.matched=matched;stats.skipped+=found.filter(uid=>processed.includes(`${account}:${folder}:${validity}:${uid}`)).length;onStats({...stats});
      picked.push(...found.filter(uid=>!processed.includes(`${account}:${folder}:${validity}:${uid}`)).reverse().slice(0,limit-picked.length));
      before=start;
    }
    onProgress(`已检索到 ${matched} 封相关邮件，本轮检查 ${picked.length} 封`);
    for(const uid of picked){
      const candidateStart=candidates.length;
      const key=`${account}:${folder}:${validity}:${uid}`;
      if(processed.includes(key))continue;
      const meta=await client.fetchOne(uid,{size:true,envelope:true},{uid:true});
      if(meta.size>25*1024*1024){warnings.push(`UID ${uid} 邮件超过 25MB，请手动导入附件`);stats.failed++;onStats({...stats});continue;}
      const msg=await client.fetchOne(uid,{source:true},{uid:true});
      const parsed=await simpleParser(msg.source,{skipHtmlToText:false,skipTextToHtml:true});
      stats.read++;stats.attachments+=parsed.attachments.length;onStats({...stats});
      const subject=parsed.subject||'无主题';const attachments=[];
      onProgress(`正在解析：${subject.slice(0,65)}`);
      if(!/申购确认|赎回确认|分红确认|确认单/.test(subject))candidates.push(...parseText(`${subject}\n${parsed.text||''}`,`邮件正文 · ${subject}`,products,subject));
      for(const a of parsed.attachments){
        const filename=a.filename||'attachment';
        const hash=crypto.createHash('sha256').update(a.content).digest('hex');
        const ext=path.extname(filename).toLowerCase();
        const safeExtensions=['.xlsx','.xls','.pdf','.csv','.txt','.zip','.rar'];
        if(!safeExtensions.includes(ext))continue;
        const id=hash+ext;
        mkdirSync(attachmentDir,{recursive:true});
        writeFileSync(path.join(attachmentDir,id),a.content);
        try{
          const parsedFile=/业绩报酬流水/.test(filename)?{candidates:[],warnings:[]}:await parseFile(a.content,filename,products,subject);
          for(const c of parsedFile.candidates)c.attachmentId=id;
          candidates.push(...parsedFile.candidates);
          attachments.push({filename,id,bytes:a.size,candidates:parsedFile.candidates.length,warnings:parsedFile.warnings,parseStatus:parsedFile.warnings.length?'warning':'ok'});
          warnings.push(...parsedFile.warnings.map(w=>`${filename}：${w}`));
        }catch {warnings.push(`${filename}：解析失败，可能已加密或格式特殊，请下载后核对`);stats.failed++;onStats({...stats});attachments.push({filename,id,bytes:a.size,candidates:0,parseStatus:'failed',warnings:['解析失败，可能已加密或格式特殊，请下载后核对']});}
      }
      const message={id:crypto.randomUUID(),key,subject,date:parsed.date?.toISOString()||'',from:parsed.from?.text||'',attachments,bodyPreview:(parsed.text||'').slice(0,1500)};
      messages.push(message);
      keys.push(key);
      await onMessage({message,candidates:candidates.slice(candidateStart),key});
    }
    return {candidates,warnings,messages,keys,matched,checked:picked.length};
  } finally {await client.logout().catch(()=>client.close());}
}
