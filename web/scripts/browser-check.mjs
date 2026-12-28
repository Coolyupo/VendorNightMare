import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const root = resolve('node_modules/.cache/mock-dist');
const types = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.ttf': 'font/ttf'
};
const server = createServer(async (req, res) => {
  let path = resolve(root, '.' + new URL(req.url, 'http://localhost').pathname);
  if (!path.startsWith(root + '/') && path !== root) {
    res.writeHead(400).end();
    return;
  }
  if (!extname(path)) path = root + '/index.html';
  try {
    const data = await readFile(path);
    res.writeHead(200, {
      'content-type': types[extname(path)] || 'application/octet-stream'
    }).end(data);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((ok, no) => server.once('error', no).listen(0, '127.0.0.1', ok));
let browser;
try {
  browser = await chromium.launch({
    args: ['--no-sandbox'],
    ...(process.env.CHROMIUM_PATH ? {
      executablePath: process.env.CHROMIUM_PATH
    } : {})
  });
  const page = await browser.newPage(),
    origin = 'http://127.0.0.1:' + server.address().port;
  page.setDefaultTimeout(12000);
  const button = name => page.getByRole('button', {
      name,
      exact: true
    }),
    link = name => page.getByRole('link', {
      name,
      exact: true
    });
  const login = async name => {
    await page.getByLabel('Username').fill(name);
    await page.getByLabel('Password', {
      exact: true
    }).fill(name);
    await button('Sign in').click();
    await button('Sign out').waitFor();
  };
  await page.goto(origin);
  await login('admin');
  await link('Settings').click();
  await page.getByLabel('Theme', {exact: true}).selectOption('dark');
  await page.locator('[data-theme=dark]').waitFor();
  await page.reload();
  await page.locator('[data-theme=dark]').waitFor();
  console.log('PASS session and persisted preferences');
  await link('Explorer').click();
  await page.getByLabel('Resource', {
    exact: true
  }).selectOption('demo.io/v1/widgets');
  await button('Create Widget').click();
  const setYaml = async text => {
    await page.locator('.monaco-editor .view-lines').click();
    await page.keyboard.press('Control+a');
    await page.evaluate(value => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', value);
      document.activeElement.dispatchEvent(
        new ClipboardEvent('paste', {clipboardData, bubbles: true, cancelable: true})
      );
    }, text);
  };
  const widget = {
    apiVersion: 'demo.io/v1',
    kind: 'Widget',
    metadata: {name: 'browser-widget', namespace: 'team-a'},
    spec: {}
  };
  const widgetCollection = '/apis/demo.io/v1/namespaces/team-a/widgets';
  const waitForWrite = (method, path) => page.waitForResponse(response =>
    response.request().method() === method && new URL(response.url()).pathname.endsWith(path)
  );
  await setYaml(JSON.stringify(widget));
  const createdResponse = waitForWrite('POST', widgetCollection);
  await button('Save').click();
  const created = await createdResponse;
  assert.equal(created.status(), 201, await created.text());
  const savedWidget = await created.json();
  const row = page.getByRole('row').filter({hasText: 'browser-widget'});
  await row.waitFor();
  await row.getByText('YAML').click();
  await setYaml(JSON.stringify({...savedWidget, spec: {enabled: true}}));
  const updatedResponse = waitForWrite('PUT', widgetCollection + '/browser-widget');
  await button('Save').click();
  const updated = await updatedResponse;
  assert.ok(updated.ok(), await updated.text());
  assert.deepEqual((await updated.json()).spec, {enabled: true});
  await page.getByRole('dialog').waitFor({
    state: 'detached'
  });
  page.once('dialog', d => d.accept('browser-widget'));
  await row.getByText('Delete').click();
  await row.waitFor({
    state: 'detached'
  });
  console.log('PASS discovered Widget CRUD');
  await link('Workloads').click();
  await page.getByLabel('Resource', {
    exact: true
  }).selectOption('apps/v1/deployments');
  page.once('dialog', d => d.accept('3'));
  await button('Scale').click();
  await page.getByRole('cell', {
    name: /Progressing 3|Available 3/
  }).waitFor();
  await page.getByLabel('Resource', {
    exact: true
  }).selectOption('/v1/pods');
  await button('Logs').click();
  await page.getByText(/Request completed/).first().waitFor();
  await button('Close').click();
  await button('Terminal').click();
  await page.locator('.xterm-helper-textarea').focus();
  await page.keyboard.type('echo sample');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => [...document.querySelectorAll('.xterm-accessibility-tree [role=listitem]')].some(row => row.textContent.trim() === 'sample'));
  await button('Close').click();
  console.log('PASS scale, logs, terminal');
  await button('Sign out').click();
  await page.getByLabel('Username').waitFor();
  await page.reload();
  await login('alice');
  const project = page.getByLabel('Project', {exact: true});
  await project.locator('option', {hasText: /^team-a$/}).waitFor({state: 'attached'});
  assert.deepEqual(await project.locator('option').allTextContents(), ['team-a']);
  assert.equal(await link('Users').count(), 0);
  await page.goto(origin + '/admin/users');
  await page.getByText('Access denied', {
    exact: true
  }).waitFor();
  console.log('PASS alice isolation');
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
}
