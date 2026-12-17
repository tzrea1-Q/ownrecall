import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
globalThis.Bun={file:url=>({json:async()=>JSON.parse(await readFile(url,'utf8'))})};
globalThis.fetch=async()=>{throw new Error('no live fetch permitted')};
await import(pathToFileURL(resolve('hstry/extension/test/chatgpt-completeness.js')));
