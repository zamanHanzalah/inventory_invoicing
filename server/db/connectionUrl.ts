/**
 * Shared connection-string helper used by both the Express server
 * (`server/db/client.ts`) and the end-to-end test fixtures
 * (`e2e-tests/fixtures/test-db.ts`).
 *
 * Supabase's direct endpoint (`db.<ref>.supabase.co`) is IPv6-only on
 * free/paid plans without the IPv4 add-on, so it fails to resolve on
 * IPv4-only machines ("ENOTFOUND db.<ref>.supabase.co"). When the configured
 * URL targets that host, transparently switch to the region's shared pooler
 * (Supavisor) session-mode host `aws-0-<region>.pooler.supabase.com:5432`,
 * whose username must be `<user>.<project-ref>` (the tenant id). A URL already
 * pointing at the pooler (or any other host) is used unchanged.
 */
function splitConnectionString(raw: string): {
  scheme: string;
  userinfo: string;
  host: string;
  pathPart: string;
  queryPart: string;
} | null {
  const schemeIdx = raw.indexOf("://");
  if (schemeIdx === -1) return null;
  const scheme = raw.slice(0, schemeIdx);
  const rest = raw.slice(schemeIdx + 3);
  const slashIdx = rest.search(/[/?]/);
  const authority = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
  const afterAuthority = slashIdx === -1 ? "" : rest.slice(slashIdx);
  const atIdx = authority.lastIndexOf("@");
  if (atIdx === -1) return null;
  const userinfo = authority.slice(0, atIdx);
  const host = authority.slice(atIdx + 1);
  const qIdx = afterAuthority.indexOf("?");
  const pathPart = qIdx === -1 ? afterAuthority : afterAuthority.slice(0, qIdx);
  const queryPart = qIdx === -1 ? "" : afterAuthority.slice(qIdx);
  return { scheme, userinfo, host, pathPart, queryPart };
}

/**
 * Rewrites a direct Supabase connection string to the IPv4 pooler form.
 * Done as a raw string rebuild rather than mutating `new URL()` fields —
 * assigning `.username` percent-encodes and we want the exact `<user>.<ref>`
 * form the pooler authenticates on.
 */
export function normalizeDatabaseUrl(
  raw: string,
  region = process.env.SUPABASE_REGION || "eu-central-1",
): string {
  const parts = splitConnectionString(raw);
  if (!parts) return raw;

  const hostOnly = parts.host.replace(/:\d+$/, "");
  const direct = hostOnly.match(/^db\.([a-z0-9]+)\.supabase\.co$/i);
  if (!direct) return raw;

  const ref = direct[1];
  const userColon = parts.userinfo.indexOf(":");
  const username =
    userColon === -1 ? parts.userinfo : parts.userinfo.slice(0, userColon);
  const password = userColon === -1 ? "" : parts.userinfo.slice(userColon + 1);

  if (!password) {
    throw new Error(
      "DATABASE_URL is missing the database password. Use: postgresql://postgres:<password>@db.<ref>.supabase.co:5432/postgres",
    );
  }

  // The pooler authenticates on `<username>.<project-ref>` (tenant id).
  const poolerUser = username.includes(".") ? username : `${username}.${ref}`;
  const poolerHost = `aws-0-${region}.pooler.supabase.com:5432`;
  const rebuilt = `${parts.scheme}://${poolerUser}:${password}@${poolerHost}${parts.pathPart}${parts.queryPart}`;

  console.log(
    `[db] direct Supabase host is IPv6-only; using pooler ${poolerHost} as ${poolerUser} (set SUPABASE_REGION to override).`,
  );
  return rebuilt;
}
