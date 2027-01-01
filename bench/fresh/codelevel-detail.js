// Same categories as codelevel.js, but prints each case with repo, commit and hit/miss.
const fs=require("fs"),path=require("path");const A=process.argv[2],dir=process.argv[3];
const {scanSource}=require(A+"/dist/scan");const {fixSource}=require(A+"/dist/fix");
const inl=/expect(\.soft)?\(\s*await\s+[\s\S]*?\.(count|textContent|innerText|isVisible|isHidden|isChecked|isEnabled|isDisabled|getAttribute|inputValue|title|url|allTextContents)\(/;
const decl=/^-\s*const\s+(\w+)\s*=\s*await\s+[\s\S]*\.(count|textContent|innerText|isVisible|isHidden|isChecked|isEnabled|isDisabled|getAttribute|inputValue|title|url|allTextContents|evaluate)\(/;
const isSleep=(t)=>/waitForTimeout|(?<![.\w])setTimeout\s*\(|\bsleep\s*\(/.test(t.replace(/test\.setTimeout|page\.setDefaultTimeout|setDefaultNavigationTimeout/g,""));
const out=[];
for(const f of fs.readdirSync(dir))for(const c of JSON.parse(fs.readFileSync(path.join(dir,f))))for(const s of c.specs){
  const L=s.diff.split("\n");const rem=L.filter(l=>l.startsWith("-")&&!l.startsWith("---"));const addL=L.filter(l=>l.startsWith("+")&&!l.startsWith("+++"));const add=addL.join("\n");
  const fnd=scanSource(s.before,s.file).filter(x=>!x.intentional);
  const inHunk=(x)=>s.hunks.some(([a,n])=>x.line>=a-1&&x.line<=a+Math.max(n,1));
  const kinds=[];
  if(rem.some(l=>/networkidle/.test(l)))kinds.push(["networkidle",fnd.some(x=>x.rule==="networkidle"&&inHunk(x))]);
  if(isSleep(rem.join("\n"))&&!isSleep(add))kinds.push(["hard sleep",fnd.some(x=>x.rule==="hard-sleep"&&inHunk(x))]);
  if(rem.some(l=>/\.(click|dblclick|check|uncheck|tap|hover|fill|selectOption|dragTo)\(\s*\{[^}]*force:\s*true/.test(l)))kinds.push(["force",fnd.some(x=>x.rule==="force-click"&&inHunk(x))]);
  const ir=rem.filter(l=>inl.test(l)); if(ir.length&&/await expect\(/.test(add)){const fl=fnd.filter(x=>x.rule==="non-retrying-assert").map(x=>x.snippet.replace(/\s/g,""));kinds.push(["read-once inline",ir.some(r=>fl.some(x=>r.slice(1).replace(/\s/g,"").startsWith(x.slice(0,30))))]);}
  const ds=L.map(l=>l.match(decl)).filter(Boolean).filter(m=>L.some(l=>new RegExp("^-\\s*expect(\\.soft)?\\(\\s*"+m[1]+"\\b").test(l)));
  if(ds.length&&/await expect\(|expect\.poll|waitForFunction|toPass/.test(add)){const fl=fnd.filter(x=>/read once, then asserted/.test(x.message)).map(x=>x.message.split(" = ")[0]);kinds.push(["read-once stored",ds.some(m=>fl.includes(m[1]))]);}
  const r2=rem.map(l=>l.slice(1).trim()),a2=addL.map(l=>l.slice(1).trim());const pairs=r2.filter(r=>r&&!r.startsWith("await")&&a2.includes("await "+r));
  if(pairs.length){const fx=fixSource(s.before,s.file).fixed.split("\n").map(l=>l.trim());kinds.push(["added await",pairs.every(p=>fx.includes("await "+p))]);}
  for(const [k,h] of kinds) out.push([c.repo,c.sha.slice(0,9),k,h?"HIT":"MISS",s.file.split("/").pop(),c.msg.slice(0,70)]);
}
out.sort();for(const r of out)console.log(r.join(" | "));
const by={};for(const r of out){by[r[0]]=by[r[0]]||[0,0];by[r[0]][1]++;if(r[3]==="HIT")by[r[0]][0]++;}console.log(by);
