import { coreConfig, requireSecret, secret } from "./config";

// "Sign In with LinkedIn using OpenID Connect" — identity only (name, email, photo).
// LinkedIn's API does not expose full profiles or job applications to third-party apps.

const AUTH_URL = "https://www.linkedin.com/oauth/v2/authorization";
const TOKEN_URL = "https://www.linkedin.com/oauth/v2/accessToken";
const USERINFO_URL = "https://api.linkedin.com/v2/userinfo";

export function linkedinConfigured(): boolean {
  return !!(secret("LINKEDIN_CLIENT_ID") && secret("LINKEDIN_CLIENT_SECRET"));
}

function redirectUri(): string {
  return `${coreConfig().appUrl}/api/auth/linkedin/callback`;
}

export function linkedinAuthUrl(state: string): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: requireSecret("LINKEDIN_CLIENT_ID"),
    redirect_uri: redirectUri(),
    state,
    scope: "openid profile email",
  });
  return `${AUTH_URL}?${params}`;
}

export type LinkedInProfile = { sub: string; name: string; email?: string; email_verified?: boolean; picture?: string };

export async function linkedinExchange(code: string): Promise<LinkedInProfile> {
  const tokenRes = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri(),
      client_id: requireSecret("LINKEDIN_CLIENT_ID"),
      client_secret: requireSecret("LINKEDIN_CLIENT_SECRET"),
    }),
  });
  if (!tokenRes.ok) throw new Error(`LinkedIn token exchange failed: ${tokenRes.status} ${await tokenRes.text()}`);
  const { access_token } = (await tokenRes.json()) as { access_token: string };

  const infoRes = await fetch(USERINFO_URL, { headers: { Authorization: `Bearer ${access_token}` } });
  if (!infoRes.ok) throw new Error(`LinkedIn userinfo failed: ${infoRes.status}`);
  return (await infoRes.json()) as LinkedInProfile;
}
