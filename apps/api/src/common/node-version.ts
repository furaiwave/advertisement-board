/**
 * First Node.js release of each supported line without the publicly known vulnerabilities we are
 * aware of (security releases of December 2026). `npm audit` checks packages, never Node itself,
 * so raise these when https://nodejs.org/en/blog/vulnerability announces new ones.
 */
const SAFE: Readonly<Record<number, string>> = {
  22: '22.24.0',
  24: '24.24.0',
  26: '26.15.0',
};
const NEWEST_LINE = Math.max(...Object.keys(SAFE).map(Number));

/** What is wrong with running on this Node.js version, or null if nothing is known. */
export function nodeProblem(version: string): string | null {
  const [major, minor, patch] = version.split('.').map(Number);
  if (major > NEWEST_LINE) return null; // newer than this list
  const safe = SAFE[major];
  if (!safe)
    return `Node.js ${version} gets no security fixes any more: install ${SAFE[24]} or newer`;
  const [, safeMinor, safePatch] = safe.split('.').map(Number);
  if (minor > safeMinor || (minor === safeMinor && patch >= safePatch))
    return null;
  return `Node.js ${version} has known vulnerabilities: install ${safe} or newer`;
}
