import crypto from "node:crypto";
import http from "node:http";

// Gmail sign-in for the desktop app: Google's "Desktop app" OAuth clients accept any loopback port, so
// the app listens on 127.0.0.1 (a random port) only while one sign-in is in progress, opens Google in the
// system browser, and finishes with PKCE. The `state` value must come back unchanged; anything else is refused.

export type Loopback = { redirectUri: string; codeChallenge: string };
export type ConnectDeps = {
  authUrl(state: string, loopback: Loopback): string;
  exchange(code: string, loopback: { redirectUri: string; codeVerifier: string }): Promise<void>;
  open(url: string): void | Promise<void>;
  timeoutMs?: number;
};

const PAGE = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>body{font:16px -apple-system,sans-serif;background:#fdfbf7;color:#140808;display:grid;place-items:center;height:100vh;margin:0}
main{border:3px solid #140808;box-shadow:4px 4px 0 #140808;background:#fff;padding:28px 32px;max-width:440px}h1{margin:0 0 8px;font-size:22px}</style>
</head><body><main><h1>${title}</h1><p>${body}</p></main></body></html>`;

export function connectGmailLoopback(deps: ConnectDeps): Promise<void> {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const state = crypto.randomBytes(16).toString("base64url");
  let finished = false;

  return new Promise<void>((resolve, reject) => {
    let timer: NodeJS.Timeout | undefined;
    const server = http.createServer((req, res) => {
      const reply = (status: number, title: string, body: string) => {
        res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'", "Cache-Control": "no-store", Connection: "close" });
        res.end(PAGE(title, body));
      };
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method !== "GET" || url.pathname !== "/callback") return reply(404, "Not found", "Nothing here.");
      if (finished || url.searchParams.get("state") !== state) return reply(400, "Not this sign-in", "This link doesn't belong to the sign-in Offerward is waiting for. Start again from Offerward.");
      finished = true;
      const done = (err?: Error) => {
        clearTimeout(timer);
        server.close();
        server.closeAllConnections?.();
        if (err) reject(err);
        else resolve();
      };
      if (url.searchParams.get("error")) {
        reply(200, "Gmail wasn't connected", "You cancelled on Google's page. You can close this tab.");
        return done(new Error("Gmail sign-in was cancelled on Google's page."));
      }
      const redirectUri = `http://127.0.0.1:${(server.address() as { port: number }).port}/callback`;
      deps.exchange(url.searchParams.get("code") ?? "", { redirectUri, codeVerifier: verifier }).then(
        () => {
          reply(200, "Gmail is connected", "You can close this tab and go back to Offerward.");
          done();
        },
        (err: unknown) => {
          reply(500, "Gmail wasn't connected", "Google didn't accept the sign-in. Go back to Offerward and try again.");
          done(new Error(`Google didn't accept the sign-in: ${err instanceof Error ? err.message : String(err)}`));
        },
      );
    });
    server.on("error", (err) => reject(new Error(`Couldn't start the local sign-in listener: ${err.message}`)));
    server.listen(0, "127.0.0.1", async () => {
      const redirectUri = `http://127.0.0.1:${(server.address() as { port: number }).port}/callback`;
      timer = setTimeout(() => {
        if (finished) return;
        finished = true;
        server.close();
        server.closeAllConnections?.();
        reject(new Error("No answer from Google within 5 minutes. Choose Connect Gmail to try again."));
      }, deps.timeoutMs ?? 5 * 60_000);
      try {
        await deps.open(deps.authUrl(state, { redirectUri, codeChallenge: challenge }));
      } catch (err) {
        finished = true;
        clearTimeout(timer);
        server.close();
        reject(new Error(`Couldn't open your browser for Google sign-in: ${err instanceof Error ? err.message : String(err)}`));
      }
    });
  });
}
