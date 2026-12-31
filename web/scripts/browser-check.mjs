import { createServer } from 'node:http';
import { mkdir, readdir, readFile } from 'node:fs/promises';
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
const names = ['Overview', 'Workloads', 'Traffic', 'Catalog', 'Explorer'];
// Page headings that differ from the navigation label.
const titles = {
  Overview: 'Cluster Health & Telemetry',
  Traffic: 'Traffic & Service Mesh',
  Catalog: 'Helm Catalog',
  Explorer: 'API Resource Explorer'
};
const adminItems = ['Tenants', 'Users', 'Groups', 'Settings', 'Sign out'];
const screenshots = resolve('node_modules/.cache/console-screenshots');
const nativeDialogs = [];

function byName(page, role, name) {
  return page.getByRole(role, { name, exact: true });
}
const account = (page, name) => byName(page, 'button', 'Account: ' + name);
const menuItem = (page, name) => byName(page, 'menuitem', name);
const heading = (page, name) => page.getByRole('heading', { name: titles[name] ?? name, level: 1, exact: true });
const themeIs = (page, theme) => page.locator('html[data-theme="' + theme + '"]').waitFor();
const projectStatuses = (page, projects) => page.evaluate(projects =>
  Promise.all(projects.map(project => fetch('/k8s/clusters/local/api/v1/namespaces/' + project + '/pods').then(response => response.status))),
  projects
);

const filterDeployments = (page, text) => page.getByLabel('Filter deployments or images', { exact: true }).fill(text);

async function login(page, name) {
  await page.getByLabel('Username', { exact: true }).fill(name);
  await page.getByLabel('Password', { exact: true }).fill(name);
  await byName(page, 'button', 'Sign in').click();
  await account(page, name).waitFor();
}

async function signOut(page, name) {
  await account(page, name).click();
  await menuItem(page, 'Sign out').click();
  await heading(page, 'Cluster sign in').waitFor();
  await themeIs(page, 'dark');
}

async function selectPage(page, name) {
  const toggle = byName(page, 'button', 'Main menu');
  if (await toggle.isVisible() && await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  await byName(page, 'link', name).click();
  await heading(page, name).waitFor();
  if (await toggle.isVisible()) assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
}

async function focused(page, element) {
  // Wait for the router and the menu's restore-focus handler to settle.
  await page.waitForFunction(node => document.activeElement === node, await element.elementHandle());
}

async function noPageOverflow(page, label) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
  assert.ok(scrollWidth <= clientWidth, `${label}: ${scrollWidth}px page at ${clientWidth}px viewport`);
}

async function contrast(page, label) {
  const { samples, issues } = await page.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const cache = new Map();
    function rgba(color) {
      if (!cache.has(color)) {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
        cache.set(color, [r, g, b, a / 255]);
      }
      return cache.get(color);
    }
    const composite = ([r, g, b, a], background) => [r, g, b].map((value, i) => value * a + background[i] * (1 - a));
    const luminance = rgb => rgb.map(value => {
      const srgb = value / 255;
      return srgb <= .04045 ? srgb / 12.92 : ((srgb + .055) / 1.055) ** 2.4;
    }).reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i], 0);
    const dialog = document.querySelector('dialog[open]');
    const scope = dialog || document.body;
    const issues = [];
    let samples = 0;
    for (const node of scope.querySelectorAll('*')) {
      if (!node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) || node.closest(':disabled, script, style, .xterm-accessibility, .monaco-editor')) continue;
      const style = getComputedStyle(node);
      const icon = node.hasAttribute('data-icon');
      const field = node.matches('input:not([type=hidden]), textarea, select');
      const placeholder = field && !node.value && node.placeholder;
      const visibleText = Array.from(node.childNodes).filter(child => child.nodeType === Node.TEXT_NODE).map(child => child.textContent.trim()).filter(Boolean).join(' ');
      const value = field && (placeholder || (node.type === 'password' ? 'Password value' : node.value));
      if (!icon && !visibleText && !value) continue;
      if (node.matches('option') && !node.selected) continue;
      const layers = [];
      for (let ancestor = node; ancestor; ancestor = ancestor.parentElement) {
        layers.unshift(rgba(getComputedStyle(ancestor).backgroundColor));
        if (layers[0][3] === 1) break;
      }
      const background = layers.reduce((under, layer) => composite(layer, under), [255, 255, 255]);
      const foreground = composite(rgba(placeholder ? getComputedStyle(node, '::placeholder').color : style.color), background);
      const values = [luminance(background), luminance(foreground)].sort((a, b) => b - a);
      const ratio = (values[0] + .05) / (values[1] + .05);
      const size = parseFloat(style.fontSize);
      const threshold = icon || size >= 24 || size >= 18.667 && Number(style.fontWeight) >= 700 ? 3 : 4.5;
      samples++;
      if (ratio < threshold) issues.push(`${icon ? 'icon' : visibleText || value}: ${ratio.toFixed(2)} < ${threshold}`);
    }
    return { samples, issues };
  });
  assert.ok(samples > 0, `${label}: no contrast samples`);
  assert.deepEqual(issues, [], `${label}: ${issues.join('; ')}`);
}

async function sourceColors(page) {
  const paths = await readdir('src', { recursive: true });
  const sources = await Promise.all(paths.filter(path => /\.(css|tsx?|html)$/.test(path) && path !== 'styles/theme.css').map(async path => ({
    path, content: await readFile(resolve('src', path), 'utf8')
  })));
  const issues = await page.evaluate(sources => sources.flatMap(({ path, content }) => {
    const explicit = /#[\da-f]{3,8}(?![\w-])|\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch)\(\s*[.\d]/gi;
    const tailwind = /\b(?:bg|text|border|outline|ring|fill|stroke|from|via|to|decoration|shadow)-(?:black|white|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3})\b/g;
    const declaration = /\b(?:color|background(?:-color)?|border(?:-color)?|outline(?:-color)?|fill|stroke|box-shadow)\s*[:=]\s*([^;{}<>\n]+)/gi;
    const styleContent = /\bstyle=(?:"([^"]*)"|\{\{([\s\S]*?)\}\})|\b((?:color|fill|stroke)="[^"]*")/g;
    const styles = path.endsWith('.css') ? [content] : Array.from(content.matchAll(styleContent), match => match[1] ?? match[2] ?? match[3]);
    const names = styles.flatMap(style => Array.from(style.matchAll(declaration))).flatMap(match => {
      const value = match[1].trim().replace(/^['"]|['"](?:\s*,)?$/g, '').replace(/(?:var|color-mix)\([^;]+/g, '');
      return value.match(/[a-z]+/gi)?.filter(word => !/^(transparent|currentcolor)$/i.test(word) && CSS.supports('color', word)) ?? [];
    });
    return [...content.matchAll(explicit), ...content.matchAll(tailwind)].map(match => match[0]).concat(names).map(value => path + ': ' + value);
  }), sources);
  assert.deepEqual(issues, [], 'Use M3 roles for every authored color');
}

async function openScenario(browser, origin, width, scenario) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: 'light' });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on('dialog', dialog => {
      nativeDialogs.push(dialog.type() + ': ' + dialog.message());
      void dialog.dismiss();
    });
    await page.goto(origin);
    await heading(page, 'Cluster sign in').waitFor();
    await scenario(page, origin);
  } finally {
    await context.close();
  }
}

async function appearance(page, origin, width) {
  const snap = async (theme, name) => {
    const label = `${width}-${theme}-${name.toLowerCase().replaceAll(' ', '-')}`;
    await noPageOverflow(page, label);
    await contrast(page, label);
    await page.screenshot({ path: resolve(screenshots, label + '.png'), fullPage: true });
  };
  await themeIs(page, 'dark');
  await snap('dark', 'Sign in');
  // The product always signs in in Dark. Exercise the same form with Light roles for contrast.
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await snap('light', 'Sign in');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await login(page, 'admin');
  await heading(page, 'Overview').waitFor();
  await themeIs(page, 'dark');
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  const toggle = byName(page, 'button', 'Main menu');
  if (await toggle.isVisible()) {
    assert.ok(await nav.isHidden());
    await toggle.click();
    await snap('dark', 'Expanded navigation');
    await byName(page, 'link', 'Overview').focus();
    await page.keyboard.press('Escape');
    await focused(page, toggle);
    assert.ok(await nav.isHidden());
    await toggle.click();
    await heading(page, 'Overview').click();
    assert.ok(await nav.isHidden());
    await toggle.click();
  }
  assert.deepEqual(await nav.getByRole('link').allTextContents(), names);
  await selectPage(page, 'Overview');

  for (const theme of ['dark', 'light']) {
    if (theme === 'light') {
      await account(page, 'admin').click();
      await menuItem(page, 'Settings').click();
      await page.getByLabel('Theme', { exact: true }).selectOption('light');
      await themeIs(page, 'light');
      await page.reload();
      await themeIs(page, 'light');
    }
    for (const name of names) {
      await selectPage(page, name);
      if (name === 'Overview') {
        await page.getByText('v1.37.0', { exact: true }).waitFor();
        await page.getByText('coredns', { exact: true }).waitFor();
        await page.getByRole('region', { name: 'Cluster events list' }).waitFor();
      }
      if (name === 'Traffic') {
        await page.getByRole('region', { name: 'Traffic flow graph' }).waitFor();
        await page.getByRole('button', { name: /Service web/ }).waitFor();
      }
      if (name === 'Explorer') {
        await page.getByLabel('Search resources', { exact: true }).waitFor();
        await page.getByRole('link', { name: /Widget/ }).waitFor();
      }
      if (name === 'Workloads') await page.getByRole('region', { name: 'Deployments table' }).waitFor();
      if (name === 'Catalog') await page.getByRole('link', { name: 'Demo', exact: true }).first().waitFor();
      await snap(theme, name);
      if (name === 'Catalog') {
        await page.locator('a[href="/catalog/local/demo"]').click();
        await page.getByRole('heading', { name: 'Demo Chart' }).waitFor();
        await snap(theme, 'Catalog detail');
        await page.getByRole('navigation', { name: 'Catalog sections' }).getByRole('link', { name: 'Sources', exact: true }).click();
        await page.getByRole('region', { name: 'Chart sources table' }).waitFor();
        await snap(theme, 'Catalog sources');
        await page.getByRole('navigation', { name: 'Catalog sections' }).getByRole('link', { name: 'Charts', exact: true }).click();
        await page.getByRole('link', { name: 'Demo', exact: true }).first().waitFor();
      }
      if (name === 'Traffic') {
        await page.getByRole('button', { name: /Service web/ }).click();
        await page.getByRole('region', { name: 'Selected node summary' }).waitFor();
        await snap(theme, 'Traffic selected');
        await page.keyboard.press('Escape');
        await page.getByRole('region', { name: 'Selected node summary' }).waitFor({ state: 'detached' });
        await simulateFrom(page, { rule: /^web-ingress/ });
        await snap(theme, 'Traffic simulation');
        await byName(page, 'button', 'Clear simulation').click();
        const trafficTab = label => page.getByRole('navigation', { name: 'Traffic sections' }).getByRole('link', { name: label, exact: true });
        for (const label of ['Ingresses', 'Services', 'Endpoints', 'Network Policies']) {
          await trafficTab(label).click();
          await page.getByRole('region', { name: label + ' table' }).waitFor();
          await noPageOverflow(page, `${width}-${theme}-traffic-${label.toLowerCase().replaceAll(' ', '-')}`);
          await contrast(page, `${width}-${theme}-traffic-${label.toLowerCase().replaceAll(' ', '-')}`);
        }
        await trafficTab('Topology').click();
      }
      if (name === 'Workloads') {
        const tab = label => page.getByRole('navigation', { name: 'Workload types' }).getByRole('link', { name: label, exact: true });
        const deployment = page.getByRole('region', { name: 'Deployments table' });
        await filterDeployments(page, 'example/web');
        await deployment.getByRole('button', { name: 'web', exact: true }).click();
        await page.getByRole('dialog').getByText('web-current', { exact: true }).waitFor();
        await snap(theme, 'Deployment details');
        await page.keyboard.press('Escape');
        await tab('Pods').click();
        const table = page.getByRole('region', { name: 'Pod table' });
        await table.getByText('CrashLoopBackOff', { exact: true }).waitFor();
        await snap(theme, 'Pods tab');
        if (width === 390) {
          await table.focus();
          await page.keyboard.press('ArrowRight');
          await page.waitForFunction(node => node.scrollLeft > 0, await table.elementHandle());
        }
        await table.getByRole('button', { name: 'web-0', exact: true }).click();
        await page.getByRole('dialog').getByText('Event for web-0', { exact: true }).waitFor();
        await snap(theme, 'Pod details');
        await page.keyboard.press('Escape');
        await tab('Autoscaling').click();
        await page.getByRole('region', { name: 'Autoscaling table' }).getByText('web-hpa', { exact: true }).waitFor();
        await snap(theme, 'Autoscaling tab');
        for (const [label, row] of [['Volume Claims', 'data'], ['Volumes', 'pv-dev'], ['ConfigMaps', 'settings'], ['Secrets', 'credentials']]) {
          await tab(label).click();
          const rows = page.getByRole('region', { name: label + ' table' });
          await rows.getByText(row, { exact: true }).first().waitFor();
          assert.doesNotMatch(await page.getByRole('region', { name: label, exact: true }).innerText(), /\bv1\b|apps\/|autoscaling\//);
          await snap(theme, label + ' tab');
          await rows.getByText(row, { exact: true }).first().click();
          const details = page.getByRole('dialog');
          await details.waitFor();
          if (label === 'Secrets') await details.getByText('password', { exact: true }).waitFor();
          await snap(theme, label + ' details');
          await page.keyboard.press('Escape');
          await details.waitFor({ state: 'detached' });
        }
        await tab('Autoscaling').click();
        await page.getByRole('region', { name: 'Autoscaling table' }).getByText('web-hpa', { exact: true }).waitFor();
        for (const scope of ['Autoscaling', 'Workload events']) {
          assert.doesNotMatch(await page.getByRole('region', { name: scope, exact: true }).innerText(), /\bv1\b|apps\/|autoscaling\//);
        }
      }
    }
    await account(page, 'admin').click();
    await menuItem(page, 'Users').waitFor();
    assert.deepEqual(await page.getByRole('menuitem').allTextContents(), adminItems);
    await snap(theme, 'Account menu');
    await page.keyboard.press('Escape');
    await page.getByRole('link', { name: /Widget/ }).click();
    await page.getByRole('row').filter({ hasText: 'sample' }).getByRole('button', { name: 'Delete' }).click();
    await snap(theme, 'Delete dialog');
    await page.keyboard.press('Escape');
    await page.getByRole('link', { name: '← Back to Explorer', exact: true }).click();
    await page.getByLabel('Search resources', { exact: true }).waitFor();
  }

  if (width === 1440) {
    await sourceColors(page);

    // Verify Overview cluster content, wheel scrolling, scroll anchoring on refresh, and Warning filter
    await selectPage(page, 'Overview');
    await page.getByText('v1.37.0', { exact: true }).waitFor();
    await page.getByText('platform-gateway', { exact: true }).waitFor();
    const eventsRegion = page.getByRole('region', { name: 'Cluster events list' });
    await eventsRegion.waitFor();
    assert.ok(await eventsRegion.getByRole('columnheader', { name: 'Namespace' }).isVisible());
    await eventsRegion.scrollIntoViewIfNeeded();
    const box = await eventsRegion.boundingBox();
    assert.ok(box && box.height > 0);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 220);
    await page.waitForFunction(node => node.scrollTop > 0, await eventsRegion.elementHandle());
    await noPageOverflow(page, '1440-overview-after-wheel');

    const anchorBefore = await eventsRegion.evaluate(container => {
      const cRect = container.getBoundingClientRect();
      const thead = container.querySelector('thead');
      const headerHeight = thead ? thead.getBoundingClientRect().height : 0;
      const rows = Array.from(container.querySelectorAll('tbody tr[data-event-id]'));
      const first = rows.find(row => row.getBoundingClientRect().bottom > cRect.top + headerHeight);
      return first ? { id: first.dataset.eventId, top: first.getBoundingClientRect().top - cRect.top } : null;
    });
    assert.ok(anchorBefore && anchorBefore.id, 'Expected a visible anchor row after wheel scroll');

    await page.evaluate(() => {
      window.__akumaMock.addEvent({
        uid: 'browser-polled-ev-1',
        name: 'browser-polled-ev-1',
        namespace: 'platform-system',
        type: 'Warning',
        reason: 'LivePollCheck',
        message: 'Injected event during browser scroll anchor check',
        timestamp: '2026-12-31T08:59:59Z',
      });
    });
    const eventsRefreshed = page.waitForResponse(
      r => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith('/api/v1/events'),
    );
    await byName(page, 'button', 'Refresh').click();
    await eventsRefreshed;
    await page.locator('tr[data-event-id="browser-polled-ev-1"]').waitFor({ state: 'attached' });

    const anchorAfter = await eventsRegion.evaluate((container, id) => {
      const cRect = container.getBoundingClientRect();
      const row = container.querySelector(`tbody tr[data-event-id="${id}"]`);
      return row ? row.getBoundingClientRect().top - cRect.top : null;
    }, anchorBefore.id);
    assert.ok(
      anchorAfter !== null && Math.abs(anchorAfter - anchorBefore.top) <= 2,
      `Scroll anchor drifted: before=${anchorBefore.top}, after=${anchorAfter}`,
    );

    const warnBtn = byName(page, 'button', 'Warnings only');
    await warnBtn.click();
    assert.equal(await warnBtn.getAttribute('aria-pressed'), 'true');
    const visibleBadges = await eventsRegion.locator('tbody .events-badge').allTextContents();
    assert.ok(visibleBadges.length > 0 && visibleBadges.every(text => text.trim() === 'Warning'));
    await warnBtn.click();

    for (const name of adminItems.slice(0, 3)) {
      await account(page, 'admin').click();
      await menuItem(page, name).click();
      await heading(page, name).waitFor();
      await page.getByRole('table').waitFor();
    }
    await selectPage(page, 'Explorer');
    await byName(page, 'link', 'Explorer').focus();
    // The collapse button and navigation come first, then the controls in the top bar.
    for (const next of [byName(page, 'button', 'Switch to Dark theme'), page.getByLabel('Project', { exact: true }), account(page, 'admin')]) {
      await page.keyboard.press('Tab');
      await focused(page, next);
    }
    const outline = await account(page, 'admin').evaluate(node => ({
      shown: node.matches(':focus-visible'),
      width: parseFloat(getComputedStyle(node).outlineWidth),
      style: getComputedStyle(node).outlineStyle
    }));
    assert.ok(outline.shown && outline.width >= 3 && outline.style !== 'none');
    await page.keyboard.press('Enter');
    await focused(page, menuItem(page, 'Tenants'));
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowUp');
    await focused(page, menuItem(page, 'Settings'));
    await page.keyboard.press('Enter');
    await heading(page, 'Settings').waitFor();
    await page.keyboard.press('Space');
    await focused(page, menuItem(page, 'Tenants'));
    await page.keyboard.press('Escape');
    await focused(page, account(page, 'admin'));
    assert.equal(await page.getByRole('menu').count(), 0);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Tab');
    assert.equal(await page.getByRole('menu').count(), 0);
    await focused(page, page.getByLabel('Theme', { exact: true }));

    await page.getByLabel('Theme', { exact: true }).selectOption('system');
    await page.waitForFunction(() => document.querySelector('#theme-select').value === 'system');
    await themeIs(page, 'light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await themeIs(page, 'dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await themeIs(page, 'light');
    await signOut(page, 'admin');

    await page.goto(origin);
    await login(page, 'dev');
    await themeIs(page, 'dark');
    await heading(page, 'Overview').waitFor();
    await page.getByText('Project: dev', { exact: true }).waitFor();
    await page.getByText('dev-quota', { exact: true }).waitFor();
    assert.equal(await page.getByText(/core services/i).count(), 0);
    assert.equal(await page.getByText(/kube-system/).count(), 0);
    const project = page.getByLabel('Project', { exact: true });
    await project.locator('option').first().waitFor({ state: 'attached' });
    assert.deepEqual(await project.locator('option').allTextContents(), ['dev']);
    assert.deepEqual(await projectStatuses(page, ['team-a', 'team-b', 'dev']), [403, 403, 200]);
    await account(page, 'dev').click();
    assert.deepEqual(await page.getByRole('menuitem').allTextContents(), ['Settings', 'Sign out']);
    await heading(page, 'Overview').click();
    assert.equal(await page.getByRole('menu').count(), 0);
    await page.keyboard.press('Escape');
    await page.goto(origin + '/admin/users');
    await page.getByText('Access denied', { exact: true }).waitFor();
    const paths = [];
    page.on('request', request => {
      if (request.method() === 'GET') paths.push(new URL(request.url()).pathname);
    });
    await selectPage(page, 'Workloads');
    await byName(page, 'link', 'Pods').click();
    await page.getByRole('row').filter({ hasText: 'frontend-0' }).getByRole('button', { name: 'Terminal', exact: true }).click();
    await page.locator('.xterm-helper-textarea').focus();
    await page.keyboard.type('echo dev-session');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => [...document.querySelectorAll('.xterm-accessibility-tree [role=listitem]')].some(row => row.textContent.trim() === 'dev-session'));
    await byName(page, 'button', 'Close').click();
    assert.equal(await page.getByLabel('Scope', { exact: true }).count(), 0);
    const scoped = path => path.includes('/namespaces/dev/');
    assert.ok(paths.some(path => path.endsWith('/namespaces/dev/pods')));
    assert.ok(paths.filter(path => path.includes('/k8s/') && !/\/(me|projects)$/.test(path)).every(scoped), paths.join('\n'));
    const watches = await page.evaluate(() => window.__akumaMock.watchPaths);
    assert.ok(watches.some(path => path.endsWith('/namespaces/dev/pods')) && watches.every(scoped), watches.join('\n'));
    console.log('PASS theme persistence and System changes, admin and dev navigation, keyboard focus, dev exec, and M3 color source scan');
  }
  console.log(`PASS ${width}px layout and contrast in Dark and Light`);
}

async function resourceWorkflow(page, origin) {
  const button = name => byName(page, 'button', name);
  const link = name => byName(page, 'link', name);
  await login(page, 'admin');
  await account(page, 'admin').click();
  await menuItem(page, 'Settings').click();
  await page.getByLabel('Theme', { exact: true }).selectOption('system');
  await themeIs(page, 'light');
  await link('Explorer').click();
  const explorerSearch = page.getByLabel('Search resources', { exact: true });
  await explorerSearch.waitFor();
  await explorerSearch.fill('widget');
  const matchingLinks = page.locator('.explorer-grid a');
  await matchingLinks.first().waitFor();
  assert.equal(await matchingLinks.count(), 1);
  await matchingLinks.first().click();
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
  await page.emulateMedia({ colorScheme: 'dark' });
  await themeIs(page, 'dark');
  await page.keyboard.press('Tab');
  await focused(page, button('Close'));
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
  await row.getByText('Delete').click();
  const deleteDialog = page.getByRole('dialog', { name: 'Delete browser-widget' });
  const confirm = deleteDialog.getByRole('button', { name: 'Delete' });
  await deleteDialog.getByLabel('Resource name').fill('Browser-widget');
  assert.ok(await confirm.isDisabled());
  const unexpectedWrites = [];
  const watchDelete = request => {
    if (request.method() === 'DELETE' && request.url().endsWith('/browser-widget')) unexpectedWrites.push(request.url());
  };
  page.on('request', watchDelete);
  await page.keyboard.press('Enter');
  assert.ok(await deleteDialog.isVisible());
  assert.deepEqual(unexpectedWrites, []);
  page.off('request', watchDelete);
  await deleteDialog.getByLabel('Resource name').fill('browser-widget');
  const deletion = waitForWrite('DELETE', widgetCollection + '/browser-widget');
  await confirm.click();
  assert.ok((await deletion).ok());
  await row.waitFor({
    state: 'detached'
  });
  await page.getByRole('link', { name: '← Back to Explorer', exact: true }).click();
  assert.equal(await page.getByLabel('Search resources', { exact: true }).inputValue(), 'widget');
  await byName(page, 'button', 'Clear').click();
  for (const excluded of ['Pod', 'Deployment', 'Service', 'Ingress', 'EndpointSlice', 'NetworkPolicy', 'Secret']) {
    assert.equal(await page.locator('.explorer-card-title', { hasText: new RegExp(`^${excluded}$`) }).count(), 0);
  }
  console.log('PASS discovered Widget CRUD and Explorer search/exclusion/dedup');
  await link('Workloads').click();
  const deployments = page.getByRole('region', { name: 'Deployments table' });
  const teamAFrontend = deployments.getByRole('row').filter({ hasText: 'frontend' }).filter({ hasText: 'team-a' });
  const teamBFrontend = deployments.getByRole('row').filter({ hasText: 'frontend' }).filter({ hasText: 'team-b' });
  await teamAFrontend.getByRole('button', { name: 'Scale', exact: true }).click();
  const scale = page.getByRole('dialog', { name: 'Scale frontend' });
  await scale.getByLabel('Replica count').fill('3');
  const scaled = waitForWrite('PATCH', '/apis/apps/v1/namespaces/team-a/deployments/frontend/scale');
  await scale.getByRole('button', { name: 'Scale' }).click();
  assert.ok((await scaled).ok());
  await teamAFrontend.getByText('2/3', { exact: true }).waitFor();
  await teamBFrontend.getByText('2/2', { exact: true }).waitFor();
  const restarted = waitForWrite('PATCH', '/apis/apps/v1/namespaces/team-a/deployments/frontend');
  await teamAFrontend.getByRole('button', { name: 'Restart rollout' }).click();
  const restartedBody = await (await restarted).json();
  assert.ok(restartedBody.spec.template.metadata.annotations['kubectl.kubernetes.io/restartedAt']);
  assert.equal(restartedBody.spec.template.spec.containers[0].name, 'app');
  await teamAFrontend.getByRole('button', { name: 'YAML', exact: true }).click();
  const editDeployment = page.getByRole('dialog', { name: 'frontend', exact: true });
  await setYaml(JSON.stringify({ ...restartedBody, metadata: { ...restartedBody.metadata, namespace: 'team-b' } }));
  await editDeployment.getByRole('button', { name: 'Save', exact: true }).click();
  await editDeployment.getByRole('alert').getByText('The namespace must match the selected namespace.').waitFor();
  const deploymentUpdate = waitForWrite('PUT', '/apis/apps/v1/namespaces/team-a/deployments/frontend');
  await setYaml(JSON.stringify({ ...restartedBody, metadata: { ...restartedBody.metadata, labels: { checked: 'true' } } }));
  await editDeployment.getByRole('button', { name: 'Save', exact: true }).click();
  assert.equal((await (await deploymentUpdate).json()).metadata.labels.checked, 'true');
  await editDeployment.waitFor({ state: 'detached' });

  await link('Pods').click();
  const podRow = page.getByRole('region', { name: 'Pod table' }).getByRole('row')
    .filter({ hasText: 'frontend-0' }).filter({ hasText: 'team-a' });
  await podRow.getByRole('button', { name: 'Logs', exact: true }).click();
  await page.getByText(/Request completed/).first().waitFor();
  await button('Close').click();
  await podRow.getByRole('button', { name: 'Terminal', exact: true }).click();
  await page.locator('.xterm-helper-textarea').focus();
  const terminalRows = page.locator('.xterm-accessibility-tree [role=listitem]');
  await terminalRows.getByText('Mock terminal', { exact: true }).waitFor({ state: 'attached' });
  await page.keyboard.type('echo ');
  await terminalRows.getByText(/\$ echo/).waitFor({ state: 'attached' });
  await page.emulateMedia({ colorScheme: 'light' });
  await themeIs(page, 'light');
  await page.keyboard.type('sample');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => [...document.querySelectorAll('.xterm-accessibility-tree [role=listitem]')].some(row => row.textContent.trim() === 'sample'));
  await page.keyboard.press('F6');
  await focused(page, button('Close'));
  await page.keyboard.press('Enter');
  console.log('PASS scale, logs, terminal, and editor/terminal theme changes');
  await signOut(page, 'admin');
  await login(page, 'alice');
  await heading(page, 'Overview').waitFor();
  await page.getByText('Project: team-a', { exact: true }).waitFor();
  await page.getByText('No ResourceQuota configured for this project.', { exact: true }).waitFor();
  const project = page.getByLabel('Project', {exact: true});
  await project.locator('option', {hasText: /^team-a$/}).waitFor({state: 'attached'});
  assert.deepEqual(await project.locator('option').allTextContents(), ['team-a']);
  await button('Account: alice').click();
  assert.deepEqual(await page.getByRole('menuitem').allTextContents(), ['Settings', 'Sign out']);
  assert.deepEqual(await projectStatuses(page, ['team-a', 'team-b', 'dev']), [200, 403, 403]);
  await page.goto(origin + '/admin/users');
  await page.getByText('Access denied', { exact: true }).waitFor();
  await link('Workloads').click();
  const aliceTable = page.getByRole('region', { name: 'Deployments table' });
  await aliceTable.getByRole('button', { name: 'YAML', exact: true }).first().waitFor();
  for (const name of ['Scale', 'Restart rollout', 'Delete', 'Create Deployment']) assert.equal(await button(name).count(), 0);
  console.log('PASS alice isolation');
}

async function workloadWorkflow(page) {
  await login(page, 'admin');
  await selectPage(page, 'Workloads');
  const scope = page.getByLabel('Scope', { exact: true });
  const filter = page.getByLabel('Namespace', { exact: true });
  const table = label => page.getByRole('region', { name: label + ' table' });
  const tab = label => page.getByRole('navigation', { name: 'Workload types' }).getByRole('link', { name: label, exact: true });
  const web = table('Deployments').getByRole('row').filter({ hasText: 'web-hpa' });
  await filterDeployments(page, 'example/web');
  await web.getByText('CPU 60% / 80%', { exact: true }).waitFor();
  await web.getByText('3 replicas · 2–5', { exact: true }).waitFor();
  assert.equal(await scope.inputValue(), 'cluster');
  await table('Deployments').getByRole('columnheader', { name: 'Namespace' }).waitFor();
  for (const label of ['Deployments']) assert.doesNotMatch(await table(label).innerText(), /\bv1\b|apps\/|autoscaling\//);
  await web.getByRole('button', { name: 'web', exact: true }).click();
  const details = page.getByRole('dialog', { name: 'Deployment · web' });
  await details.getByText('web-old', { exact: true }).waitFor();
  assert.deepEqual(await details.getByRole('region', { name: 'Owned pods table' }).locator('tbody tr td:first-child').allTextContents(), ['web-0', 'web-1', 'web-2']);
  assert.equal(await details.getByText('frontend-0', { exact: true }).count(), 0);
  await page.keyboard.press('Escape');
  const patch = [];
  page.on('request', request => { if (request.method() === 'PATCH') patch.push(request.url()); });
  await web.getByRole('button', { name: 'Scale', exact: true }).click();
  await page.getByRole('dialog').getByText(/may overwrite/).waitFor();
  await byName(page, 'button', 'Cancel').click();
  assert.deepEqual(patch, []);
  await web.getByRole('button', { name: 'Scale', exact: true }).click();
  await byName(page, 'button', 'Continue').click();
  await page.getByLabel('Replica count').fill('4');
  const patchWeb = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/namespaces/team-a/deployments/web/scale'));
  await page.getByRole('dialog').getByRole('button', { name: 'Scale', exact: true }).click();
  assert.ok((await patchWeb).ok());
  await byName(page, 'button', 'Create Deployment').click();
  const create = page.getByRole('dialog', { name: 'Choose namespace for Deployment' });
  assert.ok(await create.getByRole('button', { name: 'Continue' }).isDisabled());
  await page.keyboard.press('Escape');

  await filter.selectOption('team-a');
  await tab('Autoscaling').click();
  assert.equal(await filter.inputValue(), 'team-a');
  await table('Autoscaling').getByText('CPU 60% / 80%', { exact: true }).waitFor();
  assert.equal(await table('Autoscaling').locator('tbody tr').count(), 1);
  await tab('Pods').click();
  assert.equal(await filter.inputValue(), 'team-a');
  for (const reason of ['CrashLoopBackOff', 'ImagePullBackOff', 'Terminating']) {
    await table('Pod').getByRole('cell', { name: reason, exact: true }).waitFor();
  }
  assert.doesNotMatch(await table('Pod').innerText(), /\bv1\b|apps\/|autoscaling\//);
  await table('Pod').getByRole('button', { name: 'web-0', exact: true }).click();
  const pod = page.getByRole('dialog', { name: 'Pod · web-0' });
  await pod.getByText('Event for web-0', { exact: true }).waitFor();
  assert.equal(await pod.getByText('Event for web-1', { exact: true }).count(), 0);
  await page.keyboard.press('Escape');
  await scope.selectOption('project');
  assert.equal(await filter.count(), 0);
  await table('Pod').getByRole('button', { name: 'frontend-0', exact: true }).waitFor();
  assert.equal(await table('Pod').getByRole('columnheader', { name: 'Namespace' }).count(), 0);

  await page.evaluate(() => {
    const fields = ['eventTime', 'lastTimestamp', 'firstTimestamp', 'creationTimestamp', 'series'];
    window.__akumaMock.addEvents(Array.from({ length: 600 }, (_, i) => ({
      uid: 'workload-event-' + i, name: 'workload-event-' + i, namespace: 'team-a',
      reason: 'Batch', message: 'Workload batch ' + i, timeField: fields[i % fields.length],
      timestamp: new Date(Date.UTC(2026, 11, 31, 7) + i * 1000).toISOString(),
      type: i % 4 ? 'Normal' : 'Warning'
    })), true);
  });
  await scope.selectOption('cluster');
  await filter.selectOption('');
  const region = page.getByRole('region', { name: 'Workload events list' });
  const rows = region.locator('tbody tr');
  await page.getByText('Showing latest 500 of 600 events', { exact: true }).waitFor({ timeout: 30_000 });
  assert.equal(await rows.count(), 500);
  const ids = await rows.evaluateAll(entries => entries.map(row => row.dataset.eventId));
  assert.deepEqual(ids, Array.from({ length: 500 }, (_, i) => 'workload-event-' + (599 - i)));
  const warnings = byName(page, 'button', 'Warnings only');
  await warnings.click();
  assert.equal(await rows.count(), 125);
  assert.ok((await rows.locator('.events-badge').allTextContents()).every(text => text.trim() === 'Warning'));
  await warnings.click();
  await region.scrollIntoViewIfNeeded();
  const box = await region.boundingBox();
  assert.ok(box);
  const beforePage = await page.evaluate(() => window.scrollY);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 500);
  await page.waitForFunction(node => node.scrollTop > 0, await region.elementHandle());
  assert.equal(await page.evaluate(() => window.scrollY), beforePage);
  const anchor = await region.evaluate(node => {
    const top = node.getBoundingClientRect().top;
    const edge = top + node.querySelector('thead').getBoundingClientRect().height;
    const row = [...node.querySelectorAll('tbody tr')].find(row => row.getBoundingClientRect().bottom > edge);
    return { id: row.dataset.eventId, top: row.getBoundingClientRect().top - top };
  });
  await page.evaluate(() => window.__akumaMock.addEvent({
    uid: 'workload-newest', name: 'workload-newest', namespace: 'team-a',
    message: 'Newest workload event', timestamp: '2026-12-31T08:59:59Z'
  }));
  await rows.first().getByText('Newest workload event', { exact: true }).waitFor({ timeout: 30_000 });
  const after = await region.evaluate((node, id) => node.querySelector('[data-event-id="' + id + '"]').getBoundingClientRect().top - node.getBoundingClientRect().top, anchor.id);
  assert.ok(Math.abs(after - anchor.top) <= 2, `Event scroll drifted by ${after - anchor.top}px`);
  console.log('PASS Workloads scope, HPA, ownership, pod reasons, write isolation, and 600-event polling');
}

async function setYaml(page, text) {
  await page.locator('.monaco-editor .view-lines').click();
  await page.keyboard.press('Control+a');
  await page.evaluate(value => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', value);
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, text);
}

async function storageWorkflow(page, origin) {
  const requests = [], consoleText = [], secretLists = [];
  page.on('console', message => consoleText.push(message.text()));
  page.on('pageerror', error => consoleText.push(String(error)));
  page.on('request', request => {
    const url = new URL(request.url());
    requests.push({ method: request.method(), path: url.pathname.replace('/k8s/clusters/local', ''), url: request.url() });
  });
  page.on('response', response => {
    if (response.request().method() === 'GET' && /\/secrets$/.test(new URL(response.url()).pathname)) secretLists.push(response.text());
  });
  const tab = label => page.getByRole('navigation', { name: 'Workload types' }).getByRole('link', { name: label, exact: true });
  const table = label => page.getByRole('region', { name: label + ' table' });
  const row = (label, name, ns) => {
    const rows = table(label).getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) });
    return ns ? rows.filter({ has: page.getByRole('cell', { name: ns, exact: true }) }) : rows;
  };
  const dialog = name => page.getByRole('dialog', { name, exact: true });
  const closed = () => page.getByRole('dialog').waitFor({ state: 'detached' });
  const reads = pattern => requests.filter(({ method, path }) => method === 'GET' && pattern.test(path));

  await login(page, 'admin');
  await selectPage(page, 'Workloads');
  await tab('Secrets').waitFor();
  await tab('Volumes').waitFor();
  assert.deepEqual(await page.getByRole('navigation', { name: 'Workload types' }).getByRole('link').allTextContents(),
    ['Deployments', 'Pods', 'Autoscaling', 'Volume Claims', 'Volumes', 'ConfigMaps', 'Secrets']);
  const filter = page.getByLabel('Namespace', { exact: true });
  await filter.selectOption('team-a');

  // Claims, their events, and links in both directions.
  await tab('Volume Claims').click();
  assert.equal(await filter.inputValue(), 'team-a');
  const bound = row('Volume Claims', 'data', 'team-a');
  for (const text of ['Bound', '10Gi', 'ReadWriteOnce', 'standard']) await bound.getByRole('cell', { name: text, exact: true }).waitFor();
  await bound.getByText('frontend-0', { exact: true }).waitFor();
  const waiting = row('Volume Claims', 'waiting', 'team-a');
  assert.equal(await waiting.getByRole('cell').nth(2).innerText(), '—');
  await waiting.getByRole('link', { name: 'waiting', exact: true }).click();
  await dialog('Volume claim · waiting').getByText('StorageClass missing was not found in team-a', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await closed();
  await bound.getByRole('link', { name: 'pv-team-a', exact: true }).click();
  await dialog('Volume · pv-team-a').getByRole('link', { name: 'team-a/data', exact: true }).click();
  await dialog('Volume claim · data').getByText('10Gi', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await closed();
  await tab('Volumes').click();
  assert.equal(await table('Volumes').getByRole('columnheader', { name: 'Namespace' }).count(), 0);
  const volumeNames = () => table('Volumes').getByRole('rowheader').allTextContents();
  await row('Volumes', 'pv-dev').waitFor();
  const allVolumes = await volumeNames();
  assert.deepEqual([...allVolumes].sort(), ['pv-dev', 'pv-team-a', 'pv-team-b']);
  // The claim lies outside the active filter, which must survive the visit.
  await row('Volumes', 'pv-team-b').getByRole('link', { name: 'team-b/data', exact: true }).click();
  await dialog('Volume claim · data').getByText('team-b', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await closed();
  assert.equal(await filter.inputValue(), 'team-a');
  await page.getByLabel('Scope', { exact: true }).selectOption('project');
  await tab('Volumes').click();
  await row('Volumes', 'pv-dev').waitFor();
  assert.deepEqual(await volumeNames(), allVolumes);
  await row('Volumes', 'pv-dev').getByRole('link', { name: 'dev/data', exact: true }).click();
  await dialog('Volume claim · data').getByText('frontend-0', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await closed();
  await page.getByLabel('Scope', { exact: true }).selectOption('cluster');
  await filter.selectOption('');

  await tab('ConfigMaps').click();
  await row('ConfigMaps', 'settings', 'team-b').getByRole('button', { name: 'settings', exact: true }).click();
  await dialog('ConfigMap · settings').getByText('mode=team-b').waitFor();
  await dialog('ConfigMap · settings').getByText('Binary data, 4 bytes', { exact: true }).waitFor();
  await page.keyboard.press('Escape');

  // Secrets are projected in lists and disclosed one value at a time.
  await tab('Secrets').click();
  const credentials = row('Secrets', 'credentials', 'team-a');
  await credentials.getByRole('cell', { name: 'Opaque', exact: true }).waitFor();
  const singleReads = () => reads(/\/secrets\/[^/]+$/).length;
  assert.equal(singleReads(), 0);
  const secret = dialog('Secret · credentials');
  const open = () => credentials.getByRole('button', { name: 'credentials', exact: true }).click();
  await open();
  await secret.getByRole('button', { name: 'Show password', exact: true }).waitFor();
  assert.equal(await secret.getByText('Value hidden', { exact: true }).count(), 3);
  await secret.getByRole('button', { name: 'Show password', exact: true }).click();
  await secret.getByText('mock-password-team-a', { exact: true }).waitFor();
  assert.doesNotMatch(await page.locator('body').innerText(), /mock-user/);
  await secret.getByRole('button', { name: 'Show key.bin', exact: true }).click();
  await secret.getByText('Binary data, 5 bytes', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await closed();
  await open();
  await secret.getByRole('button', { name: 'Show password', exact: true }).waitFor();
  assert.equal(await secret.getByText('Value hidden', { exact: true }).count(), 3);
  await page.keyboard.press('Escape');
  await closed();
  const beforeYaml = singleReads();
  await credentials.getByRole('button', { name: 'YAML', exact: true }).click();
  const warning = dialog('Show YAML for credentials');
  await warning.getByRole('button', { name: 'Cancel', exact: true }).click();
  await closed();
  assert.equal(singleReads(), beforeYaml);
  await credentials.getByRole('button', { name: 'YAML', exact: true }).click();
  assert.equal(await page.locator('.monaco-editor').count(), 0);
  await warning.getByRole('button', { name: 'Show YAML', exact: true }).click();
  await page.locator('.monaco-editor .view-lines').getByText(/password/).waitFor();
  assert.equal(singleReads(), beforeYaml + 1);
  await byName(page, 'button', 'Close').click();
  await closed();

  // One full write cycle for each kind, started from All namespaces.
  const kinds = [
    { label: 'Volume Claims', kind: 'PersistentVolumeClaim', plural: 'persistentvolumeclaims', body: { spec: { accessModes: ['ReadWriteOnce'], resources: { requests: { storage: '1Gi' } } } } },
    { label: 'Volumes', kind: 'PersistentVolume', plural: 'persistentvolumes', cluster: true, body: { spec: { capacity: { storage: '1Gi' }, accessModes: ['ReadWriteOnce'], hostPath: { path: '/tmp/check' } } } },
    { label: 'ConfigMaps', kind: 'ConfigMap', plural: 'configmaps', body: { data: { created: 'yes' } } },
    { label: 'Secrets', kind: 'Secret', plural: 'secrets', body: { type: 'Opaque', stringData: { token: 'mock-token-value' } } }
  ];
  for (const { label, kind, plural, cluster, body } of kinds) {
    await tab(label).click();
    const path = '/api/v1/' + (cluster ? '' : 'namespaces/team-b/') + plural;
    const write = (method, suffix = '') => page.waitForResponse(response =>
      response.request().method() === method && new URL(response.url()).pathname.endsWith(path + suffix));
    const name = 'browser-check';
    const object = { apiVersion: 'v1', kind, metadata: { name, ...(cluster ? {} : { namespace: 'team-b' }) }, ...body };
    await byName(page, 'button', 'Create ' + kind).click();
    if (!cluster) {
      const next = byName(page, 'button', 'Continue');
      assert.ok(await next.isDisabled());
      assert.equal(requests.filter(r => r.method === 'POST' && r.path.endsWith('/' + plural)).length, 0);
      await page.getByRole('dialog').getByRole('combobox').selectOption('team-b');
      await next.click();
    }
    await setYaml(page, JSON.stringify(object));
    const creation = write('POST');
    await byName(page, 'button', 'Save').click();
    const saved = await (await creation).json();
    await closed();
    const created = row(label, name, cluster ? undefined : 'team-b');
    await created.getByRole('button', { name: 'YAML', exact: true }).click();
    if (kind === 'Secret') await byName(page, 'button', 'Show YAML').click();
    await setYaml(page, JSON.stringify({ ...saved, metadata: { ...saved.metadata, labels: { edited: 'true' } } }));
    const update = write('PUT', '/' + name);
    await byName(page, 'button', 'Save').click();
    assert.equal((await (await update).json()).metadata.labels.edited, 'true');
    await closed();
    await created.getByRole('button', { name: 'Delete', exact: true }).click();
    const removal = dialog('Delete ' + name);
    const confirm = removal.getByRole('button', { name: 'Delete', exact: true });
    await removal.getByLabel('Resource name').fill('browser');
    assert.ok(await confirm.isDisabled());
    await removal.getByLabel('Resource name').fill(name);
    const deletion = write('DELETE', '/' + name);
    await confirm.click();
    assert.ok((await deletion).ok());
    await created.waitFor({ state: 'detached' });
  }

  const watches = await page.evaluate(() => window.__akumaMock.watchPaths);
  assert.ok(watches.length > 0 && watches.every(path => !path.includes('/secrets')), watches.join('\n'));
  const storage = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href]));
  const values = ['mock-user', 'mock-password', 'mock-token-value'].flatMap(value => [value, Buffer.from(value).toString('base64').replace(/=+$/, '').slice(0, -1)]);
  const lists = (await Promise.all(secretLists)).join('\n');
  assert.ok(lists.includes('credentials') && !/"data"|metadata":\{"name/.test(lists), 'Secret lists must carry table cells only');
  for (const value of values) {
    for (const [place, text] of [['list', lists], ['storage', storage], ['console', consoleText.join('\n')], ['URL', requests.map(r => r.url).join('\n')]]) {
      assert.ok(!text.includes(value), 'Secret value found in ' + place);
    }
  }
  await selectPage(page, 'Explorer');
  await page.getByRole('link', { name: /Widget/ }).waitFor();
  assert.equal(await page.locator('.explorer-card-title', { hasText: /^Secret$/ }).count(), 0);
  const secretsBeforeDirect = reads(/^\/api\/.*\/secrets/).length;
  await page.goto(origin + '/explorer/core/secrets');
  await page.getByText(/not available in Explorer/).waitFor();
  assert.equal(reads(/^\/api\/.*\/secrets/).length, secretsBeforeDirect);
  await signOut(page, 'admin');

  await login(page, 'dev');
  requests.length = 0;
  await page.evaluate(() => { window.__akumaMock.watchPaths.length = 0; });
  await selectPage(page, 'Workloads');
  await tab('Secrets').waitFor();
  assert.equal(await tab('Volumes').count(), 0);
  await tab('Volume Claims').click();
  await row('Volume Claims', 'data').getByRole('cell', { name: 'pv-dev', exact: true }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'pv-dev' }).count(), 0);
  await tab('ConfigMaps').click();
  await row('ConfigMaps', 'settings').waitFor();
  await tab('Secrets').click();
  await row('Secrets', 'credentials').waitFor();
  const scoped = path => path.includes('/namespaces/dev/');
  const outside = () => reads(/^\/(api|apis)\//).filter(({ path }) => !scoped(path) && !/\/(me|projects)$/.test(path)).map(({ path }) => path);
  assert.deepEqual(outside(), []);
  const devWatches = await page.evaluate(() => window.__akumaMock.watchPaths);
  assert.ok(devWatches.length > 0 && devWatches.every(scoped), devWatches.join('\n'));
  for (const path of ['/workloads/volumes', '/workloads/volumes/pv-dev', '/workloads/volume-claims/team-a/data']) {
    await page.goto(origin + path);
    await page.getByText('Access denied', { exact: true }).waitFor();
    assert.deepEqual(outside(), []);
    assert.ok((await page.evaluate(() => window.__akumaMock.watchPaths)).every(scoped));
  }
  await page.keyboard.press('Escape');
  await closed();
  await signOut(page, 'dev');

  await login(page, 'alice');
  requests.length = 0;
  await selectPage(page, 'Workloads');
  for (const label of ['Volume Claims', 'ConfigMaps']) {
    await tab(label).click();
    await table(label).getByRole('rowheader').first().waitFor();
    assert.equal(await page.getByRole('alert').count(), 0);
  }
  assert.equal(await tab('Secrets').count(), 0);
  assert.equal(await tab('Volumes').count(), 0);
  assert.equal(reads(/^\/api\/.*\/secrets/).length, 0);
  await page.goto(origin + '/workloads/secrets');
  await page.getByText('Access denied', { exact: true }).waitFor();
  assert.equal(reads(/^\/api\/.*\/secrets/).length, 0);
  console.log('PASS storage and configuration tabs, links, CRUD, Secret disclosure, and dev and alice isolation');
}

async function chooseOption(select, text) {
  const option = select.locator('option').filter({ hasText: text });
  await option.first().waitFor({ state: 'attached' });
  await select.selectOption(await option.first().getAttribute('value') ?? await option.first().textContent());
}

async function simulateFrom(page, { rule, pod, namespace, service }) {
  const form = page.getByRole('region', { name: 'Path simulation' });
  const field = name => form.getByRole('combobox', { name });
  await field('Source type').selectOption(rule ? 'ingress' : 'pod');
  if (rule) await chooseOption(field('Source rule'), rule);
  else {
    await field('Source namespace').selectOption(namespace);
    await chooseOption(field('Source Pod'), pod);
  }
  if (service) await field('Destination Service').selectOption(service);
  await form.getByRole('button', { name: 'Simulate', exact: true }).click();
  const result = page.getByRole('region', { name: 'Simulation result' });
  await result.waitFor();
  return {
    result,
    statuses: await result.locator('[data-segment] .traffic-path-badge').allTextContents(),
    path: await page.locator('[data-node-id][data-state^="path-"]').evaluateAll(nodes => nodes.map(node => node.dataset.nodeId)),
    edges: await page.locator('.traffic-edges g:is(.traffic-edge-allowed, .traffic-edge-blocked, .traffic-edge-undetermined) path').evaluateAll(paths => paths.map(path => path.dataset.edgeId))
  };
}

async function trafficWorkflow(page, origin) {
  const trafficTab = label => page.getByRole('navigation', { name: 'Traffic sections' }).getByRole('link', { name: label, exact: true });
  const table = label => page.getByRole('region', { name: label + ' table' });
  const waitForWrite = (method, path) => page.waitForResponse(response =>
    response.request().method() === method && new URL(response.url()).pathname.endsWith(path));

  await login(page, 'admin');
  await selectPage(page, 'Traffic');
  const graph = page.getByRole('region', { name: 'Traffic flow graph' });
  await graph.waitFor();

  // AC23: verify flow edges physically attach to source & target node rectangles
  const edgeChecks = await graph.evaluate(region => {
    const canvas = region.querySelector('.traffic-canvas');
    const cRect = canvas.getBoundingClientRect();
    const paths = [...region.querySelectorAll('svg.traffic-edges path[data-from][data-to]')];
    return paths.map(p => {
      const from = canvas.querySelector(`[data-node-id="${p.dataset.from}"]`).getBoundingClientRect();
      const to = canvas.querySelector(`[data-node-id="${p.dataset.to}"]`).getBoundingClientRect();
      const x1 = Number(p.dataset.x1), y1 = Number(p.dataset.y1);
      const x2 = Number(p.dataset.x2), y2 = Number(p.dataset.y2);
      return {
        id: p.dataset.edgeId,
        dx1: Math.abs(x1 - Math.round(from.right - cRect.left)),
        dy1: Math.abs(y1 - Math.round(from.top + from.height / 2 - cRect.top)),
        dx2: Math.abs(x2 - Math.round(to.left - cRect.left)),
        dy2: Math.abs(y2 - Math.round(to.top + to.height / 2 - cRect.top)),
      };
    });
  });
  assert.ok(edgeChecks.length >= 4, 'Expected flow edges in team-a topology');
  for (const e of edgeChecks) {
    assert.ok(e.dx1 <= 3 && e.dy1 <= 3 && e.dx2 <= 3 && e.dy2 <= 3, `Edge ${e.id} disconnected: ${JSON.stringify(e)}`);
  }

  // AC24: breakpoints & no-Ingress Service in team-a
  await graph.getByRole('button', { name: /Service missing-svc.*Missing Service/ }).waitFor();
  await graph.getByRole('button', { name: /Ingress broken-ingress.*Missing port/ }).waitFor();
  await graph.getByRole('button', { name: /Service orphan-svc.*No matching Pods/ }).waitFor();
  await graph.getByRole('button', { name: /Service unready-svc.*No ready endpoints/ }).waitFor();
  await graph.getByRole('button', { name: /Service internal-api/ }).waitFor();

  // AC23: select Service web -> highlight chain, dim unrelated without opacity, open YAML, Esc closes dialog before clearing selection
  const webSvc = graph.getByRole('button', { name: /Service web/ });
  const internalSvc = graph.getByRole('button', { name: /Service internal-api/ });
  await webSvc.click();
  assert.equal(await webSvc.getAttribute('aria-pressed'), 'true');
  assert.equal(await internalSvc.getAttribute('data-state'), 'dimmed');
  assert.equal(await internalSvc.evaluate(el => Number(getComputedStyle(el).opacity)), 1);
  const summary = page.getByRole('region', { name: 'Selected node summary' });
  await summary.getByRole('button', { name: 'YAML', exact: true }).click();
  const yamlDialog = page.getByRole('dialog', { name: 'web', exact: true });
  await yamlDialog.waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await webSvc.getAttribute('aria-pressed'), 'true');
  await yamlDialog.getByRole('button', { name: 'Close', exact: true }).click();
  await yamlDialog.waitFor({ state: 'detached' });
  await summary.getByRole('button', { name: 'Delete', exact: true }).click();
  const dismissibleDialog = page.getByRole('dialog', { name: 'Delete web', exact: true });
  await dismissibleDialog.waitFor();
  await page.keyboard.press('Escape');
  await dismissibleDialog.waitFor({ state: 'detached' });
  assert.equal(await webSvc.getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Escape');
  assert.equal(await webSvc.getAttribute('aria-pressed'), 'false');

  // AC27: a blocked path names its policies and is drawn on the same graph
  const writes = [];
  const trackWrites = req => {
    if (req.method() !== 'GET' && !/selfsubject(access|rules)reviews$/.test(new URL(req.url()).pathname)) writes.push(req.url());
  };
  page.on('request', trackWrites);
  const panel = page.getByRole('region', { name: 'Path simulation' });
  await panel.getByText(/not real packets or live traffic, and CiliumNetworkPolicy is not included/).waitFor();
  const blocked = await simulateFrom(page, { rule: /^web-ingress/ });
  assert.deepEqual(blocked.statuses, ['Allowed', 'Allowed', 'Allowed', 'Undetermined', 'Blocked']);
  await blocked.result.getByText('NetworkPolicy: team-a/akuma-tenant-isolation, team-a/allow-web-ingress', { exact: true }).waitFor();
  assert.deepEqual(blocked.path.map(id => id.split('/')[0]), ['ingress', 'service', 'endpoints', 'pod', 'policy', 'policy']);
  assert.ok(blocked.path.includes('service/web') && blocked.path.includes('pod/web-2'));
  assert.equal(blocked.edges.length, 5);
  await internalSvc.click();
  assert.equal(await webSvc.getAttribute('data-state'), 'dimmed');
  await page.keyboard.press('Escape');
  assert.equal(await webSvc.getAttribute('data-state'), 'path-blocked');
  const missing = await simulateFrom(page, { rule: /broken\.team-a\.local\/missing/ });
  assert.deepEqual(missing.statuses.slice(0, 2), ['Allowed', 'Blocked']);
  await missing.result.getByText('Service missing-svc does not exist.', { exact: true }).waitFor();
  assert.ok(missing.path.includes('service/missing-svc') && !missing.path.includes('service/web'));

  // AC25: admin can use Pods of other namespaces as the source
  const allowed = await simulateFrom(page, { namespace: 'platform-system', pod: 'platform-gateway-0', service: 'internal-api' });
  assert.deepEqual(allowed.statuses, Array(5).fill('Allowed'));
  assert.ok(allowed.path.includes('simulation/platform-system/platform-gateway-0'));
  assert.ok(allowed.edges.includes('edge:simulation/platform-system/platform-gateway-0->service/internal-api'));
  const remote = await simulateFrom(page, { namespace: 'team-b', pod: 'frontend-0', service: 'internal-api' });
  assert.deepEqual(remote.statuses, ['Allowed', 'Allowed', 'Allowed', 'Blocked', 'Allowed']);
  await remote.result.getByText('NetworkPolicy: team-b/akuma-tenant-isolation', { exact: true }).waitFor();
  assert.ok(!remote.path.includes('policy/akuma-tenant-isolation'));
  await panel.getByRole('combobox', { name: 'Destination Service' }).selectOption('web');
  assert.equal(await page.locator('[data-state^="path-"]').count(), 0);
  assert.equal(await page.locator('[data-node-id^="simulation/"]').count(), 0);
  assert.deepEqual(writes, []);
  page.off('request', trackWrites);

  // AC24: empty project team-b (only akuma-tenant-isolation NetworkPolicy)
  await page.getByLabel('Project', { exact: true }).selectOption('team-b');
  await page.getByText('No Ingresses, Services, or Endpoints are configured in team-b.', { exact: true }).waitFor();
  await page.getByRole('link', { name: 'View Network Policies', exact: true }).click();
  await table('Network Policies').getByRole('rowheader', { name: 'akuma-tenant-isolation', exact: true }).waitFor();

  // AC22: browse all 4 resource tabs & CRUD a Service as admin in team-a
  await page.getByLabel('Project', { exact: true }).selectOption('team-a');
  await trafficTab('Ingresses').click();
  await table('Ingresses').getByRole('rowheader', { name: 'web-ingress', exact: true }).waitFor();
  await trafficTab('Endpoints').click();
  await table('Endpoints').getByRole('rowheader', { name: 'web-slice', exact: true }).waitFor();
  await trafficTab('Services').click();
  await table('Services').getByRole('rowheader', { name: 'web', exact: true }).waitFor();

  await byName(page, 'button', 'Create Service').click();
  const svcBody = {
    apiVersion: 'v1',
    kind: 'Service',
    metadata: { name: 'browser-svc', namespace: 'team-a' },
    spec: { type: 'ClusterIP', ports: [{ port: 80, targetPort: 8080 }] },
  };
  await setYaml(page, JSON.stringify(svcBody));
  const createdResp = waitForWrite('POST', '/api/v1/namespaces/team-a/services');
  await byName(page, 'button', 'Save').click();
  const savedSvc = await (await createdResp).json();
  await page.getByRole('dialog').waitFor({ state: 'detached' });

  const svcRow = table('Services').getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'browser-svc', exact: true }) });
  await svcRow.waitFor();
  await svcRow.getByRole('button', { name: 'YAML', exact: true }).click();
  await setYaml(page, JSON.stringify({ ...savedSvc, metadata: { ...savedSvc.metadata, labels: { checked: 'yes' } } }));
  const updatedResp = waitForWrite('PUT', '/api/v1/namespaces/team-a/services/browser-svc');
  await byName(page, 'button', 'Save').click();
  assert.equal((await (await updatedResp).json()).metadata.labels.checked, 'yes');
  await page.getByRole('dialog').waitFor({ state: 'detached' });

  await svcRow.getByRole('button', { name: 'Delete', exact: true }).click();
  const delDialog = page.getByRole('dialog', { name: 'Delete browser-svc', exact: true });
  await delDialog.getByLabel('Resource name').fill('browser-svc');
  const deletedResp = waitForWrite('DELETE', '/api/v1/namespaces/team-a/services/browser-svc');
  await delDialog.getByRole('button', { name: 'Delete', exact: true }).click();
  assert.ok((await deletedResp).ok());
  await svcRow.waitFor({ state: 'detached' });
  await signOut(page, 'admin');

  // AC22: alice has read-only access (no Create/Delete buttons)
  await login(page, 'alice');
  await selectPage(page, 'Traffic');
  await trafficTab('Services').click();
  await table('Services').getByRole('rowheader', { name: 'web', exact: true }).waitFor();
  assert.equal(await byName(page, 'button', 'Create Service').count(), 0);
  assert.equal(await table('Services').getByRole('button', { name: 'Delete', exact: true }).count(), 0);
  await signOut(page, 'alice');

  // dev isolation on Traffic & Explorer cluster-scoped hiding
  await login(page, 'dev');
  const devPaths = [];
  page.on('request', req => {
    if (req.method() === 'GET') devPaths.push(new URL(req.url()).pathname);
  });
  await selectPage(page, 'Traffic');
  await page.getByRole('button', { name: /Service frontend/ }).waitFor();
  const devPanel = page.getByRole('region', { name: 'Path simulation' });
  await devPanel.getByRole('textbox', { name: 'Source namespace' }).fill('team-b');
  await devPanel.getByRole('button', { name: 'Load Pods', exact: true }).click();
  await devPanel.getByText('You do not have permission to list Pods in team-b.', { exact: true }).waitFor();
  assert.equal(await devPanel.getByRole('combobox', { name: 'Source Pod' }).locator('option').count(), 1);
  assert.ok(devPaths.every(p => !p.includes('team-b') && !p.endsWith('/api/v1/namespaces')), devPaths.join('\n'));
  assert.ok(devPaths.filter(p => p.includes('/namespaces/')).every(p => p.includes('/namespaces/dev/')), devPaths.join('\n'));
  await selectPage(page, 'Explorer');
  await page.getByRole('link', { name: /Widget/ }).waitFor();
  assert.equal(await page.getByRole('link', { name: /StorageClass/ }).count(), 0);
  assert.equal(await page.getByRole('link', { name: /Node/ }).count(), 0);
  console.log('PASS Traffic topology, breakpoints, path simulation, Service CRUD, alice read-only, dev isolation, and Explorer cluster hiding');
}

async function catalogWorkflow(page, origin) {
  const detailRequests = [];
  const sourceRequests = [];
  const templateBodies = [];
  page.on('request', req => {
    const p = new URL(req.url()).pathname;
    if (p.includes('/catalogchartdetails')) detailRequests.push(p);
    if (p.includes('/catalogsources')) sourceRequests.push(`${req.method()} ${p}`);
  });
  page.on('response', res => {
    if (res.request().method() === 'GET' && new URL(res.url()).pathname.endsWith('/catalogtemplates')) {
      templateBodies.push(res.text());
    }
  });

  await login(page, 'admin');
  await selectPage(page, 'Catalog');

  // AC29 & AC31: cards shown, broken icon falls back, combined search/source/category filter works, list has NO readme/defaultValues and ZERO detail fetches
  const chartsSection = page.getByRole('region', { name: 'Charts' });
  await chartsSection.getByRole('link', { name: 'Demo', exact: true }).first().waitFor();
  assert.equal(await chartsSection.getByRole('link', { name: 'Demo', exact: true }).count(), 2);
  await chartsSection.locator('.catalog-card').filter({ hasText: 'Broken Icon App' }).locator('[data-fallback-icon]').waitFor();
  assert.equal(detailRequests.length, 0);

  const rawTemplateList = (await Promise.all(templateBodies)).join('\n');
  assert.ok(!rawTemplateList.includes('"readme"') && !rawTemplateList.includes('"defaultValues"'), 'List must omit readme and defaultValues');

  await page.getByLabel('Search charts', { exact: true }).fill('Demo');
  await page.getByLabel('Source', { exact: true }).selectOption('local');
  await page.getByLabel('Category', { exact: true }).selectOption('Application');
  assert.equal(await chartsSection.locator('.catalog-card').count(), 1);
  await page.getByLabel('Search charts', { exact: true }).fill('nonexistent-chart-xyz');
  await chartsSection.getByText(/No charts match/).waitFor();
  await byName(page, 'button', 'Clear filters').click();

  // AC30 & AC31: detail page reloadable, on-demand fetch, safe Markdown, omitted maintainers, truncated README
  await chartsSection.locator('.catalog-card').filter({ hasText: 'local' }).getByRole('link', { name: 'Demo', exact: true }).click();
  await page.getByRole('heading', { name: 'Demo Chart' }).waitFor();
  assert.ok(page.url().endsWith('/catalog/local/demo'));
  assert.ok(detailRequests.some(p => p.endsWith('/catalogchartdetails/local-demo')));
  await page.reload();
  await page.getByRole('heading', { name: 'Demo Chart' }).waitFor();
  assert.equal(await page.evaluate(() => window.__xss), undefined);
  assert.equal(await page.locator('a[href^="javascript:"]').count(), 0);
  await page.getByText('Unsafe link', { exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Maintainers' }).waitFor();

  // AC36: install Demo from detail page using schema form, then upgrade and delete
  await byName(page, 'button', 'Install').click();
  const installDialog = page.getByRole('dialog');
  await installDialog.getByLabel('Release name').fill('browser-demo');
  await installDialog.getByLabel(/^color/).selectOption('1');
  await installDialog.getByLabel(/^replicas/).fill('2');
  await installDialog.getByRole('button', { name: 'Install', exact: true }).click();
  await installDialog.waitFor({ state: 'detached' });

  await page.getByRole('link', { name: '← Back to Catalog', exact: true }).click();
  const relRegion = page.getByRole('region', { name: 'Releases' });
  const demoRelRow = relRegion.getByRole('row').filter({ hasText: 'browser-demo' });
  await demoRelRow.waitFor();
  await demoRelRow.getByRole('button', { name: 'Upgrade', exact: true }).click();
  const upgradeDialog = page.getByRole('dialog');
  await upgradeDialog.getByLabel('Version').selectOption('local-demo-1-0-0');
  await upgradeDialog.getByRole('button', { name: 'Upgrade', exact: true }).click();
  await upgradeDialog.waitFor({ state: 'detached' });
  await demoRelRow.getByText('Demo 1.0.0', { exact: true }).waitFor();
  await demoRelRow.getByRole('button', { name: 'Delete', exact: true }).click();
  const delRelDialog = page.getByRole('dialog', { name: 'Delete browser-demo', exact: true });
  await delRelDialog.getByLabel('Resource name').fill('browser-demo');
  await delRelDialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await demoRelRow.waitFor({ state: 'detached' });

  // AC36: install, upgrade, and delete schema-free chart via YAML
  await chartsSection.locator('.catalog-card').filter({ hasText: 'Plain Chart' }).getByRole('button', { name: /Install Plain Chart/ }).click();
  const yamlInstall = page.getByRole('dialog');
  await yamlInstall.getByLabel('Release name').fill('browser-plain');
  await yamlInstall.getByLabel('Values YAML').fill('greeting: hi\n');
  await yamlInstall.getByRole('button', { name: 'Install', exact: true }).click();
  await yamlInstall.waitFor({ state: 'detached' });
  const plainRelRow = relRegion.getByRole('row').filter({ hasText: 'browser-plain' });
  await plainRelRow.waitFor();
  await plainRelRow.getByRole('button', { name: 'Upgrade', exact: true }).click();
  const yamlUpgrade = page.getByRole('dialog');
  await yamlUpgrade.getByLabel('Values YAML').fill('greeting: updated\n');
  await yamlUpgrade.getByRole('button', { name: 'Upgrade', exact: true }).click();
  await yamlUpgrade.waitFor({ state: 'detached' });
  await plainRelRow.getByRole('button', { name: 'Delete', exact: true }).click();
  const delPlain = page.getByRole('dialog', { name: 'Delete browser-plain', exact: true });
  await delPlain.getByLabel('Resource name').fill('browser-plain');
  await delPlain.getByRole('button', { name: 'Delete', exact: true }).click();
  await plainRelRow.waitFor({ state: 'detached' });

  // AC30: chart without maintainers hides Maintainers heading; AC31: truncated README shows notice
  await chartsSection.getByRole('link', { name: 'Broken Icon App', exact: true }).click();
  await page.getByRole('heading', { name: 'Broken Icon App', level: 2 }).waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Maintainers' }).count(), 0);
  await page.getByRole('link', { name: '← Back to Catalog', exact: true }).click();
  await chartsSection.getByRole('link', { name: 'Long Readme Chart', exact: true }).click();
  await page.getByText(/README exceeds 128 KiB and has been truncated/).waitFor();

  // AC32 & AC35: admin source management (URL validation, add -> Syncing -> Ready -> new chart, edit failure preserves old chart, delete impact check)
  await page.getByRole('navigation', { name: 'Catalog sections' }).getByRole('link', { name: 'Sources', exact: true }).click();
  const sourcesTable = page.getByRole('region', { name: 'Chart sources table' });
  await sourcesTable.waitFor();

  await byName(page, 'button', 'Add source').click();
  const addDialog = page.getByRole('dialog', { name: 'Add chart source', exact: true });
  await addDialog.getByLabel('Name', { exact: true }).fill('extra');
  await addDialog.getByLabel('Display name', { exact: true }).fill('Extra Repo');
  await addDialog.getByLabel('Repository URL', { exact: true }).fill('ftp://example.com');
  const postCountBefore = sourceRequests.filter(r => r.startsWith('POST ')).length;
  await addDialog.getByRole('button', { name: 'Add source', exact: true }).click();
  await addDialog.getByText(/must start with http:\/\/ or https:\/\//).waitFor();
  assert.equal(sourceRequests.filter(r => r.startsWith('POST ')).length, postCountBefore);

  await addDialog.getByLabel('Repository URL', { exact: true }).fill('https://charts.extra.example');
  await addDialog.getByRole('button', { name: 'Add source', exact: true }).click();
  await addDialog.waitFor({ state: 'detached' });

  const extraRow = sourcesTable.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'extra', exact: true }) });
  await extraRow.waitFor();
  await extraRow.getByText('Ready', { exact: true }).waitFor();

  // New chart appears without page reload
  await page.getByRole('navigation', { name: 'Catalog sections' }).getByRole('link', { name: 'Charts', exact: true }).click();
  await chartsSection.getByRole('link', { name: 'Extra Repo App', exact: true }).waitFor();

  // Edit source to invalid YAML URL -> shows Failed & reason, preserves Extra Repo App
  await page.getByRole('navigation', { name: 'Catalog sections' }).getByRole('link', { name: 'Sources', exact: true }).click();
  await extraRow.getByRole('button', { name: 'Edit', exact: true }).click();
  const editDialog = page.getByRole('dialog', { name: 'Edit extra', exact: true });
  await editDialog.getByLabel('Repository URL', { exact: true }).fill('https://charts.bad-yaml.example');
  await editDialog.getByRole('button', { name: 'Save changes', exact: true }).click();
  await editDialog.waitFor({ state: 'detached' });
  await extraRow.getByText('Failed', { exact: true }).waitFor();
  await extraRow.getByText(/invalid YAML/).waitFor();

  // AC35: deleting `local` lists releases across team-a and team-b; Cancel preserves source
  const localRow = sourcesTable.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'local', exact: true }) });
  await localRow.getByRole('button', { name: 'Delete', exact: true }).click();
  const delLocal = page.getByRole('dialog', { name: 'Delete local', exact: true });
  await delLocal.getByText('team-a/demo-release', { exact: true }).waitFor();
  await delLocal.getByText('team-b/demo-staging', { exact: true }).waitFor();
  await delLocal.getByText(/will not remove Kubernetes resources/).waitFor();
  await delLocal.getByRole('button', { name: 'Cancel', exact: true }).click();
  await delLocal.waitFor({ state: 'detached' });
  await localRow.waitFor();

  // Delete extra source cleanly
  await extraRow.getByRole('button', { name: 'Delete', exact: true }).click();
  const delExtra = page.getByRole('dialog', { name: 'Delete extra', exact: true });
  await delExtra.getByLabel('Resource name').fill('extra');
  await delExtra.getByRole('button', { name: 'Delete', exact: true }).click();
  await extraRow.waitFor({ state: 'detached' });
  await signOut(page, 'admin');

  // AC32: dev sees no Sources management and direct /catalog/sources issues zero catalogsources GETs
  await login(page, 'dev');
  sourceRequests.length = 0;
  await selectPage(page, 'Catalog');
  await chartsSection.getByRole('link', { name: 'Demo', exact: true }).first().waitFor();
  assert.equal(await page.getByRole('navigation', { name: 'Catalog sections' }).count(), 0);
  await page.goto(origin + '/catalog/sources');
  await page.getByText('Access denied', { exact: true }).waitFor();
  assert.equal(sourceRequests.length, 0);
  console.log('PASS Catalog cards, detail/Markdown/truncation, on-demand fetches, sources CRUD/impact, and release form/YAML lifecycle');
}

const pager = (page, label) => {
  const nav = page.getByRole('navigation', { name: label + ' pagination', exact: true });
  return {
    nav,
    go: name => nav.getByRole('button', { name, exact: true }).click(),
    shows: text => nav.getByText(text, { exact: true }).waitFor()
  };
};

// The size of the reference pictures: five dark pages, then the controls added with them.
async function designWorkflow(page) {
  const snap = async name => {
    await noPageOverflow(page, '1280-' + name);
    await contrast(page, '1280-' + name);
    await page.screenshot({ path: resolve(screenshots, `1280-dark-reference-${name}.png`), fullPage: true });
  };
  const ready = {
    Overview: () => page.getByText('coredns', { exact: true }),
    Workloads: () => page.getByRole('region', { name: 'Deployments table' }),
    Traffic: () => page.getByRole('button', { name: /Service web/ }),
    Catalog: () => page.getByRole('link', { name: 'Demo', exact: true }).first(),
    Explorer: () => page.getByRole('link', { name: /StorageClass/ })
  };
  await login(page, 'admin');
  for (const name of names) {
    await selectPage(page, name);
    await ready[name]().waitFor();
    await snap(name.toLowerCase());
  }
  await account(page, 'admin').click();
  await snap('account-menu');
  await page.keyboard.press('Escape');

  // Shell: collapse keeps names and focus, and the quick theme switch persists.
  const collapse = byName(page, 'button', 'Collapse sidebar');
  await collapse.click();
  await focused(page, byName(page, 'button', 'Expand sidebar'));
  assert.equal(await page.getByRole('navigation', { name: 'Main navigation' }).evaluate(node => node.parentElement.offsetWidth), 72);
  await noPageOverflow(page, '1280-collapsed');
  await selectPage(page, 'Overview');
  await page.keyboard.press('Escape');
  await byName(page, 'button', 'Expand sidebar').click();
  await byName(page, 'button', 'Switch to Light theme').click();
  await themeIs(page, 'light');
  await page.reload();
  await themeIs(page, 'light');
  await byName(page, 'button', 'Switch to Dark theme').click();
  await themeIs(page, 'dark');

  // Overview: each namespace has its own filters and pages.
  const core = pager(page, 'kube-system services');
  const coreRows = page.getByRole('region', { name: 'kube-system core services' }).locator('tbody tr');
  await core.shows('Showing 1–6 of 7 services');
  assert.ok(await core.nav.getByRole('button', { name: 'Prev', exact: true }).isDisabled());
  await core.go('Next');
  await core.shows('Showing 7–7 of 7 services');
  assert.ok(await core.nav.getByRole('button', { name: 'Next', exact: true }).isDisabled());
  assert.equal(await page.getByRole('region', { name: 'platform-system core services' }).locator('tbody tr').count(), 3);
  await page.getByLabel('Filter kube-system services', { exact: true }).fill('kube-');
  await core.shows('Showing 1–4 of 4 services');
  assert.equal(await coreRows.count(), 4);
  await page.getByRole('group', { name: 'kube-system status' }).getByRole('button', { name: 'Warning', exact: true }).click();
  await page.getByText('No services in kube-system match the current filters.', { exact: true }).waitFor();

  // Workloads: image search and scope return to page 1.
  await selectPage(page, 'Workloads');
  const deployments = pager(page, 'Deployments');
  await deployments.shows('Showing 1–6 of 8 deployments');
  await deployments.go('Page 2');
  await deployments.shows('Showing 7–8 of 8 deployments');
  await filterDeployments(page, 'EXAMPLE/FRONTEND');
  await deployments.shows('Showing 1–3 of 3 deployments');
  await filterDeployments(page, '');
  await deployments.shows('Showing 1–6 of 8 deployments');
  await deployments.go('Next');
  const scope = page.getByLabel('Scope', { exact: true });
  await scope.focus();
  await scope.selectOption('project');
  await deployments.shows('Showing 1–2 of 2 deployments');
  await focused(page, scope);

  // Traffic: simulation, then flows, then the full topology.
  await selectPage(page, 'Traffic');
  await ready.Traffic().waitFor();
  const tops = await Promise.all(['Path simulation', 'Service flows', 'Traffic topology'].map(async name =>
    (await page.getByRole('region', { name, exact: true }).boundingBox()).y));
  assert.deepEqual(tops, [...tops].sort((a, b) => a - b));
  const flows = pager(page, 'Service flows');
  await flows.shows('Showing 1–3 of 5 service flows');
  await flows.go('Next');
  await flows.shows('Showing 4–5 of 5 service flows');
  await page.getByLabel('Filter services or pods', { exact: true }).fill('web-2');
  await flows.shows('Showing 1–1 of 1 service flows');
  await page.locator('[data-flow="web"]').getByText('web-2', { exact: true }).waitFor();

  // Explorer: categories page on their own and a search starts over.
  await selectPage(page, 'Explorer');
  await ready.Explorer().waitFor();
  const workloads = pager(page, 'Workloads');
  await workloads.shows('Showing 1–6 of 7 kinds');
  await workloads.go('Next');
  await workloads.shows('Showing 7–7 of 7 kinds');
  await page.getByLabel('Search resources', { exact: true }).fill('set');
  // One page needs no controls. The heading keeps the count.
  await page.getByRole('region', { name: 'Workloads', exact: true }).getByText('3 kinds', { exact: true }).waitFor();
  assert.equal(await workloads.nav.count(), 0);

  // Catalog: filters, page size and a source added from the Charts view.
  await selectPage(page, 'Catalog');
  await ready.Catalog().waitFor();
  const chartPages = pager(page, 'Charts');
  await chartPages.shows('Showing 1–8 of 9 charts');
  await chartPages.go('Next');
  await page.getByRole('link', { name: 'Web Proxy', exact: true }).waitFor();
  await page.getByLabel('Per page', { exact: true }).selectOption('16');
  await chartPages.shows('Showing 1–9 of 9 charts');
  await page.getByText('2 of 2 sources ready', { exact: true }).waitFor();
  await byName(page, 'button', 'Add source').click();
  const add = page.getByRole('dialog', { name: 'Add chart source', exact: true });
  await add.getByLabel('Name', { exact: true }).fill('extra');
  await add.getByLabel('Display name', { exact: true }).fill('Extra Repo');
  await add.getByLabel('Repository URL', { exact: true }).fill('https://charts.extra.example');
  await add.getByRole('button', { name: 'Add source', exact: true }).click();
  await add.waitFor({ state: 'detached' });
  await page.getByText('3 of 3 sources ready', { exact: true }).waitFor();
  await page.getByRole('link', { name: 'Extra Repo App', exact: true }).waitFor();
  console.log('PASS 1280px reference pages, sidebar and theme shortcuts, pagination and filter resets');
}

await new Promise((ok, no) => server.once('error', no).listen(0, '127.0.0.1', ok));
let browser;
try {
  await mkdir(screenshots, { recursive: true });
  browser = await chromium.launch({
    args: ['--no-sandbox'],
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const results = await Promise.allSettled([
    openScenario(browser, origin, 1440, (page, origin) => appearance(page, origin, 1440)),
    openScenario(browser, origin, 390, (page, origin) => appearance(page, origin, 390)),
    openScenario(browser, origin, 1440, resourceWorkflow),
    openScenario(browser, origin, 1440, workloadWorkflow),
    openScenario(browser, origin, 1440, storageWorkflow),
    openScenario(browser, origin, 1440, trafficWorkflow),
    openScenario(browser, origin, 1440, catalogWorkflow),
    openScenario(browser, origin, 1280, designWorkflow)
  ]);
  const errors = results.flatMap(result => result.status === 'rejected' ? [result.reason] : []);
  if (nativeDialogs.length) errors.push(new Error('Native dialogs: ' + nativeDialogs.join(', ')));
  if (errors.length) throw new AggregateError(errors, 'Console browser checks failed');
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
}
