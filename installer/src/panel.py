"""SingBoard machine-mode installer and local control commands (Python 3.8+)."""
import getpass
import http.client
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from urllib.parse import quote, urlsplit
import warnings

ROOT = Path('/etc/singboard-node')
CFG = ROOT / 'config.yml'
ENV = ROOT / 'credentials.env'
KEY = 'SINGBOARD_MACHINE_TOKEN'
STATE = Path('/var/lib/singboard-node')
LIB = Path('/usr/local/lib/singboard-node')
BIN = Path('/usr/local/bin')
UNIT = Path('/etc/systemd/system/singboard-node.service')
SRC = Path(__file__).resolve().parent
USAGE = '用法: bash installer/install.sh --managed --panel https://panel.example.com --machine-id 1'
HELP = '用法: sb panel {status|nodes|logs [-f]|sync|unbind --yes|export}'


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def install_args(args):
    require(len(args) == 4 and set(args[::2]) == {'--panel', '--machine-id'}, USAGE)
    opts = dict(zip(args[::2], args[1::2]))
    url = opts['--panel'].rstrip('/')
    machine = opts['--machine-id']
    require(re.fullmatch(r'[1-9][0-9]{0,18}', machine) and int(machine) < 2**63, '无效的机器 ID')
    require(re.fullmatch(r'https://[A-Za-z0-9.\[\]:-]+(?:/[A-Za-z0-9._~/-]*)?', url), '仅支持 HTTPS 面板地址')
    parts = urlsplit(url)
    require(parts.hostname and parts.port != 0 and not parts.netloc.endswith(':'), '面板地址无效')
    return url, int(machine)


def read_token():
    if sys.stdin.isatty():
        # Never fall back to getpass's echoing input on unsupported terminals.
        with warnings.catch_warnings():
            warnings.simplefilter('error', getpass.GetPassWarning)
            token = getpass.getpass('SingBoard 机器 Token: ')
    else:
        token = sys.stdin.readline(1026).rstrip('\r\n')
    # Single unquoted EnvironmentFile assignment; the panel issues alphanumeric tokens.
    require(re.fullmatch(r'[A-Za-z0-9._~+/=-]{1,1024}', token), '机器 Token 为空或格式错误')
    return token


def put(path, data, mode):
    # Write confidential contents only into a private file in the destination directory.
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
        try:
            if isinstance(data, Path):
                with data.open('rb') as source:
                    shutil.copyfileobj(source, f)
            else:
                f.write(data)
            f.flush()
            tmp.chmod(mode)
            tmp.replace(path)
        finally:
            if tmp.exists():
                tmp.unlink()


def install(args):
    url, machine = install_args(args)
    require(os.geteuid() == 0 and shutil.which('systemctl'), '托管模式需要 root 和 systemd')
    builds = SRC.parents[1] / 'bin'
    for name, flag in [('xboard-node', '-v'), ('xbctl', 'version')]:
        binary = builds / name
        require(not binary.is_symlink() and binary.is_file() and os.access(binary, os.X_OK),
                '缺少可执行的本地构建: bin/' + name)
        subprocess.run([binary, flag], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL, timeout=10, check=True)
    require(not os.path.lexists(ENV) and not os.path.lexists(CFG),
            '机器已绑定或配置已存在，请先检查 singboard panel status')
    unit = (SRC / UNIT.name).read_bytes()
    require(not os.path.lexists(UNIT) or (not UNIT.is_symlink() and UNIT.is_file()
            and UNIT.read_bytes() == unit), 'singboard-node.service 已被占用')
    for folder in (ROOT, STATE, LIB):
        require(not os.path.lexists(folder) or (not folder.is_symlink() and folder.is_dir()
                and folder.stat().st_uid == 0), '拒绝使用非 root 目录或符号链接')
    entry = BIN / 'singboard'
    wrapper = (SRC.parent / 'sing-box.sh').read_bytes()
    require(not os.path.lexists(entry) or (not entry.is_symlink() and entry.is_file()
            and entry.read_bytes() == wrapper), 'singboard 命令已被占用')
    token = read_token()
    BIN.mkdir(parents=True, exist_ok=True)
    LIB.parent.mkdir(parents=True, exist_ok=True)
    os.umask(0o077)
    for folder in (ROOT, STATE, LIB):
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        folder.chmod(0o700)
    for name in ('xboard-node', 'xbctl'):
        put(LIB / name, builds / name, 0o700)
    put(LIB / 'panel.py', Path(__file__).read_bytes(), 0o700)
    put(entry, wrapper, 0o755)
    if not os.path.lexists(BIN / 'sb') and not shutil.which('sb'):
        (BIN / 'sb').symlink_to(entry)
    put(UNIT, unit, 0o644)
    config = {'panel': {'url': url}, 'machine': {'machine_id': machine, 'token_env': KEY},
              'kernel': {'type': 'singbox', 'config_dir': str(STATE)}}
    subprocess.run(['systemctl', 'daemon-reload'], check=True)
    put(CFG, (json.dumps(config, indent=2) + '\n').encode(), 0o600)
    try:
        put(ENV, f'{KEY}={token}\n'.encode(), 0o600)
        subprocess.run(['systemctl', 'enable', '--now', UNIT.name], check=True)
    except (OSError, subprocess.SubprocessError, KeyboardInterrupt):
        ENV.unlink(missing_ok=True)
        CFG.unlink(missing_ok=True)
        subprocess.run(['systemctl', 'disable', '--now', UNIT.name], check=False)
        raise
    print('已请求启动 singboard-node.service。已有 sb 时请用 singboard panel status / logs 查看。')


def credential():
    key, _, token = ENV.read_text().rstrip('\n').partition('=')
    require(key == KEY and token, '本地凭据格式错误')
    return token


def list_nodes():
    cfg = json.loads(CFG.read_text())
    url = urlsplit(cfg['panel']['url'])
    require(url.scheme == 'https' and url.hostname, '需要 HTTPS 面板地址')
    token = credential()
    body = json.dumps({'machine_id': cfg['machine']['machine_id'], 'token': token})
    # Match GetMachineNodes in node/internal/panel/client.go: POST, not GET.
    conn = http.client.HTTPSConnection(url.hostname, url.port, timeout=15)
    try:
        conn.request('POST', url.path.rstrip('/') + '/api/v2/server/machine/nodes', body,
                     {'Content-Type': 'application/json', 'Accept': 'application/json'})
        response = conn.getresponse()
        require(response.status == 200, f'面板查询失败: HTTP {response.status}')
        rows = json.loads(response.read(4 * 1024 * 1024))['nodes']
    finally:
        conn.close()
    require(isinstance(rows, list), '面板节点数据格式错误')
    result = []
    for row in rows:
        require(isinstance(row['id'], int) and isinstance(row['name'], str)
                and isinstance(row['type'], str), '面板节点数据格式错误')
        result.append({k: row[k] for k in ('id', 'type', 'name')})
    print(json.dumps(result, ensure_ascii=False).replace(token, '[redacted]'))


def preview():
    # Allow only typed, non-identifying fields. Never include filenames, tags, users or errors.
    protocols = ('anytls', 'hysteria2', 'shadowsocks', 'trojan', 'tuic', 'vless', 'vmess', 'socks', 'direct')
    folder = Path('/etc/sing-box/conf')
    require(folder.is_dir() and not folder.is_symlink(), '未找到独立模式配置目录')
    rows, skipped = [], 0
    for path in sorted(folder.glob('*.json')):
        try:
            if path.is_symlink() or not path.is_file():
                skipped += 1
                continue
            inbounds = json.loads(path.read_bytes())['inbounds']
            if not isinstance(inbounds, list):
                skipped += 1
                continue
        except (OSError, ValueError, TypeError, KeyError, RecursionError):
            skipped += 1
            continue
        for item in inbounds:
            if not isinstance(item, dict) or item.get('type') not in protocols or \
                    type(item.get('listen_port')) is not int or not 1 <= item['listen_port'] <= 65535:
                skipped += 1
                continue
            tls = item.get('tls') if isinstance(item.get('tls'), dict) else {}
            reality = tls.get('reality') if isinstance(tls.get('reality'), dict) else {}
            rows.append({'type': item['type'], 'listen_port': item['listen_port'],
                         'tls': tls.get('enabled') is True, 'reality': reality.get('enabled') is True})
    print(json.dumps({'nodes': rows, 'skipped': skipped}, indent=2))


def panel(args):
    if args in ([], ['help'], ['--help']):
        print(HELP)
        return
    if args == ['export']:
        return preview()
    require(os.geteuid() == 0, '请使用 root 管理受管节点')
    require(CFG.is_file() and ENV.is_file(), '本机尚未绑定 SingBoard')
    if args == ['status']:
        config = json.loads(CFG.read_text())
        print('panel={} machine_id={}'.format(config['panel']['url'], config['machine']['machine_id']), flush=True)
        subprocess.run([LIB / 'xboard-node', '-v'], check=True)
        subprocess.run([LIB / 'xbctl', 'version'], check=True)
        sys.exit(subprocess.call(['systemctl', 'is-active', UNIT.name]))
    elif args == ['nodes']:
        list_nodes()
    elif args in (['logs'], ['logs', '-f']):
        cmd = ['journalctl', '-u', UNIT.name, '--no-pager', '-n', '100'] + args[1:]
        token = credential()
        with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT) as p:
            redact(p.stdout, token)
            sys.exit(p.wait())
    elif args == ['sync']:
        subprocess.run(['systemctl', 'restart', UNIT.name], check=True)
        print('已重启受管服务，等待重新发现节点。')
    elif args == ['unbind', '--yes']:
        subprocess.run(['systemctl', 'disable', '--now', UNIT.name], check=True)
        ENV.unlink()
        CFG.unlink()
        print('已停止本机托管并删除本地凭据；请在面板撤销或轮换令牌。')
    else:
        raise SystemExit(HELP)


def redact(stream, token):
    require(token, '缺少机器凭据')
    secrets = {token.encode(), quote(token, safe='').encode()}
    for line in stream:
        for secret in secrets:
            line = line.replace(secret, b'[redacted]')
        sys.stdout.buffer.write(line)
        sys.stdout.buffer.flush()


def main(args):
    if args[:1] == ['install']:
        install(args[1:])
    elif args[:1] == ['panel']:
        panel(args[1:])
    elif args == ['filter']:
        redact(sys.stdin.buffer, os.environ.get(KEY))
    else:
        raise SystemExit(USAGE)


if __name__ == '__main__':
    try:
        main(sys.argv[1:])
    except KeyboardInterrupt:
        sys.exit(130)
    except (OSError, ValueError, KeyError, TypeError, EOFError, getpass.GetPassWarning,
            http.client.HTTPException, subprocess.SubprocessError):
        # Neither subprocess errors, failed URLs nor input contents should be echoed.
        raise SystemExit('SingBoard 操作失败：检查参数、整包文件、权限和 systemd 状态。') from None
