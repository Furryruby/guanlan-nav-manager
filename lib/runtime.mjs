import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
export const projectRoot=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const projectConfig=JSON.parse(fs.readFileSync(path.join(projectRoot,'project.config.json'),'utf8'));
export const canonicalDataDir=path.resolve(projectRoot,projectConfig.dataDir);
export function runtimeConfig(){
 const dataDir=process.env.INVEST_DATA_DIR?path.resolve(process.env.INVEST_DATA_DIR):canonicalDataDir;
 const canonical=dataDir.toLowerCase()===canonicalDataDir.toLowerCase();
 if(!canonical&&process.env.INVEST_ALLOW_DATA_OVERRIDE!=='1')throw new Error('数据目录不是正式 data。隔离开发须显式设置 INVEST_ALLOW_DATA_OVERRIDE=1；日常更新请清除 INVEST_DATA_DIR 后使用 npm start。');
 const port=Number(process.env.PORT||projectConfig.port);
 if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('端口无效');
 return {release:projectConfig.release,port,dataDir,canonicalDataDir,canonical,ledgerId:projectConfig.ledgerId};
}
