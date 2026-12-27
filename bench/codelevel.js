// The precise test-code categories, measured identically on any dataset dir.
const fs=require("fs"),path=require("path");const A=path.resolve(process.argv[2]),dir=path.resolve(process.argv[3]);
const {scanSource}=require(A+"/dist/scan");const {fixSource}=require(A+"/dist/fix");
const rows=JSON.parse(fs.readFileSync(process.argv[4]));
const K=(k)=>rows.filter(r=>r.kinds.includes(k));
const out={};
for(const k of ["removed networkidle","removed hard sleep"]){const r=K(k);out[k]=[r.filter(x=>x.hit.length).length,r.length];}
// force: only real forced-click removals
let fT=0,fH=0,ri=0,rh=0,st=0,sh=0,at=0,am=0;
const inl=/expect(\.soft)?\(\s*await\s+[\s\S]*?\.(count|textContent|innerText|isVisible|isHidden|isChecked|isEnabled|isDisabled|getAttribute|inputValue|title|url|allTextContents)\(/;
const decl=/^-\s*const\s+(\w+)\s*=\s*await\s+[\s\S]*\.(count|textContent|innerText|isVisible|isHidden|isChecked|isEnabled|isDisabled|getAttribute|inputValue|title|url|allTextContents|evaluate)\(/;
for(const f of fs.readdirSync(dir))for(const c of JSON.parse(fs.readFileSync(path.join(dir,f))))for(const s of c.specs){
  const L=s.diff.split("\n");const rem=L.filter(l=>l.startsWith("-")&&!l.startsWith("---"));const addL=L.filter(l=>l.startsWith("+")&&!l.startsWith("+++"));const add=addL.join("\n");
  const fnd=scanSource(s.before,s.file);
  const fr=rem.filter(l=>/\.(click|dblclick|check|uncheck|tap|hover|fill|selectOption|dragTo)\(\s*\{[^}]*force:\s*true/.test(l));
  if(fr.length){fT++; if(fnd.some(x=>x.rule==="force-click"&&s.hunks.some(([a,n])=>x.line>=a-1&&x.line<=a+Math.max(n,1))))fH++;}
  const ir=rem.filter(l=>inl.test(l)); if(ir.length&&/await expect\(/.test(add)){ri++; const fl=fnd.filter(x=>x.rule==="non-retrying-assert").map(x=>x.snippet.replace(/\s/g,"")); if(ir.some(r=>fl.some(x=>r.slice(1).replace(/\s/g,"").startsWith(x.slice(0,30)))))rh++;}
  const ds=L.map(l=>l.match(decl)).filter(Boolean).filter(m=>L.some(l=>new RegExp("^-\\s*expect(\\.soft)?\\(\\s*"+m[1]+"\\b").test(l)));
  if(ds.length&&/await expect\(|expect\.poll|waitForFunction|toPass/.test(add)){st++; const fl=fnd.filter(x=>/read once, then asserted/.test(x.message)).map(x=>x.message.split(" = ")[0]); if(ds.some(m=>fl.includes(m[1])))sh++;}
  const r2=rem.map(l=>l.slice(1).trim()),a2=addL.map(l=>l.slice(1).trim());const pairs=r2.filter(r=>r&&!r.startsWith("await")&&a2.includes("await "+r));
  if(pairs.length){at++; const fx=fixSource(s.before,s.file).fixed.split("\n").map(l=>l.trim()); if(pairs.every(p=>fx.includes("await "+p)))am++;}
}
out["removed force (clicks)"]=[fH,fT];out["read-once inline"]=[rh,ri];out["read-once stored"]=[sh,st];out["added await (exact)"]=[am,at];
let h=0,t=0;for(const v of Object.values(out)){h+=v[0];t+=v[1];}
console.log(JSON.stringify(out),"TOTAL",h+"/"+t);
