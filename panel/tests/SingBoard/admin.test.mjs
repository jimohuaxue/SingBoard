// node --test tests/SingBoard/admin.test.mjs (Node >=22, Firefox). No Laravel, login or npm install.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { browser } from './firefox.mjs';

const read = file => readFile(new URL(`../../${file}`, import.meta.url), 'utf8');
const token = 'Bearer offline-fixture';
const api = '/api/v2/test-admin/server/';
const nodes = [
  { id: 4, type: 'anytls', name: '首尔 <b>01</b>', host: 'edge.example', port: '443', server_port: 8443,
    group_ids: ['8'], rate: '1.50', show: true, enabled: true, machine_id: 12,
    cert_config: { cert_mode: 'http', domain: 'edge.example' },
    protocol_settings: { tls: { server_name: 'edge.example', allow_insecure: false, ech: { enabled: true } }, padding_scheme: ['stop=2'] } },
  { id: 7, type: 'vmess', name: '非 AnyTLS' },
];
const keys = { private_key: 'x'.repeat(43), public_key: 'y'.repeat(43), short_id: '00006f32' };
const failures = new Map();
const fixtures = {
  'manage/getNodes': nodes,
  'group/fetch': [{ id: 8, name: '基础组' }, { id: 9, name: '进阶组' }],
  'machine/fetch': [{ id: 12, name: '首尔主机', is_active: true, servers_count: 2, last_seen_at: 1700000000 }],
};

async function fixture(t, requests) {
  const blade = await read('resources/views/admin.blade.php');
  const extension = blade.match(/<(?:script|link)[^>]*["']\/singboard\/[^>]+>(?:<\/script>)?/g) || [];
  const dist = await read('public/assets/admin/manifest.json').then(s => JSON.parse(s)['index.html']).catch(() => null);
  const style = dist ? `<link rel="stylesheet" href="/assets/admin/${dist.css[0]}">` : '';
  const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <script>
      window.errors = [];
      addEventListener('error', e => errors.push(e.message));
      addEventListener('unhandledrejection', e => errors.push(String(e.reason)));
      window.settings = { base_url: '/', secure_path: 'test-admin', title: 'Xboard', version: 'test' };
      if (location.search !== '?logged-out') localStorage.setItem('XBOARD_ACCESS_TOKEN', JSON.stringify({value: '${token}', expire: Date.now() + 60000}));
      localStorage.setItem('i18nextLng', 'zh-CN');
      window.$ = selector => document.querySelector(selector);
    </script>
    ${style}
    ${extension.join('\n')}
    <body><div id="root"><main id="content"><div><div class="h-[var(--header-height)]"><button>原管理页</button><div></div></div></div></main></div></body></html>`;
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    if (path === '/test-admin') {
      const app = req.url.includes('?dist') && dist ? html.replace(/<body>.*/, `<body><div id="root"></div>
        <script src="/assets/admin/locales/zh-CN.js"></script>
        <script type="module" src="/assets/admin/${dist.file}"></script></body></html>`) : html;
      return res.writeHead(200, {
        'Content-Type': 'text/html', 'Content-Security-Policy': "default-src 'self' 'unsafe-inline' data:; connect-src 'self'",
      }).end(app);
    }
    if (/^\/(singboard|assets\/admin\/(?:assets|locales))\/[\w.-]+\.(js|css)$/.test(path)) {
      const file = await read('public' + path).catch(() => null);
      if (file) return res.writeHead(200, { 'Content-Type': path.endsWith('.js') ? 'text/javascript' : 'text/css' }).end(file);
    }
    if (path.startsWith(api)) {
      const endpoint = req.url.slice(api.length);
      let body = '';
      for await (const chunk of req) body += chunk;
      requests.push({ endpoint, method: req.method, headers: req.headers, body: body && JSON.parse(body) });
      if (failures.has(endpoint)) {
        const [status, error] = failures.get(endpoint);
        return res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(error));
      }
      if (endpoint === 'manage/save') {
        const saved = requests.at(-1).body;
        const index = nodes.findIndex(n => n.id === saved.id);
        if (index === -1) nodes.push({ ...saved, id: nodes.length + 19 });
        else nodes[index] = { ...nodes[index], ...saved };
        return res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"status":"success","data":true}');
      }
      if (Object.hasOwn(fixtures, endpoint)) {
        return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ status: 'success', data: fixtures[endpoint] }));
      }
    }
    if (path.startsWith('/api/v2/')) {
      const data = path === '/api/v2/user/info' ? { is_admin: true, email: 'admin@example.invalid' } : [];
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ status: 'success', data }));
    }
    res.writeHead(404).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${server.address().port}/test-admin`, dist };
}

test('SingBoard with isolated admin session', { timeout: 30000 }, async t => {
  const requests = [];
  const { url, dist } = await fixture(t, requests);
  const { go, run, capture, resize } = await browser(t);
  const click = selector => run(`$(${JSON.stringify(selector)}).click()`);
  const fill = (name, value) => run(`(() => {
    const input = $('#singboard [name="${name}"]');
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const save = () => click('#singboard [type=submit]');
  const saved = () => requests.filter(r => r.endpoint === 'manage/save');
  const text = () => run(`$('#singboard').innerText`);
  async function wait(expression) {
    for (let i = 0; i < 60; i++) {
      if (await run(expression)) return;
      await delay(25);
    }
    assert.fail(`Expected ${expression}; ${await run('document.body.innerText.slice(0,500) + JSON.stringify(errors)')}`);
  }
  await go(url + '?logged-out#/sign-in');
  assert.equal(await run(`!!$('#singboard-open:not([hidden])')`), false);
  await go(url + '#/server/manage');
  await wait(`$('#singboard-open')?.getBoundingClientRect().width > 0`);
  assert.match(await run(`$('#singboard-open').innerText`), /SingBoard/);
  assert.equal(requests.length, 0);
  await click('#singboard-open');
  await wait(`$('#singboard[open]')?.innerText.includes('首尔主机')`);
  assert.match(await text(), /首尔 <b>01<\/b>/);
  assert.doesNotMatch(await text(), /非 AnyTLS/);
  assert.deepEqual(requests.map(r => r.endpoint).sort(), Object.keys(fixtures).sort());
  assert.ok(requests.every(r => r.headers.authorization === token && r.method === 'GET'));
  await capture('nodes');
  await t.test('create AnyReality with a server-generated identity, explicit security and machine', async () => {
    fixtures['manage/realityKey'] = keys;
    assert.ok(await run(`!!$('#singboard .sb-add')`), 'missing Add node action');
    await click('.sb-add');
    await fill('name', '东京 02');
    await fill('host', 'jp.example');
    await fill('port', 9443);
    await fill('server_port', 60443);
    await fill('machine_id', 12);
    await fill('rate', '2.5');
    await click('[name=group_ids][value="9"]');
    await click('[name=show]');
    await click('[name=security][value=reality]');
    await fill('server_name', 'cover.example');
    await fill('target_port', 443);
    await save();
    assert.match(await text(), /请.*密钥/);
    assert.equal(saved().length, 0);
    await click('.sb-generate');
    await wait(`$('[name=short_id]').value === '${keys.short_id}'`);
    const keyRequest = requests.find(r => r.endpoint === 'manage/realityKey');
    assert.equal(keyRequest.method, 'POST');
    assert.equal(keyRequest.headers.authorization, token);
    assert.equal(await run(`$('[name=private_key]').type`), 'password');
    await capture('new-reality');
    await save();
    await wait(`$('#singboard tbody')?.innerText.includes('东京 02')`);
    assert.equal(saved().length, 1);
    assert.equal(saved()[0].method, 'POST');
    assert.equal(saved()[0].headers.authorization, token);
    const payload = saved()[0].body;
    assert.equal(payload.type, 'anytls');
    assert.equal(payload.machine_id, 12);
    assert.equal(payload.enabled, true);
    assert.equal(payload.show, true);
    assert.equal(Number(payload.port), 9443);
    assert.equal(Number(payload.server_port), 60443);
    assert.equal(Number(payload.rate), 2.5);
    assert.deepEqual(payload.group_ids, ['9']);
    assert.deepEqual(payload.cert_config, { mode: 'none' });
    const settings = payload.protocol_settings;
    assert.equal(settings.security, 'reality');
    assert.equal(settings.padding_scheme[0], 'stop=8');
    assert.equal(settings.tls, undefined);
    assert.deepEqual(settings.utls, { enabled: true, fingerprint: 'chrome' });
    assert.deepEqual(settings.reality_settings, { server_name: 'cover.example', server_port: 443, ...keys });
    assert.ok(!(await run(`document.body.innerHTML.includes('${keys.private_key}')`)));
  });
  await t.test('legacy TLS edit retains ECH, certificate config and padding; disable independently of visibility', async () => {
    assert.ok(await run(`!!$('#singboard .sb-edit')`), 'missing Edit node action');
    const old = structuredClone(nodes[0]);
    await click('.sb-edit');
    assert.equal(await run(`$('[name=security]:checked').value`), 'tls');
    await click('[name=enabled]');
    await fill('rate', 0);
    await save();
    await wait(`$('#singboard tbody')`);
    const changed = saved().at(-1).body;
    assert.equal(changed.id, 4);
    assert.equal(changed.rate, 0);
    assert.equal(changed.enabled, false);
    assert.equal(changed.show, true);
    assert.deepEqual(changed.cert_config, old.cert_config);
    assert.deepEqual(changed.group_ids, ['8']);
    assert.deepEqual(changed.protocol_settings, { ...old.protocol_settings, security: 'tls' });
  });
  await t.test('reopen AnyReality without regenerating keys; TLS downgrade needs fresh consent', async () => {
    const edit = '#singboard tbody tr:last-child .sb-edit';
    await click(edit);
    assert.equal(await run(`$('[name=security]:checked').value`), 'reality');
    await fill('name', '东京 03');
    await save();
    await wait(`$('#singboard tbody')?.innerText.includes('东京 03')`);
    const updated = saved().at(-1).body;
    assert.equal(updated.id, 21);
    assert.deepEqual(updated.protocol_settings, saved()[0].body.protocol_settings);
    await click(edit);
    const count = saved().length;
    await click('[name=security][value=tls]');
    await save();
    assert.match(await text(), /确认.*TLS/);
    assert.equal(saved().length, count);
    await click('[name=confirm_switch]');
    await click('[name=security][value=reality]');
    await click('[name=security][value=tls]');
    assert.equal(await run(`$('[name=confirm_switch]').checked`), false);
    await click('[name=confirm_switch]');
    await fill('tls_name', 'jp.example');
    await save();
    await wait(`$('#singboard tbody')`);
    const downgraded = saved().at(-1).body;
    assert.equal(downgraded.id, 21);
    assert.equal(downgraded.protocol_settings.security, 'tls');
    assert.equal(downgraded.protocol_settings.tls.server_name, 'jp.example');
    assert.ok(!JSON.stringify(downgraded).includes(keys.private_key));
    assert.equal(downgraded.protocol_settings.utls, undefined);
  });
  await t.test('mobile dark mode: machines and token-free binding command, fetched only on demand', async () => {
    const key = 'machine/installCommand?id=12';
    const command = "sudo bash installer/install.sh --managed --panel 'https://panel.example' --machine-id 12";
    fixtures[key] = { command };
    await resize(360, 720);
    await run(`document.documentElement.className = 'dark'`);
    await capture('mobile-nodes');
    assert.ok(await run(`!!$('#singboard .sb-machines')`), 'missing Machines action');
    await click('.sb-machines');
    assert.match(await text(), /首尔主机/);
    assert.equal(requests.some(r => r.endpoint === key), false);
    await click('.sb-command');
    await wait(`$('#singboard code')?.innerText.includes('--machine-id 12')`);
    assert.equal(await run(`$('#singboard code').textContent`), command);
    assert.equal(requests.at(-1).method, 'GET');
    assert.equal(requests.at(-1).headers.authorization, token);
    assert.equal(requests.some(r => r.endpoint.includes('getToken')), false);
    assert.ok(await run(`$('#singboard .sb-scroll').scrollWidth <= $('#singboard .sb-scroll').clientWidth`));
    await capture('mobile-command');
    await click('.sb-command');
    fixtures[key] = { command: 'curl https://example.invalid | bash --token BAD_SECRET' };
    await click('.sb-command');
    await wait(`$('#singboard [role=alert]')?.innerText.includes('命令')`);
    assert.doesNotMatch(await text(), /BAD_SECRET/);
    await click('.sb-nodes');
    await click('.sb-add');
    assert.ok(await run(`$('.sb-columns').scrollWidth <= $('.sb-columns').clientWidth`));
    assert.ok(await run(`$('#singboard footer').getBoundingClientRect().bottom <= innerHeight`));
    await capture('mobile-edit');
    await click('.sb-back');
  });
  await t.test('validation and rejected saves preserve the draft and show the specific error', async () => {
    await click('.sb-add');
    const before = saved().length;
    await fill('name', '仅测试');
    await fill('host', 'entry.example');
    await fill('port', 65536);
    await save();
    assert.match(await text(), /65535/);
    await fill('port', 443);
    await click('[name=security][value=reality]');
    await fill('server_name', '127.0.0.1');
    await save();
    assert.match(await text(), /请填写域名/);
    assert.equal(saved().length, before);
    failures.set('manage/realityKey', [403, {message: 'Unauthorized'}]);
    await click('.sb-generate');
    await wait(`$('#singboard [role=alert]').innerText.includes('重新登录')`);
    failures.clear();
    await click('[name=security][value=tls]');
    await fill('tls_name', 'sni.example');
    await click('[name=allow_insecure]');
    failures.set('manage/save', [422, {message: 'Validation failed', errors: { host: ['地址无效 <img>'] }}]);
    await save();
    await wait(`$('#singboard [role=alert]').innerText.includes('地址无效 <img>')`);
    assert.equal(await run(`$('[name=name]').value`), '仅测试');
    assert.equal(await run(`!!$('#singboard img')`), false);
    failures.clear();
    await save();
    await wait(`$('#singboard tbody')?.innerText.includes('仅测试')`);
    const created = saved().at(-1).body;
    assert.equal(created.machine_id, null);
    assert.equal(created.enabled, null);
    assert.equal(created.protocol_settings.security, 'tls');
    assert.deepEqual(created.protocol_settings.tls, { server_name: 'sni.example', allow_insecure: true });
  });
  await t.test('stale TLS editor cannot silently downgrade a newly upgraded node', async () => {
    await click('.sb-edit');
    const before = saved().length;
    const old = nodes[0].protocol_settings;
    nodes[0].protocol_settings = saved()[0].body.protocol_settings;
    await save();
    await wait(`$('#singboard [role=alert]')?.innerText.includes('刷新') || !!$('#singboard tbody')`);
    assert.equal(saved().length, before, 'stale save reached the API');
    assert.match(await text(), /安全模式.*刷新/);
    nodes[0].protocol_settings = old;
    await click('.sb-back');
  });
  await t.test('managed TLS accepts machine certificate paths, never certificate contents', async () => {
    await click('.sb-add');
    await fill('name', '文件证书');
    await fill('host', 'tls.example');
    await fill('machine_id', 12);
    assert.ok(await run(`!!$('#singboard [name=cert_mode]')`), 'missing TLS certificate selector');
    await fill('cert_mode', 'file');
    const before = saved().length;
    await save();
    assert.equal(saved().length, before);
    assert.match(await text(), /路径/);
    await fill('cert_file', '/etc/ssl/edge/fullchain.pem');
    await fill('key_file', '/etc/ssl/edge/privkey.pem');
    await save();
    await wait(`$('#singboard tbody')?.innerText.includes('文件证书')`);
    assert.deepEqual(saved().at(-1).body.cert_config, {
      mode: 'file', cert_file: '/etc/ssl/edge/fullchain.pem', key_file: '/etc/ssl/edge/privkey.pem',
    });
  });
  await t.test('expired authorization never sent to server; changing session closes private view', async () => {
    const before = requests.length;
    await run(`localStorage.setItem('XBOARD_ACCESS_TOKEN', JSON.stringify({value: 'expired', expire: 1}))`);
    await click('.sb-refresh');
    await wait(`$('#singboard [role=alert]')?.innerText.includes('重新登录')`);
    assert.equal(requests.length, before);
    await run(`dispatchEvent(new StorageEvent('storage', {key:'XBOARD_ACCESS_TOKEN'}))`);
    await wait(`!$('#singboard-open') && !$('#singboard')`);
  });
  assert.equal(await run('JSON.stringify(errors)'), '[]');
  await t.test('real local Xboard dist: toolbar, route remount, small screen', { skip: !dist }, async () => {
    await resize(1280, 800);
    await go(url + '?dist#/server/manage');
    await wait(`$('#root #content #singboard-open')?.getBoundingClientRect().width > 0`);
    await capture('xboard');
    await click('#singboard-open');
    await wait(`$('#singboard tbody')`);
    await click('.sb-close');
    await wait(`!$('#singboard')`);
    await resize(320, 640);
    await run(`location.hash = '#/server/machine'`);
    await wait(`$('#content #singboard-open') && $('#content').innerText.includes('首尔主机')`);
    await capture('xboard-mobile');
    assert.equal(await run(`document.querySelectorAll('#singboard-open').length`), 1);
    assert.ok(await run(`$('#singboard-open').getBoundingClientRect().right <= innerWidth`));
    const right = await run(`Math.max(...Array.from($('#singboard-open').parentElement.querySelectorAll('button'), b => b.getBoundingClientRect().right))`);
    assert.ok(right <= 320, `header controls clipped at ${right}px`);
    assert.equal(await run('JSON.stringify(errors)'), '[]');
  });
});
