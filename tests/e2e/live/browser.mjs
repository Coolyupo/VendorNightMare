// AC3: what admin and alice can see and do in the real Console.
import { LOCAL, check, equal, ok, openConsole, origin, requireInstalled, scenario, until } from './lib.mjs';
import { consoleFor, openBrowser } from './console.mjs';
import { TEAMS, ensureFixtures } from './fixtures.mjs';

const ADMIN_PAGES = ['Tenants', 'Users', 'Groups'];

await scenario('browser', async () => {
  requireInstalled();
  await openConsole();
  await ensureFixtures();
  const browser = await openBrowser();
  const sessions = {};
  for (const user of ['admin', 'alice']) {
    if (!await check(`${user} signs in through the login form`, async () => {
      sessions[user] = await consoleFor(browser, user);
    })) return;
  }
  const { admin, alice } = sessions;
  const projects = async ({ project }) => {
    await project.locator('option').first().waitFor({ state: 'attached' });
    return project.locator('option').allTextContents();
  };

  await check('admin can choose both projects', async () => {
    const names = await projects(admin);
    for (const team of TEAMS) ok(names.includes(team), `${team} is missing`);
  });
  await check('alice can choose only team-a', async () => equal(await projects(alice), ['team-a'], 'projects'));
  await check('admin has the administration links and opens Users', async () => {
    await admin.account.click();
    for (const name of ADMIN_PAGES) await admin.menuitem(name).waitFor();
    await admin.menuitem('Users').click();
    await admin.page.getByRole('row').filter({ hasText: 'alice' }).first().waitFor();
    equal(await admin.page.getByText('Access denied').count(), 0, '"Access denied" messages');
  });
  await check('alice has no administration links', async () => {
    await alice.link('Workloads').waitFor();
    await alice.account.click();
    for (const name of ADMIN_PAGES) equal(await alice.menuitem(name).count(), 0, `${name} menu items`);
  });
  for (const name of ADMIN_PAGES) {
    const path = `/admin/${name.toLowerCase()}`;
    await check(`alice opening ${path} directly is denied`, async () => {
      await alice.page.goto(origin + path);
      await alice.page.getByText('Access denied').waitFor();
    });
  }
  await check("the API refuses alice's browser session too: users 403, team-b 403, team-a 200", async () => {
    equal(await alice.page.evaluate(base => Promise.all([
      '/apis/iam.akuma.io/v1alpha1/users', '/api/v1/namespaces/team-b/pods', '/api/v1/namespaces/team-a/pods'
    ].map(async path => (await fetch(base + path)).status)), LOCAL), [403, 403, 200], 'statuses');
  });
  await check('signing out ends only that session', async () => {
    const status = ({ page }) => page.evaluate(async () => (await fetch('/auth/session')).status);
    await alice.account.click();
    await alice.menuitem('Sign out').click();
    await alice.button('Sign in').waitFor();
    await until("alice's session to end", async () => await status(alice) === 401, 10);
    equal(await status(admin), 200, "admin's session");
  });
});
