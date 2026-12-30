"""Run only through run.sh inside its disposable filesystem/pid/network namespace."""
import json
import http.server
import os
import pty
from pathlib import Path
import select
import shlex
import shutil
import signal
import socket
import ssl
import subprocess
import tarfile
import threading
import unittest

ROOT = Path('/etc/singboard-node')
CFG = ROOT / 'config.yml'
ENV = ROOT / 'credentials.env'
LIB = Path('/usr/local/lib/singboard-node')
UNIT = Path('/etc/systemd/system/singboard-node.service')
BIN = Path('/usr/local/bin')
CALLS = Path('/tmp/calls')
TOKEN = 'fixture-' + os.urandom(12).hex() + '+/='
INSTALL = ['bash', 'installer/install.sh', '--managed', '--panel', 'https://panel.test:8443', '--machine-id', '1']


def script(path, body):
    path.write_text('#!/bin/bash\nset -eu\n' + body + '\n')
    path.chmod(0o755)


def require_sandbox():
    # Fail closed even under python -O or discovery by an external test runner.
    mounted = {row.split()[4] for row in Path('/proc/self/mountinfo').read_text().splitlines()
               if ' - tmpfs ' in row}
    if not (os.geteuid() == 0 and os.getcwd() == '/bundle' and Path('/source/tests/run.sh').exists()
            and [name for _, name in socket.if_nameindex()] == ['lo']
            and {'/etc', '/usr/local', '/var', '/run', '/tmp', '/mock', '/root', '/bundle'} <= mounted):
        raise SystemExit('Use bash installer/tests/run.sh in an unprivileged account')


def setup():
    require_sandbox()
    for p in (BIN, UNIT.parent, Path('/bundle/bin')):
        p.mkdir(parents=True, exist_ok=True)
    shutil.copytree('/source', 'installer', ignore=shutil.ignore_patterns('.git', 'dist', 'bin'))
    for name in ['systemctl', 'journalctl', 'timedatectl', 'apt-get', 'wget', 'curl']:
        script(Path('/mock', name), '''echo "${0##*/} $*" >>/tmp/calls
case ${0##*/} in
    systemctl) echo active ;;
    journalctl) echo record; cut -d= -f2- /etc/singboard-node/credentials.env ;;
    *) exit 92 ;;
esac''')
    # The standalone manager falls back to running the core in the foreground if
    # the service shim does not have a corresponding process.
    script(Path('/mock/pgrep'), '[[ $* == "-f /etc/sing-box/bin/sing-box" ]] && echo 123')
    for name in ['xboard-node', 'xbctl']:
        if Path('/local-build').exists():
            shutil.copy(Path('/local-build', name), Path('bin', name))
            continue
        script(Path('bin', name), '''echo "${0##*/} $*" >>/tmp/calls
case "${0##*/} $*" in
    'xboard-node -v'|'xbctl version') echo "${0##*/} local" ;;
    *) exit 93 ;;
esac''')


class Installer(unittest.TestCase):
    def setUp(self):
        require_sandbox()
        for d in (ROOT, LIB, BIN, Path('/etc/sing-box'), Path('/var/lib/singboard-node')):
            if d.exists():
                shutil.rmtree(d)
        BIN.mkdir()
        UNIT.unlink(missing_ok=True)
        Path('/root/.bashrc').unlink(missing_ok=True)
        CALLS.write_text('')

    def run_cli(self, *cmd, data='', success=True):
        result = subprocess.run(cmd, input=data, capture_output=True, timeout=20, text=True)
        output = result.stdout + result.stderr
        self.assertNotIn(TOKEN, output + CALLS.read_text())
        self.assertEqual(result.returncode == 0, success, output)
        return result.stdout

    def test_managed_commands(self):
        self.run_cli(*INSTALL, data=TOKEN)
        self.assertTrue((BIN / 'sb').is_symlink())
        status = self.run_cli('sb', 'panel', 'status')
        self.assertIn('machine_id=1', status)
        self.assertIn('https://panel.test:8443', status)
        self.assertIn('active', status)
        self.run_cli('singboard', 'panel', 'sync')
        self.assertIn('systemctl restart singboard-node.service', CALLS.read_text())
        self.run_cli('sb', 'panel', 'upgrade', success=False)
        self.run_cli('sb', 'panel', 'unbind', success=False)
        self.assertTrue(ENV.exists())
        self.run_cli('sb', 'panel', 'unbind', '--yes')
        self.assertIn('systemctl disable --now singboard-node.service', CALLS.read_text())
        self.assertFalse(ENV.exists() or CFG.exists())
        self.run_cli('sb', 'panel', 'sync', success=False)
        self.run_cli(*INSTALL, data=TOKEN)

    def test_logs(self):
        self.run_cli(*INSTALL, data=TOKEN)
        self.assertIn('record', self.run_cli('sb', 'panel', 'logs'))
        self.assertIn('journalctl -u singboard-node.service', CALLS.read_text())

    def test_tty_and_unit(self):
        master, slave = pty.openpty()
        try:
            with subprocess.Popen(INSTALL, stdin=slave, stdout=slave, stderr=slave) as proc:
                self.assertTrue(select.select([master], [], [], 8)[0])
                self.assertIn(b'Token', os.read(master, 4096))
                os.write(master, (TOKEN + '\n').encode())
                self.assertEqual(proc.wait(timeout=10), 0)
                self.assertNotIn(TOKEN.encode(), os.read(master, 4096))
        finally:
            os.close(master)
            os.close(slave)
        start = next(s.split('=', 1)[1] for s in UNIT.read_text().splitlines() if s.startswith('ExecStart='))
        script(LIB / 'xboard-node', '''echo "start $*" >>/tmp/calls
echo "joined: $SINGBOARD_MACHINE_TOKEN"; echo "$SINGBOARD_MACHINE_TOKEN" >&2
exit 7''')
        result = subprocess.run(shlex.split(start), env=dict(os.environ, SINGBOARD_MACHINE_TOKEN=TOKEN),
                                capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode, 7)
        self.assertNotIn(TOKEN, result.stdout + result.stderr + CALLS.read_text())
        self.assertIn('joined: [redacted]', result.stdout)
        self.assertIn('start -c ' + str(CFG), CALLS.read_text())

    def test_invalid(self):
        for argv, data in [(INSTALL + ['--token', 'not-accepted'], TOKEN), (INSTALL, ''),
                           (INSTALL, ' '), (INSTALL, 'bad value'), (INSTALL[:-1]+['0'], TOKEN),
                           (INSTALL[:4]+['http://test', '--machine-id', '1'], TOKEN),
                           (INSTALL[:4]+['https://user@test', '--machine-id', '1'], TOKEN),
                           (INSTALL[:4]+['https://test/?query', '--machine-id', '1'], TOKEN),
                           (INSTALL[:2] + INSTALL[3:], TOKEN)]:
            self.run_cli(*argv, data=data, success=False)
        self.assertFalse(ROOT.exists() or UNIT.exists() or Path('/etc/sing-box').exists())
        self.assertNotRegex(CALLS.read_text(), 'systemctl|wget|curl|timedatectl|apt-get')

    def test_missing_binary(self):
        missing = Path('bin/xbctl')
        missing.rename('bin/hidden')
        try:
            self.run_cli(*INSTALL, data=TOKEN, success=False)
            self.run_cli('bash', 'installer/package.sh', '/tmp/no.tar.gz', success=False)
            self.assertFalse(ROOT.exists() or UNIT.exists() or Path('/tmp/no.tar.gz').exists())
            self.assertNotRegex(CALLS.read_text(), 'systemctl|wget|curl')
        finally:
            Path('bin/hidden').rename(missing)

    def test_unrelated_service(self):
        UNIT.write_text('existing service')
        self.run_cli(*INSTALL, data=TOKEN, success=False)
        self.assertEqual(UNIT.read_text(), 'existing service')
        self.assertFalse(ROOT.exists())

    def test_failed_enable(self):
        mock = Path('/mock/systemctl')
        original = mock.read_text()
        try:
            script(mock, '[[ $1 != enable ]]')
            self.run_cli(*INSTALL, data=TOKEN, success=False)
            self.assertFalse(ENV.exists() or CFG.exists())
        finally:
            mock.write_text(original)
        self.run_cli(*INSTALL, data=TOKEN)
        self.run_cli(*INSTALL, data='other', success=False)
        self.assertIn(TOKEN, ENV.read_text())

    def test_nodes(self):
        cert = '/tmp/test.crt'
        key = '/tmp/test.key'
        Path('/tmp/cert.cnf').write_text('''[req]
distinguished_name=dn
[dn]
[ext]
subjectAltName=IP:127.0.0.1
basicConstraints=critical,CA:TRUE
''')
        subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
                        '-config', '/tmp/cert.cnf', '-subj', '/CN=localhost', '-extensions', 'ext',
                        '-keyout', key, '-out', cert], check=True, stderr=subprocess.DEVNULL)
        requests = []
        ready = threading.Event()

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                requests.append((self.path, json.loads(self.rfile.read(int(self.headers['content-length'])))))
                self.send_response(403 if len(requests) == 2 else 200)
                self.end_headers()
                if len(requests) == 1:
                    self.wfile.write(json.dumps({'nodes': [{'id': 8, 'type': 'anytls', 'name': 'east', 'token': TOKEN}]}).encode())
                elif len(requests) == 2:
                    self.wfile.write(TOKEN.encode())
                else:
                    self.wfile.write(b'{"nodes": [], "websocket": {"enabled": false}}')
                    if self.path.endswith('/handshake'):
                        ready.set()

            def log_message(self, *args):
                pass

        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(cert, key)
        with http.server.HTTPServer(('127.0.0.1', 0), Handler) as server:
            server.socket = ctx.wrap_socket(server.socket, server_side=True)
            t = threading.Thread(target=server.serve_forever, daemon=True)
            t.start()
            os.environ['SSL_CERT_FILE'] = cert
            try:
                address = 'https://127.0.0.1:%d' % server.server_port
                self.run_cli(*INSTALL[:4], address, '--machine-id', '42', data=TOKEN)
                nodes = self.run_cli('sb', 'panel', 'nodes')
                self.assertEqual(json.loads(nodes), [{'id': 8, 'type': 'anytls', 'name': 'east'}])
                self.assertEqual(requests, [('/api/v2/server/machine/nodes', {'machine_id': 42, 'token': TOKEN})])
                self.run_cli('sb', 'panel', 'nodes', success=False)
                if Path('/local-build').exists():
                    start = next(s.split('=', 1)[1] for s in UNIT.read_text().splitlines() if s.startswith('ExecStart='))
                    env = dict(os.environ, **dict([ENV.read_text().strip().split('=', 1)]))
                    proc = subprocess.Popen(shlex.split(start), env=env, cwd='/var/lib/singboard-node',
                                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, start_new_session=True)
                    try:
                        responded = ready.wait(8)
                    finally:
                        if proc.poll() is None:
                            os.killpg(proc.pid, signal.SIGTERM)
                        logs = proc.communicate(timeout=10)[0]
                    self.assertNotIn(TOKEN.encode(), logs)
                    self.assertTrue(responded, logs)
                    self.assertIn(b'machine 42: discovered 0 nodes', logs)
                    self.assertEqual(requests[2], requests[0])
            finally:
                del os.environ['SSL_CERT_FILE']
                server.shutdown()
                t.join()

    def test_existing_sb(self):
        old = BIN / 'sb'
        script(old, 'echo old')
        Path('/etc/sing-box/conf').mkdir(parents=True)
        conf = Path('/etc/sing-box/conf/old.json')
        conf.write_text('untouched')
        rc = Path('/root/.bashrc')
        rc.write_text('alias sb=/usr/local/bin/sing-box\n')
        self.run_cli(*INSTALL, data=TOKEN)
        self.assertTrue((BIN / 'singboard').is_file())
        self.assertEqual(self.run_cli('sb', 'status'), 'old\n')
        Path('/etc/sing-box/sh/src').mkdir(parents=True)
        script(Path('/etc/sing-box/sh/src/init.sh'), 'echo old')
        self.run_cli('singboard', 'update.sh', success=False)
        self.assertIn('active', self.run_cli('singboard', 'panel', 'status'))
        self.assertEqual(rc.read_text(), 'alias sb=/usr/local/bin/sing-box\n')
        self.assertEqual(list(conf.parent.iterdir()), [conf])
        self.assertEqual(conf.read_text(), 'untouched')
        self.assertNotIn('sing-box', CALLS.read_text())

    def test_legacy_preview(self):
        d = Path('/etc/sing-box/conf')
        d.mkdir(parents=True)
        legacy = d / (TOKEN.replace('/', '_') + '.json')
        legacy.write_text(json.dumps({'inbounds': [
            {'type': 'vless', 'listen_port': 443, 'users': [{'uuid': TOKEN}], 'tag': TOKEN,
             'tls': {'enabled': True, 'reality': {'enabled': True, 'private_key': TOKEN}}},
            {'type': 'anytls', 'listen_port': 8443, 'users': [{'name': TOKEN}], 'transport': {'path': TOKEN}},
            {'type': TOKEN, 'listen_port': 999},
        ]}))
        (d / 'broken.json').write_text('{invalid: ' + TOKEN)
        (d / 'link.json').symlink_to(legacy)
        saved = legacy.read_bytes()
        preview = self.run_cli('bash', 'installer/sing-box.sh', 'panel', 'export')
        self.assertEqual(json.loads(preview), {'nodes': [
            {'type': 'vless', 'listen_port': 443, 'tls': True, 'reality': True},
            {'type': 'anytls', 'listen_port': 8443, 'tls': False, 'reality': False},
        ], 'skipped': 3})
        self.assertEqual(CALLS.read_text(), '')
        self.assertFalse(ROOT.exists())
        self.run_cli(*INSTALL, data=TOKEN)
        self.assertEqual(preview, self.run_cli('sb', 'panel', 'export'))
        self.assertEqual(legacy.read_bytes(), saved)

    def test_machine_install(self):
        output = self.run_cli(*INSTALL, data=TOKEN + '\n')
        self.assertTrue(CFG.is_file(), output)
        cfg = json.loads(CFG.read_text())  # JSON is also YAML accepted by the Go config loader.
        self.assertEqual(cfg['panel'], {'url': 'https://panel.test:8443'})
        self.assertEqual(cfg['machine'], {'machine_id': 1, 'token_env': 'SINGBOARD_MACHINE_TOKEN'})
        self.assertNotIn('nodes', cfg)
        self.assertEqual(cfg['kernel'], {'type': 'singbox', 'config_dir': '/var/lib/singboard-node'})
        self.assertEqual(ENV.read_text(), 'SINGBOARD_MACHINE_TOKEN=' + TOKEN + '\n')
        for path, mode in [(ROOT, 0o700), (CFG, 0o600), (ENV, 0o600)]:
            self.assertEqual(path.stat().st_mode & 0o777, mode)
        self.assertNotIn(TOKEN, CFG.read_text() + UNIT.read_text())
        self.assertIn('EnvironmentFile=' + str(ENV), UNIT.read_text())
        self.assertIn('xboard-node -c ' + str(CFG), UNIT.read_text())
        self.assertIn('UMask=0077', UNIT.read_text())
        for name in ['xboard-node', 'xbctl']:
            self.assertEqual((LIB / name).read_bytes(), Path('bin', name).read_bytes())
        self.assertFalse(Path('/etc/sing-box').exists())
        self.assertFalse(Path('/root/.bashrc').exists())
        self.assertIn('systemctl enable --now singboard-node.service', CALLS.read_text())
        self.assertNotRegex(CALLS.read_text(), r'wget|curl|timedatectl|apt-get|sing-box|caddy|upgrade')

    def test_local_package(self):
        self.assertTrue(Path('installer/package.sh').exists(), 'no local bundle command')
        out = Path('/tmp/managed bundle.tar.gz')
        stray = Path('installer/src/credentials.env')
        stray.write_text('not for release')
        try:
            self.run_cli('bash', 'installer/package.sh', str(out))
            with tarfile.open(out) as tar:
                files = tar.getnames()
                self.assertTrue(all(m.isfile() or m.isdir() for m in tar.getmembers()))
                for name in ('bin/xbctl', 'bin/xboard-node', 'installer/install.sh', 'installer/src/core.sh',
                             'installer/src/panel.py', 'installer/src/singboard-node.service', 'installer/sing-box.sh'):
                    self.assertIn(name, files)
                    self.assertEqual(tar.extractfile(name).read(), Path(name).read_bytes())
                self.assertNotRegex(' '.join(files), r'credentials|\.git|__pycache__|\.tar\.gz')
                target = Path('/tmp/offline package')
                tar.extractall(target, filter='data')
            self.run_cli('bash', str(target / 'installer/install.sh'), *INSTALL[2:], data=TOKEN)
            self.assertIn('active', self.run_cli('sb', 'panel', 'status'))
            self.assertNotIn('wget', CALLS.read_text())
        finally:
            stray.unlink()

    def test_update_verifies_server(self):
        # Check the effective invocation, not just the name of the wrapper.
        self.run_cli('bash', '-c', 'source <(sed -n \'/^_wget() {/,/^}/p\' installer/src/init.sh); _wget https://update.test/', success=False)
        self.assertIn('https://update.test/', CALLS.read_text())
        self.assertNotIn('--no-check-certificate', CALLS.read_text())

    def test_standalone(self):
        # Use the locally installed core when available; otherwise test packaging with a stub.
        root = Path('/etc/sing-box')
        core = Path('/usr/bin/sing-box')
        if not core.is_file():
            core = Path('/tmp/sing-box')
            script(core, 'echo "sing-box version 1.14.0"')
        with tarfile.open('/tmp/core.tar.gz', 'w:gz', compresslevel=1) as tar:
            tar.add(core, arcname='local/sing-box')
        self.run_cli('bash', 'installer/install.sh', '--standalone', '-l', '-f', '/tmp/core.tar.gz')
        self.assertTrue((root / 'sh/src/init.sh').exists(), 'standalone scripts not installed')
        self.assertFalse((root / 'sh/bin').exists())
        self.assertFalse(ROOT.exists())
        self.assertNotIn('wget', CALLS.read_text())
        self.assertTrue(list((root / 'conf').glob('Hysteria2*.json')))
        if core.parent == Path('/usr/bin'):
            self.run_cli('sb', 'check', '-c', str(root / 'config.json'), '-C', str(root / 'conf'))
            self.run_cli('sb', 'add', 'anytls', '24443')
            self.assertIn('anytls://', self.run_cli('sb', 'url', '24443'))
            self.run_cli('sb', 'del', '24443')
            self.assertFalse((root / 'conf/AnyTLS-24443.json').exists())
        self.assertIn('panel', self.run_cli('sb', 'help'))
        self.assertIn('script', self.run_cli('sb', 'version'))
        for cmd in (['U'], ['update', 'sh'], ['update.sh'], ['reinstall']):
            self.run_cli('sb', *cmd, success=False)
        self.assertNotIn('wget', CALLS.read_text())
        before = {p: p.read_bytes() for p in root.rglob('*') if p.is_file()}
        self.run_cli(*INSTALL, data=TOKEN)
        self.assertIn('active', self.run_cli('sb', 'panel', 'status'))
        self.assertEqual(before, {p: p.read_bytes() for p in root.rglob('*') if p.is_file()})


if __name__ == '__main__':
    setup()
    unittest.main(verbosity=2)
