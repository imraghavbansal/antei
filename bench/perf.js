// Wall time and peak memory of `antei scan` over each repo's test files, measured in-process.
const { execFileSync } = require("child_process");
const repos = process.argv.slice(3), cli = process.argv[2] + "/dist/cli.js";
let tot = 0, peak = 0, files = 0;
for (const r of repos) {
  const out = execFileSync(process.execPath, ["-e", `
    const t0=process.hrtime.bigint(); let peak=0; const iv=setInterval(()=>{peak=Math.max(peak,process.memoryUsage().rss)},5);
    process.argv=[process.argv[0],"${cli}","scan","${r}","--json"];
    const w=process.stdout.write.bind(process.stdout); let buf=""; process.stdout.write=(s)=>{buf+=s;return true};
    require("${cli}");
    peak=Math.max(peak,process.memoryUsage().rss); clearInterval(iv);
    const ms=Number(process.hrtime.bigint()-t0)/1e6; const n=JSON.parse(buf).files.length;
    w(JSON.stringify({ms,peak,n}));`], { encoding: "utf8", maxBuffer: 1 << 28 });
  const m = JSON.parse(out); tot += m.ms; peak = Math.max(peak, m.peak); files += m.n;
  console.log(r.padEnd(26), String(m.n).padStart(4), "files", (m.ms / 1000).toFixed(2), "s", (m.peak / 1048576).toFixed(0), "MB");
}
console.log("TOTAL", files, "files", (tot / 1000).toFixed(1), "s, peak", (peak / 1048576).toFixed(0), "MB RSS");
