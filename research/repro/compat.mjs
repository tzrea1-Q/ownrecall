// Compatibility runner for hstry @ 0a780c0's offline fixtures. No edits to upstream files.
import {registerHooks} from 'node:module';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const sqliteURL = new URL('./sqlite.mjs',import.meta.url).href;
registerHooks({resolve(name,context,next){
  if(name==='bun:sqlite')return {url:sqliteURL,shortCircuit:true};
  return next(name,context);
}});
globalThis.Bun={
  env:process.env,
  spawnSync(argv,options){
    if(argv[0]!=='bun'||argv[1]!=='run'||!argv[2].endsWith('/adapter.ts'))throw new Error('unexpected subprocess');
    const r=spawnSync(process.execPath,['--no-warnings','--import',fileURLToPath(import.meta.url),argv[2]],{...options,timeout:15000,maxBuffer:16*1024*1024});
    if(r.error)throw r.error;
    return {...r,exitCode:r.status,success:r.status===0};
  }
};
globalThis.fetch=async()=>{throw new Error('offline tests')};
