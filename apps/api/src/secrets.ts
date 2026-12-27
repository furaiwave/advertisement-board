/*
 * `npm run secrets`: makes the secret lines for .env. It only prints them; nothing is saved or
 * sent anywhere.
 */
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { hashPassword } from './admin/password';
import { encodeBase32 } from './admin/totp';

const MIN_LENGTH = 16;

async function main() {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  const typed = (
    await rl.question('Admin password (just Enter to make a random one): ')
  ).trim();
  rl.close();
  if (typed && typed.length < MIN_LENGTH) {
    console.error(`Too short: use at least ${MIN_LENGTH} characters.`);
    process.exitCode = 1;
    return;
  }
  const password = typed || randomBytes(18).toString('base64url');
  const totp = encodeBase32(randomBytes(20));

  console.log(`
Put these lines in apps/api/.env and restart the API:

ADMIN_TOKEN=${await hashPassword(password)}
ADMIN_TOTP_SECRET=${totp}
DATA_KEY=${randomBytes(32).toString('base64url')}

Save these in your password manager, they are not shown again:

  ${typed ? 'Admin password:     the one you typed' : `Admin password:     ${password}`}
  Authenticator key:  ${totp}   (in the app: "enter a setup key", time based)
  DATA_KEY:           the line above. Without it the buyers' emails can't be read again.

Already have a DATA_KEY? Keep yours, or write the new one, a comma, then the old one.`);
}
void main();
