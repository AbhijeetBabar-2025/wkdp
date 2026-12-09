# CI and code analysis

Every push to `main` and every pull request runs `.github/workflows/ci.yml`:

| Job | Runs on | What it checks |
|---|---|---|
| verify | GitHub-hosted | type check, lint, unit + feature + security tests with a coverage floor, production build, then HTTP security tests and real-browser UI↔backend flows against that build |
| core-on-electron | GitHub-hosted | runs the `core` and `desktop` vitest projects on the pinned Electron 44's bundled Node 24 (`ELECTRON_RUN_AS_NODE=1`), proving the core works inside the Mac app |
| desktop-launch | GitHub-hosted macOS | builds the Mac app and drives it with Playwright (`npm run test:desktop`): usage notice, Setup, bridge, screens |
| security | GitHub-hosted | gitleaks (leaked secrets in history), Semgrep (OWASP / Node / React / secrets rules, fails on ERROR), `npm audit` (fails on high/critical) |
| sonarqube | your Mac mini (self-hosted runner), pushes to `main` only, never pull requests | SonarQube analysis + quality gate (bugs, vulnerabilities, security hotspots, duplication, coverage) |

Every push to `main` also runs `.github/workflows/notify-mirror.yml`, which tells the maintainer's private mirror to copy `main` (one way, public to private). It does nothing unless the `SYNC_TOKEN` and `SYNC_TARGET` secrets are set, so forks skip it.

Pushing a tag like `v0.2.0` runs `.github/workflows/release.yml`: the same checks on macOS, then the unsigned `.dmg` and its SHA-256 sum are published on a GitHub Release. The tag must match `apps/desktop/package.json`'s version.

## One-time SonarQube setup (Mac mini)

1. `cd infra/sonarqube && SONAR_DB_PASSWORD=<pick one> docker compose up -d` — wait ~1 min, open http://localhost:9000, log in with SonarQube's initial admin account and set a new password when prompted. The compose file binds to localhost only and has no default DB password.
2. Create a project manually: key `workedup`. Generate a **project analysis token**.
3. Install a GitHub self-hosted runner on the Mac mini: GitHub → repo → Settings → Actions → Runners → *New self-hosted runner* (macOS, ARM64); follow the commands; when asked for labels add `macmini`. Run it as a service: `./svc.sh install && ./svc.sh start`.
4. GitHub → repo → Settings → Environments → create (or reuse) an environment, e.g. `job-hunt-hq`:
   - Secret `SONAR_TOKEN` = the token from step 2
   - Secret `SONAR_HOST_URL` = `http://localhost:9000`
   - Variable `SONAR_ENABLED` = `true`

   These are environment-scoped, so the `sonarqube` job in `.github/workflows/ci.yml`
   declares `environment: job-hunt-hq` to read them. Check that environment
   has no required-reviewers/wait-timer protection rule, or every run will
   pause for manual approval instead of running automatically.
5. Push any commit — the `sonarqube` job appears and reports to http://localhost:9000.

The repo is private, so the self-hosted runner only runs your own workflows. Don't make the repo public while the runner is attached.

## Recommended: protect `main`

Settings → Branches → add a rule for `main`: require a pull request, and require status checks `verify`, `core-on-electron`, `security` (and `sonarqube` once enabled).
