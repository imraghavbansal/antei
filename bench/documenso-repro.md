# Reproduction on a real app: Documenso

Goal: measure, on a real app, how often its flake-prone tests fail with plain reruns versus with `antei verify --stress`.

Time: about an hour, mostly waiting for installs and the build. Run everything inside **WSL (Ubuntu)**, not cmd. Documenso's scripts are written for Linux shells.

## 0. One-time setup (Windows)

1. Install **Docker Desktop** from docker.com, open it once, and in Settings → Resources → WSL integration, turn on Ubuntu.
2. In PowerShell (as admin): `wsl --install -d Ubuntu`, restart if asked, then open **Ubuntu** from the Start menu.
3. In Ubuntu:

```bash
curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/master/install.sh | bash
source ~/.bashrc
nvm install 24
npm i -g npm@11
```

## 1. Get Documenso running (Ubuntu)

```bash
cd ~
git clone --depth 1 https://github.com/documenso/documenso
cd documenso
cp .env.example .env
npm run dx            # installs, starts Postgres + mail in Docker, migrates, seeds (10-20 min)
npm run build         # 10-20 min
npx playwright install --with-deps chromium
```

Write down the commit you tested: `git log -1 --format='%h %cs'`.

Leave this running in its own Ubuntu window:

```bash
cd ~/documenso && npm run start -w @documenso/remix
```

Wait until http://localhost:3000 opens in your browser.

## 2. Add antei (second Ubuntu window)

```bash
cd ~/documenso
npm i -D @nancys6549/antei -w @documenso/app-tests
cd packages/app-tests
export NODE_OPTIONS='--import tsx'
```

## 3. Baseline: plain reruns, retries off

These are the Documenso specs antei flags most (hard sleeps):

```bash
npx antei verify e2e/folders/team-account-folders.spec.ts --repeat 20 --label before
npx antei verify e2e/document-flow/stepper-component.spec.ts --repeat 20 --label before
npx antei verify e2e/webhooks/webhooks-crud.spec.ts --repeat 20 --label before
```

Copy each "X/Y runs passed" line.

## 4. Under stress

Stress needs the specs to import from antei. This swaps the import in those three files only:

```bash
for f in e2e/folders/team-account-folders.spec.ts e2e/document-flow/stepper-component.spec.ts e2e/webhooks/webhooks-crud.spec.ts; do
  sed -i "s#from '@playwright/test'#from '@nancys6549/antei/test'#" "$f"
done
npx antei verify e2e/folders/team-account-folders.spec.ts --repeat 20 --stress --label stress
npx antei verify e2e/document-flow/stepper-component.spec.ts --repeat 20 --stress --label stress
npx antei verify e2e/webhooks/webhooks-crud.spec.ts --repeat 20 --stress --label stress
npx antei report
```

Copy the "X/Y runs passed" lines and the root-cause lines under them. `flake-proof.html` is in `packages/app-tests`.

Put things back afterwards: `git checkout e2e/`.

## 5. Bring back

Paste into the chat: the commit, the three baseline lines, the three stress lines, and any errors. Those numbers go into `docs/benchmark.md` as they are, including "0 failures" if that's what happens. A flaky test can pass 20/20 on a fast laptop; that's a result too.

## If something breaks

- `npm run dx` fails on Docker: make sure Docker Desktop is open and WSL integration is on for Ubuntu.
- Tests fail on login or email: the mail container (Inbucket) must be running, check with `docker ps`.
- Every run fails the same way: the server at :3000 isn't up, or the build is stale. Rebuild and restart it.
