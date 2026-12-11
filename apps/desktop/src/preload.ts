import { contextBridge, ipcRenderer } from "electron";
import { API_NAMES, type ApiName, type ApiReply } from "./shared/names";

// The window's only way into the app: named calls from a fixed list, plus a "something changed" signal.
// No Node, no ipcRenderer, no file system reaches the page.
const allowed = new Set<string>(API_NAMES);

contextBridge.exposeInMainWorld("offerward", {
  call(name: ApiName, arg?: unknown): Promise<ApiReply> {
    if (!allowed.has(name)) return Promise.resolve({ ok: false, message: "Unknown request." });
    return ipcRenderer.invoke("offerward:call", name, arg);
  },
  onChanged(fn: () => void): () => void {
    const listener = () => fn();
    ipcRenderer.on("offerward:changed", listener);
    return () => ipcRenderer.removeListener("offerward:changed", listener);
  },
});
