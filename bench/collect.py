# For every "flak*" commit that touched a Playwright spec, save the spec before and after the fix
# plus the line ranges the fix changed in the BEFORE file.
import subprocess, json, re, os, sys
B = os.path.dirname(os.path.abspath(__file__))
SPEC = re.compile(r'(\.spec\.(ts|js|tsx|mjs)|\.test\.(ts|js)|e2e.*\.(ts|js))$')
PW = re.compile(r'@playwright/test|e2e-test-utils-playwright|\bpage\.(goto|locator|getBy|click|fill|waitFor)|\{\s*page\b')
NOT_PW = re.compile(r"from\s+['\"](vitest|@jest/globals|jest|mocha|node:test|@testing-library/[\w-]+)['\"]")
def git(d, *a):
    return subprocess.run(["git", "-C", d, *a], capture_output=True, text=True, timeout=120).stdout
repo, limit = sys.argv[1], int(sys.argv[2])
d = os.path.join(B, repo.replace("/", "_"))
out = []
log = git(d, "log", "--format=%H\t%s", "-i", "--grep=flak", "--since=2023-01-01", "--", "*.spec.ts", "*.spec.js", "*.test.ts", "*e2e*")
for line in log.splitlines():
    if len(out) >= limit: break
    sha, msg = line.split("\t", 1)
    if re.search(r'\b(revert|skip|disable|quarantine)\b', msg, re.I) and not re.search(r'\bfix', msg, re.I): pass
    files = [f for f in git(d, "diff-tree", "--no-commit-id", "-r", "--name-only", sha + "^", sha).splitlines() if SPEC.search(f)]
    specs = []
    for f in files:
        before = git(d, "show", f"{sha}^:{f}")
        if not before or NOT_PW.search(before[:20000]) or not PW.search(before[:20000]): continue
        after = git(d, "show", f"{sha}:{f}")
        diff = git(d, "diff", "-U0", sha + "^", sha, "--", f)
        hunks = []
        for m in re.finditer(r'^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@', diff, re.M):
            s, n = int(m.group(1)), int(m.group(2) if m.group(2) is not None else 1)
            hunks.append([s, n])
        specs.append({"file": f, "before": before, "after": after, "diff": diff, "hunks": hunks})
    if specs:
        out.append({"repo": repo, "sha": sha, "msg": msg, "specs": specs})
json.dump(out, open(os.path.join(B, os.environ.get("BENCH_DIR", "data"), repo.replace("/", "_") + ".json"), "w"))
print(repo, len(out), "commits with Playwright spec changes")
