// Synthetic offline UI smoke test for CI hosts with Chrome. No data or URL arguments.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Vault } from "@ownrecall/vault";
import { binding, review } from "../../packages/preview/src/import.ts";
import { lines } from "../../packages/preview/src/samples.ts";
import { reviewPage } from "../../packages/preview/src/review.ts";
import { ownerRecall, remember, suggest } from "../../packages/preview/src/memory.ts";

const dir = mkdtempSync(join(tmpdir(), "ownrecall-ui-"));
const db = Vault.create(join(dir,"store"),"test");
try {
  const scope = { format:"dsh", source:"demo" };
  const bytes = lines({ type:"user/message", seq:1, data:{source:{kind:"user"},
    content:"我偏好深色主题。\n以后改成浅色。"} });
  review(db,"test",scope,bytes,review(db,"test",scope,bytes).token);
  const reader = db.reader(binding("test",scope));
  const original = suggest(scope,reader.read(reader.search("主题")[0].key))[0];
  const old = {topic:"theme",action:"assert",kind:"preference",validFrom:0,
    until:null,evidence:original.evidence,replaces:[]};
  const {token} = remember(db,"test","docs",old);
  remember(db,"test","docs",old,token);
  const page = join(dir,"review.html");
  assert.equal(reviewPage(db,"test",scope,"主题",page).candidates,2);
  // Instrument only this temporary page. Intercept the download and check the
  // actual Blob without writing into the machine's default download directory.
  const capture = `
  let captured;
  const originalURL = URL.createObjectURL;
  URL.createObjectURL = blob => { captured = blob; return originalURL.call(URL,blob); };
  HTMLAnchorElement.prototype.click = function() {
    if (this.download !== 'proposal.json' || !this.href.startsWith('blob:')) throw Error('download');
  };
  `;
  const hook = capture + `
  get('skip').click();
  if (get('kind').value !== '') throw Error('implicit classification');
  get('topic').value = 'theme';
  get('at').value = '2026-01-01T00:00';
  if (get('change').hidden) throw Error('missing correction notice');
  get('separate').checked=true;
  get('save').click();
  if (captured) throw Error('missing type');
  get('separate').checked=false;
  get('kind').value = 'preference';
  get('save').click();
  if (captured) throw Error('missing correction target');
  get('old').value='${token}';
  get('separate').checked=true;
  get('save').click();
  if (captured) throw Error('ambiguous correction');
  get('separate').checked=false;
  get('save').click();
  get('skip').click();
  if (!get('save').disabled) throw Error('empty selection');
  if (document.body.scrollWidth > innerWidth) throw Error('overflow');
  captured.text().then(json => {document.body.textContent = 'PASS-' + encodeURIComponent(json);});
  `;
  const html = readFileSync(page,"utf8").replace("</script>", hook + "</script>");
  writeFileSync(page,html);
  function drive(page,width) {
    const result = spawnSync(process.env.CHROME_BIN || "google-chrome", [
      "--headless", "--disable-gpu", "--no-first-run", "--disable-background-networking",
      "--user-data-dir="+join(dir,"profile-"+width), "--window-size="+width+",850",
      "--virtual-time-budget=2000", "--dump-dom", pathToFileURL(page).href,
    ], {encoding:"utf8", timeout:30_000});
    if (result.error) throw result.error;
    assert.equal(result.status,0,result.stderr.slice(-500));
    const payload = result.stdout.match(/<body>PASS-([^<]+)<\/body>/);
    assert(payload,"incomplete review at "+width);
    return JSON.parse(decodeURIComponent(payload[1]));
  }
  for (const width of [1200,390]) {
    const data=drive(page,width);
    assert.deepEqual(data.replaces,[token]);
    const preview = remember(db,"test","docs",data);
    assert.equal(preview.quote,"以后改成浅色。");
    remember(db,"test","docs",data,preview.token);
    assert.equal(ownerRecall(db,"test","docs","theme").entries[0].quote,preview.quote);
    console.log("Verified offline review, proposal and recall at requested width",width);
  }
  const latest=ownerRecall(db,"test","docs","theme").entries[0].id;
  const after={format:"dsh",source:"followup"};
  const withdrawal=lines({type:"user/message",seq:1,data:{source:{kind:"user"},content:"我撤回之前的主题偏好。"}});
  review(db,"test",after,withdrawal,review(db,"test",after,withdrawal).token);
  const target=join(dir,"withdraw.html");
  assert.equal(reviewPage(db,"test",after,"主题",target,"semantic").candidates,1);
  const checkWithdrawal=capture+`
  if (get('withdraw').hidden || !get('kind').hidden || !get('change').hidden) throw Error('wrong action');
  get('topic').value='theme';
  get('at').value='2026-01-02T00:00';
  get('confirm-withdraw').checked=true;
  get('save').click();
  if (captured) throw Error('missing withdrawal target');
  get('confirm-withdraw').checked=false;
  get('old').value='${latest}';
  get('save').click();
  if (captured) throw Error('implicit withdrawal');
  get('confirm-withdraw').checked=true;
  get('save').click();
  if (document.body.scrollWidth > innerWidth) throw Error('withdrawal overflow');
  captured.text().then(json => {document.body.textContent = 'PASS-' + encodeURIComponent(json);});
  `;
  writeFileSync(target,readFileSync(target,"utf8").replace("</script>",checkWithdrawal+"</script>"));
  for (const width of [1200,390]) {
    const data=drive(target,width);
    assert.deepEqual(data.replaces,[latest]);
    assert.equal(data.action,"withdraw");
    const preview=remember(db,"test","docs",data);
    assert.equal(preview.quote,"我撤回之前的主题偏好。");
    remember(db,"test","docs",data,preview.token);
    assert.equal(ownerRecall(db,"test","docs","theme").status,"unknown");
    console.log("Verified evidence-backed withdrawal at requested width",width);
  }
} finally { db.close(); rmSync(dir,{recursive:true,force:true}); }
