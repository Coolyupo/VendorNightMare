// Playwright helpers for the real Console. Playwright comes from web/node_modules (`npm ci` in web/).
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { cleanup, equal, origin, readState, root } from './lib.mjs';

export async function openBrowser() {
  const { chromium } = createRequire(join(root, 'web/package.json'))('playwright');
  const browser = await chromium.launch({
    // Chromium's own sandbox needs user namespaces, which containers and CI often lack.
    args: ['--no-sandbox'],
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  });
  cleanup(() => browser.close());
  return browser;
}
/** Signs in through the login form, in a browser context of its own. */
export async function consoleFor(browser, username, base = origin) {
  // The TLS proxy uses a self-signed certificate made by run.sh.
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const button = name => page.getByRole('button', { name, exact: true });
  const link = name => page.getByRole('link', { name, exact: true });
  await page.goto(base);
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password', { exact: true }).fill(readState().passwords[username]);
  await button('Sign in').click();
  const account = button('Account: ' + username);
  await account.waitFor();
  const cookie = (await context.cookies()).find(c => c.name === 'akuma_session');
  equal([cookie?.secure, cookie?.httpOnly], [true, true], 'browser cookie Secure, HttpOnly');
  return { page, button, link, account, menuitem: name => page.getByRole('menuitem', { name, exact: true }), project: page.getByLabel('Project', { exact: true }) };
}
