import fs from 'node:fs';
import path from 'node:path';
export function acquireWriterLock(dataDir){
 const lockPath=path.join(dataDir,'.writer-lock.json');
 const create=()=>fs.writeFileSync(lockPath,JSON.stringify({pid:process.pid,createdAt:new Date().toISOString(),dataDir}),{flag:'wx'});
 try{create();}catch(e){
  if(e.code!=='EEXIST')throw e;
  let owner;try{owner=JSON.parse(fs.readFileSync(lockPath,'utf8'));}catch{throw new Error('数据库写锁不可读，请查明原进程后再恢复，不要盲目删除锁文件');}
  if(!Number.isInteger(owner.pid)||owner.pid<1)throw new Error('数据库写锁PID无效，请人工排查');
  let alive=true;try{process.kill(owner.pid,0);}catch(error){if(error.code==='ESRCH')alive=false;else if(error.code!=='EPERM')throw error;}
  if(alive)throw new Error(`数据库已有写入进程 PID ${owner.pid}，拒绝重复启动；请检查当前服务和数据目录`);
  fs.unlinkSync(lockPath);create();
 }
 process.on('exit',()=>{try{if(JSON.parse(fs.readFileSync(lockPath,'utf8')).pid===process.pid)fs.unlinkSync(lockPath);}catch{}});
 process.once('SIGINT',()=>process.exit(0));
 process.once('SIGTERM',()=>process.exit(0));
}
