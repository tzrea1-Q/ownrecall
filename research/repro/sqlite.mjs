import {DatabaseSync} from 'node:sqlite';
export class Database extends DatabaseSync {
  constructor(path,opts={}){super(path,{readOnly:Boolean(opts.readonly)})}
  query(sql){return this.prepare(sql)}
  run(sql,...args){if(!args.length)return this.exec(sql);return this.prepare(sql).run(...(Array.isArray(args[0])?args[0]:args))}
}
