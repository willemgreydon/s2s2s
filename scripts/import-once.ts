import { pool } from '../lib/server/db';
import { importFolders } from '../lib/server/importer';
importFolders().then(x=>console.log(JSON.stringify(x,null,2))).catch(e=>{console.error(e);process.exitCode=1}).finally(()=>pool.end());
