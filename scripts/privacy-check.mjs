import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';

const files=execFileSync('git',['ls-files','-z'],{encoding:'utf8'}).split('\0').filter(Boolean);
const forbiddenPaths=/^(data|reference|verification|backups|outputs|node_modules)\/|(^|\/)(126\.txt|mail-secret\.txt|\.env)$|\.(pdf|xlsx?|log)$/i;
const credentials=/(?:gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}|-----BEGIN (?:RSA |OPENSSH )?PRIVATE KEY-----)/;
const failed=files.filter(file=>forbiddenPaths.test(file)||credentials.test(readFileSync(file,'utf8')));
if(failed.length){
 console.error('Remove private artifacts or credentials before publishing:',failed);
 process.exitCode=1;
}else console.log('Tracked-file privacy check passed. Review contents for personal data as well.');
