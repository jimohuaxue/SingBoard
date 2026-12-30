// Minimal WebDriver BiDi client for local, dependency-free Firefox tests (Node >=22).
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export async function browser(t) {
  const profile = await mkdtemp(join(tmpdir(), 'singboard-test-'));
  const firefox = spawn(process.env.FIREFOX || 'firefox', [
    '--headless', '--no-remote', '--profile', profile, '--remote-debugging-port', '0', 'about:blank',
  ], { env: { ...process.env, HOME: profile, MOZ_CRASHREPORTER_DISABLE: '1' } });
  let socket;
  t.after(async () => {
    socket?.close();
    if (firefox.exitCode === null && firefox.pid) {
      const exited = once(firefox, 'exit');
      firefox.kill();
      await exited;
    }
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  });
  for await (const line of createInterface({ input: firefox.stderr })) {
    const address = line.match(/BiDi listening on (ws:\/\/127\.0\.0\.1:\d+)/);
    if (address) {
      socket = new WebSocket(address[1] + '/session');
      break;
    }
  }
  if (!socket) throw new Error('Firefox did not start WebDriver BiDi');
  await once(socket, 'open');
  let id = 0;
  async function send(method, params) {
    socket.send(JSON.stringify({ id: ++id, method, params }));
    const [event] = await once(socket, 'message');
    const message = JSON.parse(event.data);
    if (message.type !== 'success') throw new Error(`${method}: ${message.message}`);
    return message.result;
  }
  await send('session.new', { capabilities: {} });
  const { contexts: [{ context }] } = await send('browsingContext.getTree', {});
  async function run(expression) {
    const reply = await send('script.evaluate', {
      expression, target: { context }, awaitPromise: true, userActivation: true,
    });
    if (reply.type === 'exception') throw new Error(reply.exceptionDetails.text + ': ' + expression);
    return reply.result.value;
  }
  return {
    run,
    go: url => send('browsingContext.navigate', { context, url, wait: 'complete' }),
    resize: (width, height) => send('browsingContext.setViewport', { context, viewport: { width, height } }),
    async capture(name) {
      if (!process.env.SINGBOARD_SCREENSHOTS) return;
      const { data } = await send('browsingContext.captureScreenshot', { context });
      await writeFile(join(process.env.SINGBOARD_SCREENSHOTS, `${name}.png`), Buffer.from(data, 'base64'));
    },
  };
}
