import { isIP } from "node:net";
import { promises as dns } from "node:dns";

// Outbound HTTP for user-supplied URLs (careers pages) and public ATS APIs.
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140 Safari/537.36 JobHuntHQ";

function isPrivateIpv4(a: number, b: number): boolean {
  return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}

function isPrivateHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();

  // Hostname checks (not IPv6 literals)
  if (!h.includes(":")) {
    if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
    const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
    if (m) {
      const [a, b] = [Number(m[1]), Number(m[2])];
      return isPrivateIpv4(a, b);
    }
    return false;
  }

  // IPv6 literal checks
  if (h === "::" || h === "::1") return true;

  // IPv4-mapped IPv6 (hexadecimal): ::ffff:hhhh:hhhh or ::hhhh:hhhh (last 32 bits as hex)
  // Handles both mapped (::ffff:a.b.c.d) and compatible (::a.b.c.d) forms normalized to hex
  const hexmapped = h.match(/^::(?:ffff:)?([0-9a-f]{1,4}):(?:[0-9a-f]{1,4})$/i);
  if (hexmapped) {
    const h1 = parseInt(hexmapped[1], 16);
    const a = (h1 >> 8) & 0xff;
    const b = h1 & 0xff;
    return isPrivateIpv4(a, b);
  }

  // IPv4-mapped IPv6 (dotted form): ::ffff:a.b.c.d or ::a.b.c.d
  // Handles raw resolver output (dns.lookup may return IPv4-mapped in dotted form)
  const dotmapped = h.match(/^::(?:ffff:)?(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (dotmapped) {
    const [a, b] = [Number(dotmapped[1]), Number(dotmapped[2])];
    return isPrivateIpv4(a, b);
  }

  // IPv6 prefix checks: fc00::/7, fe80::/10, fec0::/10
  const hextet = h.split(":")[0];
  // Fail closed for :: forms (compressed addresses starting with ::) that we cannot classify
  if (!hextet) return true;
  const val = parseInt(hextet, 16);
  // fc00::/7 (fc and fd prefix)
  if ((val & 0xfe00) === 0xfc00) return true;
  // fe80::/10 (fe80 to febf)
  if (val >= 0xfe80 && val <= 0xfebf) return true;
  // fec0::/10 (fec0 to feff)
  if (val >= 0xfec0 && val <= 0xfeff) return true;

  // For regular IPv6 addresses (not starting with ::), unknown hextets are treated as public
  return false;
}

export function isPublicHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password && !isPrivateHost(u.hostname);
  } catch {
    return false;
  }
}

async function defaultResolve(host: string): Promise<string[]> {
  // Strip brackets from IPv6 literals before checking with isIP
  const unbracketed = host.replace(/^\[|\]$/g, "");
  // If it's already an IP literal, return as-is
  if (isIP(unbracketed)) {
    return [unbracketed];
  }
  try {
    const results = await dns.lookup(host, { all: true });
    return results.map((r) => r.address);
  } catch {
    throw new Error(`DNS lookup failed: ${host}`);
  }
}

/** Create a fetch() that refuses private networks and re-validates every redirect hop via DNS. */
export function createSafeFetch(resolve: (host: string) => Promise<string[]> = defaultResolve): Fetcher {
  return async (url, init = {}) => {
    let current = url;
    for (let hop = 0; hop <= 3; hop++) {
      if (!isPublicHttpUrl(current)) throw new Error(`URL not allowed: ${current}`);
      const u = new URL(current);
      // For IPv6 literals (contains :), skip DNS resolution; isPublicHttpUrl already validated them
      const unbracketed = u.hostname.replace(/^\[|\]$/g, "");
      const addresses = unbracketed.includes(":") ? [unbracketed] : await resolve(u.hostname);
      for (const addr of addresses) {
        if (isPrivateHost(addr)) throw new Error(`URL not allowed: ${current}`);
      }
      const res = await fetch(current, {
        ...init,
        redirect: "manual",
        headers: { "User-Agent": UA, Accept: "text/html,application/json;q=0.9,*/*;q=0.8", ...(init.headers ?? {}) },
        signal: init.signal ?? AbortSignal.timeout(15_000),
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        await res.body?.cancel();
        current = new URL(res.headers.get("location")!, current).toString();
        continue;
      }
      return res;
    }
    throw new Error(`Too many redirects: ${url}`);
  };
}

/** fetch() that refuses private networks and re-validates every redirect hop. */
export const safeFetch = createSafeFetch();
