# Install on a Mac (beta)

The Mac app (see the README) is the simplest way to use Offerward on a Mac. If you prefer the web app with several accounts, you can still run it like an installed Mac app. A small background service starts the server when you log in, and Safari puts the app in your Dock in its own window.

This takes about 10 minutes. It assumes you have already done the steps under **Run** in the [README](../README.md): `.env` filled in, and `npm install` done.

## 1. Build once

```bash
cd /path/to/offerward   # where you cloned it
npm run build
```

Run `npm run build` again after every `git pull`. Then restart the service as described in step 4.

## 2. Start the server at login

Create `~/Library/LaunchAgents/com.offerward.jobhunt.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.offerward.jobhunt</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/zsh</string><string>-lc</string>
    <string>cd "/path/to/offerward" &amp;&amp; exec npm run start -- -p 3000 -H 127.0.0.1</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>/tmp/jobhunt.log</string>
  <key>StandardErrorPath</key><string>/tmp/jobhunt.log</string>
</dict>
</plist>
```

- `zsh -lc` loads your login shell, so launchd finds the same `node` and `npm` that your Terminal uses.
- `-H 127.0.0.1` keeps the app on this Mac only. Sign-in redirects go to `APP_URL`, so keep `APP_URL=http://localhost:3000` in `.env`. Google and LinkedIn only accept the redirect URLs registered in their consoles.

Load it:

```bash
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.offerward.jobhunt.plist
curl -sI http://localhost:3000 | head -1   # expect an HTTP status line
```

## 3. Add it to the Dock

1. Open **http://localhost:3000** in Safari and sign in.
2. Choose **File → Add to Dock…**, name it "Job Hunt HQ", and click **Add**.

The app is now in the Dock, Launchpad and Spotlight. It opens in its own window with no browser toolbar, and it remembers your sign-in for 30 days.

## 4. Day-to-day

| To… | Run |
|---|---|
| Restart after a rebuild | `launchctl kickstart -k gui/$(id -u)/com.offerward.jobhunt` |
| See logs | `tail -f /tmp/jobhunt.log` |
| Stop until next login | `launchctl bootout gui/$(id -u)/com.offerward.jobhunt` |
| Uninstall | Run the stop command, delete the plist, then drag the Dock app out of `~/Applications` |

## Troubleshooting

- **The Dock app shows "Safari can't connect".** The service isn't running. Check `/tmp/jobhunt.log`. The usual causes are a missing build (run step 1) or something else using port 3000 (`lsof -nP -iTCP:3000 -sTCP:LISTEN`).
- **Sign-in sends you somewhere else.** Make sure `APP_URL` in `.env` is `http://localhost:3000`, then restart the service.
- **Using it from your phone.** This setup is for this Mac only. To reach it from another device on your Wi-Fi, you would bind the server to the Mac's LAN IP and set `APP_URL` to match. Google and LinkedIn sign-in won't work that way, so this is not recommended for daily use.

## What's next

The real installable app is Project 2. It's an Electron `.dmg` with a native UI and no local web server, and it's scheduled after beta testing. See `docs/superpowers/specs/2026-10-07-desktop-programme-and-shared-core-design.md`.
