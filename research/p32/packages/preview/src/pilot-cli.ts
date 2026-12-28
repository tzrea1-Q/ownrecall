import { createInterface } from "node:readline/promises";
import { writeFileSync } from "node:fs";
import { localChecks } from "./audit.ts";
import { pilot } from "./pilot.ts";

const show = (text:string) => { process.stderr.write(text+"\n"); };
const print = (report:unknown) => process.stdout.write(JSON.stringify(report,null,2)+"\n");
async function main() {
  const args=process.argv.slice(2);
  const mode=args[0];
  if (args.length>1 || (mode && !["--doctor","--demo","--save"].includes(mode))) {
    show("用法  node pilot.mjs [--doctor | --demo | --save]");
    process.exitCode=1;
    return;
  }
  if (mode==="--doctor") {
    const result=localChecks([],true);
    if (!result.ok) process.exitCode=1;
    print(result);
    return;
  }
  if (mode==="--demo") {
    print(await pilot({show,ask:async()=>{throw Error();}},true));
    return;
  }
  if (!process.stdin.isTTY || !process.stderr.isTTY) {
    show("真实验证请使用私有交互终端。可用 --doctor 或 --demo 做合成自检。");
    process.exitCode=1;
    return;
  }
  const rl=createInterface({input:process.stdin,output:process.stderr,historySize:0});
  const controller=new AbortController();
  rl.on("SIGINT",()=>controller.abort());
  rl.on("close",()=>controller.abort());
  try {
    const result=await pilot({show,ask:prompt=>rl.question(prompt,{signal:controller.signal})});
    const data=JSON.stringify(result,null,2)+"\n";
    if (mode==="--save") {
      try {
        writeFileSync("ownrecall-pilot.json",data,{flag:"wx",mode:0o600});
        show("已保存 ownrecall-pilot.json。分享前请自行检查统计和版本信息。");
      } catch {
        show("无法新建报告，已保留现有文件。请仅复制下方 JSON。");
        process.exitCode=1;
      }
    }
    process.stdout.write(data);
  } finally { rl.close(); }
}
main().catch(()=>{
  show("验证中止或输入不受支持。请检查来源格式、数字版本、快照大小与临时目录。请勿发送原文件。");
  process.exitCode=1;
});
