import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, safeStorage, session, shell, Tray, type IpcMainInvokeEvent } from "electron";
import { configureCore } from "@offerward/core/config";
import { withAccount } from "@offerward/core/account";
import type { AccountRow } from "@offerward/core/accounts";
import { stopAllBackground } from "@offerward/core/background";
import { coreEvents, needsYouCount } from "@offerward/core/events";
import { startAccount } from "@offerward/core/lifecycle";
import { setPref, isPaused } from "@offerward/core/engine/prefs";
import { checkNow } from "@offerward/core/engine/actions";
import { callApi, createApi } from "./api";
import { localAccount } from "./local";
import { needsYouNotice, outcomeNotice, trayTitle, type Notice } from "./notify";
import { desktopPaths, moveOldDataFolder } from "./paths";
import { SECRET_NAMES, SETTING_NAMES, Store, type DesktopSecret, type DesktopSetting } from "./store";
import { READS, type ApiName } from "../shared/names";

// Electron wiring only: everything the window can do is in api.ts, and the work is the core's.

// Tests (and a second profile) point the app at another folder; otherwise ~/Library/Application Support/Offerward.
app.setName("Offerward");
if (!process.env.OFFERWARD_DESKTOP_HOME && moveOldDataFolder(app.getPath("appData"))) console.log("[offerward-desktop] moved the WorkedUp data folder to Offerward");
app.setPath("userData", process.env.OFFERWARD_DESKTOP_HOME || path.join(app.getPath("appData"), "Offerward"));

const MAX_RESUME_BYTES = 10 * 1024 * 1024;
const RENDERER = path.join(__dirname, "renderer", "index.html");
const log = (...a: unknown[]) => console.log("[offerward-desktop]", ...a);

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let account: AccountRow;
let quitting = false;
let stopped = false;
let lastNeedsYou: number | undefined;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => showWindow());
  app.whenReady().then(start).catch((err) => {
    dialog.showErrorBox("Offerward couldn't start", err instanceof Error ? err.message : String(err));
    app.exit(1);
  });
}

function start() {
  const paths = desktopPaths({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath, appPath: app.getAppPath(), userData: app.getPath("userData") });
  const store = new Store(paths.storeDir, safeStorage);
  // Before anything touches the core (P2 carry-forward h): explicit paths, the store's secrets and settings,
  // no resume folder (resumes come from the file dialog), and never file: URLs in the engine.
  configureCore({
    dataDir: paths.dataDir,
    skillsDirs: paths.skillsDirs,
    resumeFolder: null,
    secrets: { get: (n) => ((SECRET_NAMES as readonly string[]).includes(n) ? store.secret(n as DesktopSecret) : undefined) },
    settings: { get: (n) => ((SETTING_NAMES as readonly string[]).includes(n) ? store.setting(n as DesktopSetting) : undefined) },
    flags: { headless: process.env.APPLY_HEADLESS !== "0", allowFileUrls: false, engineEnabled: process.env.AUTO_APPLY_ENABLED !== "0" },
  });
  account = localAccount();
  const api = createApi({
    store,
    account: () => account,
    pickResumeFile: pickResume,
    openExternal: (url) => shell.openExternal(url),
    // Packaged: Resources/THIRD_PARTY_LICENSES.txt (electron-builder.yml); from the repo: beside main.cjs in dist/.
    openLicenses: () => shell.openPath(app.isPackaged ? path.join(process.resourcesPath, "THIRD_PARTY_LICENSES.txt") : path.join(__dirname, "THIRD_PARTY_LICENSES.txt")),
  });

  ipcMain.handle("offerward:call", async (event: IpcMainInvokeEvent, name: unknown, arg: unknown) => {
    if (!fromOurWindow(event)) return { ok: false, message: "Unknown request." };
    const reply = await callApi(api, account, name, arg);
    if (reply.ok && !READS.includes(name as ApiName)) changed();
    return reply;
  });

  coreEvents.on("apply:outcome", (e) => {
    if (e.accountId !== account.id) return;
    notify(outcomeNotice(e));
    changed();
  });
  coreEvents.on("needsYou:changed", (e) => {
    if (e.accountId !== account.id) return;
    notify(needsYouNotice(lastNeedsYou, e.count));
    lastNeedsYou = e.count;
    changed();
  });
  coreEvents.on("sync:done", (e) => e.accountId === account.id && changed());
  coreEvents.on("background:error", (e) => e.accountId === account.id && log(`${e.source} error:`, e.message));

  // Packaged builds take the icon from the bundle; when run from the repo, show the logo in the Dock too.
  if (!app.isPackaged) app.dock?.setIcon(path.join(__dirname, "assets", "brand", "offerward-app-icon-1024.png"));
  lockDownSessions();
  lastNeedsYou = withAccount(account, needsYouCount);
  startAccount(account);
  createTray();
  showWindow();
  log("started; data in", paths.dataDir);
}

/** Only our own page, loaded from our own file, may call in. */
function fromOurWindow(event: IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url ?? "";
  return !!win && event.sender === win.webContents && url.startsWith("file://") && decodeURIComponent(new URL(url).pathname) === RENDERER;
}

function lockDownSessions() {
  // No camera, microphone, location or notifications prompts from the page.
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
}

function createWindow(): BrowserWindow {
  const w = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 820,
    minHeight: 560,
    title: "Offerward",
    backgroundColor: "#faf8f3",
    show: false,
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  w.webContents.on("will-navigate", (e) => e.preventDefault());
  w.once("ready-to-show", () => w.show());
  // Closing the window keeps the engine running in the menu bar; Quit (menu bar or ⌘Q) stops it.
  w.on("close", (e) => {
    if (quitting) return;
    e.preventDefault();
    w.hide();
  });
  w.on("closed", () => (win = null));
  w.loadFile(RENDERER);
  return w;
}

function showWindow() {
  if (!account) return;
  if (!win) win = createWindow();
  else {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
}

function changed() {
  win?.webContents.send("offerward:changed");
  refreshTray();
}

function notify(n: Notice | null) {
  if (!n || !Notification.isSupported()) return;
  const note = new Notification({ title: n.title, body: n.body, silent: false });
  note.on("click", showWindow);
  note.show();
}

function trayImage() {
  const img = nativeImage.createFromPath(path.join(__dirname, "assets", "trayTemplate.png"));
  img.setTemplateImage(true);
  return img;
}

function createTray() {
  tray = new Tray(trayImage());
  tray.setToolTip("Offerward");
  refreshTray();
}

function refreshTray() {
  if (!tray) return;
  const { paused, needs } = withAccount(account, () => ({ paused: isPaused(), needs: needsYouCount() }));
  tray.setTitle(trayTitle(needs));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: needs ? `${needs} need${needs === 1 ? "s" : ""} you` : "Nothing needs you", enabled: false },
    { label: paused ? "Auto-apply paused" : "Auto-apply running", enabled: false },
    { type: "separator" },
    { label: "Open Offerward", click: showWindow },
    { label: paused ? "Resume auto-apply" : "Pause auto-apply", click: () => { withAccount(account, () => setPref("paused", paused ? "0" : "1")); changed(); } },
    { label: "Check jobs now", click: () => { void withAccount(account, checkNow).then((r) => { notify({ title: r.ok ? "Checked for jobs" : "Check for jobs had problems", body: r.message.slice(0, 240) }); changed(); }); } },
    { type: "separator" },
    { label: "Quit Offerward", click: () => app.quit() },
  ]));
}

async function pickResume(): Promise<{ filename: string; buf: Buffer } | null> {
  const opts: Electron.OpenDialogOptions = { title: "Choose your resume", properties: ["openFile"], filters: [{ name: "Resumes", extensions: ["pdf", "docx", "txt", "md"] }] };
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  const file = r.filePaths[0];
  if (r.canceled || !file) return null;
  const size = fs.statSync(file).size;
  if (size > MAX_RESUME_BYTES) throw new Error(`${path.basename(file)} is larger than 10 MB; choose a smaller file.`);
  return { filename: path.basename(file), buf: fs.readFileSync(file) };
}

// Quit waits for in-flight work, so a submit is never cut off halfway.
app.on("before-quit", (e) => {
  quitting = true;
  if (stopped) return;
  e.preventDefault();
  log("quitting: waiting for running work to finish");
  stopAllBackground()
    .catch((err) => log("stop failed:", err instanceof Error ? err.message : err))
    .finally(() => {
      stopped = true;
      app.quit();
    });
});
app.on("activate", showWindow);
// The menu bar keeps it running with no window open.
app.on("window-all-closed", () => {});
