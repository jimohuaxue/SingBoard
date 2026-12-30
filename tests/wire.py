"""Real client(s) and an isolated local origin; configuration comes from the actual API."""
import http.server, json, os, secrets, socket, ssl, subprocess, sys, threading, time
from contextlib import contextmanager, ExitStack
from pathlib import Path

assert [i[1] for i in socket.if_nameindex()]==['lo']
assert socket.gethostbyname('origin.test')=='127.0.0.1'
loop='127.0.0.1'
stack=ExitStack()

def listening(port):
    try:
        with socket.create_connection((loop,port),.15): return True
    except OSError:return False

@contextmanager
def process(cmd,port):
    with open('private.log','ab') as logs:
        child=subprocess.Popen(cmd,stdout=logs,stderr=logs)
        try:
            end=time.monotonic()+20
            while not listening(port):
                if child.poll() is not None or time.monotonic()>end:
                    raise RuntimeError(f'{cmd[0]} did not listen on {port}')
                time.sleep(.1)
            yield child
        finally:
            child.terminate()
            try:child.wait(5)
            except subprocess.TimeoutExpired:child.kill();child.wait()

hits=[]
class Echo(http.server.BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def do_GET(self):
        hits.append(self.path)
        data=self.path.encode()+b'Z'*131072
        self.send_response(200);self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)

def run():
    port=int(os.environ['SINGBOARD_PORT'])
    stack.enter_context(process(['socat',f'TCP4-LISTEN:{port},bind={loop},fork,reuseaddr','UNIX-CONNECT:/bridge/p'],port))
    from accept import state, adm, api, info, sub, eventually, pw_field, base
    t=json.loads((state/'run.json').read_text());users=t['users'];ma=t['machine'];row=t['row']
    def update(**diff):adm('user/update',{'id':users[0]['id'],**diff})
    def meters():return [sum(int(v[k] or 0) for k in ('u','d')) for v in map(info,users)]
    def peers():return api('v2/server/user',query=ma)['users']
    def client_config(i):
        cfg=json.loads(sub(users[i]));return next(o for o in cfg['outbounds'] if o['tag']==row['name'])
    out=[client_config(i) for i in range(2)]
    subprocess.run(['openssl','req','-new','-x509','-nodes','-newkey','ec','-pkeyopt','ec_paramgen_curve:P-256',
                    '-subj','/CN=origin.test','-addext','subjectAltName=DNS:origin.test','-config','/dev/null',
                    '-keyout','key.pem','-out','cert.pem','-days','1'],check=True,capture_output=True)
    tls=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);tls.load_cert_chain('cert.pem','key.pem');tls.set_alpn_protocols(['h2','http/1.1'])
    for p in [15443,18081]:
        server=http.server.ThreadingHTTPServer((loop,p),Echo)
        if p==15443:server.socket=tls.wrap_socket(server.socket,server_side=True)
        threading.Thread(target=server.serve_forever,daemon=True).start()
        stack.callback(server.server_close);stack.callback(server.shutdown)
    if sys.argv[1]=='reference':
        c=api('v2/server/config',query=ma);s=c['tls_settings']
        inbound=dict(type=c['protocol'],listen=loop,listen_port=c['server_port'],padding_scheme=c['padding_scheme'],
            users=[{'name':str(i['id']),pw_field:i['uuid']} for i in peers()],
            tls=dict(enabled=True,server_name=s['server_name'],reality=dict(enabled=True,private_key=s['private_key'],short_id=[s['short_id']],
            handshake=dict(server=s['server_name'],server_port=int(s['server_port'])))))
        Path('ref.json').write_text(json.dumps({'inbounds':[inbound]}))
        cmd=['sing-box','run','-c','ref.json']
    else:
        cfg={'panel':{'url':base},'machine':{'machine_id':ma['machine_id'],'token':ma['token']},
             # Allow just the isolated echo fixture; keep the real node's private-address block.
             'kernel':{'type':'singbox','config_dir':'/work/data',
                       'custom_route':[{'ip_cidr':'127.0.0.1/32','port':18081,'outbound':'direct'}]},
             'node':{'push_interval':5,'pull_interval':4,'track_interval':1}}
        Path('node.yml').write_text(json.dumps(cfg));cmd=['/node','-c','node.yml']
    node=stack.enter_context(process(cmd,18443))
    def transfer(o,expect=True):
        # Start a new client each time: no pooled session can mask a revoked identity.
        local=dict(type='socks',listen=loop,listen_port=18082)
        Path('client.json').write_text(json.dumps({'inbounds':[local],'outbounds':[o]}))
        nonce='/'+secrets.token_hex(8);expected=nonce.encode()+b'Z'*131072
        with process(['sing-box','run','-c','client.json'],18082):
            r=subprocess.run(['curl','--socks5-hostname',loop+':18082','-fsS','--max-time','4','http://'+loop+':18081'+nonce],capture_output=True)
        if expect:
            assert r.returncode==0 and r.stdout==expected and hits.count(nonce)==1, 'echo transfer failed'
        else:assert r.returncode!=0 and nonce not in hits, 'unauthorized connection reached echo'
    totals=meters()
    transfer(out[0]);print('PASS: user A -> sing-box -> local REALITY -> unique HTTP payload')
    transfer({**out[0],pw_field:secrets.token_hex(16)},False)
    bad=json.loads(json.dumps(out[1]));bad['tls']['reality']['short_id']=secrets.token_hex(8);transfer(bad,False)
    print('PASS: invalid account credential and short ID never reached target')
    if sys.argv[1]=='reference':transfer(out[1]);print('PASS: upstream reference peer, user B');return
    eventually(lambda:meters()[0]>totals[0],30)
    after=meters();assert after[1]==totals[1], 'user B charged for user A'
    transfer(out[1]);eventually(lambda:meters()[1]>totals[1],30)
    print('PASS: separate panel counters increased:',[a-b for a,b in zip(meters(),totals)])
    saved=info(users[0]);original={'expired_at':saved['expired_at'],'transfer_enable':saved['transfer_enable']}
    for field,val in [('expired_at',int(time.time())-120),('transfer_enable',1)]:
        try:
            update(**{field:val});eventually(lambda:len(peers())==1)
            assert sub(users[0],expected=(403,))==403
            time.sleep(6);transfer(out[0],False);transfer(out[1]);print('PASS: revoked by',field,'only B can connect')
        finally:update(**original)
        eventually(lambda:len(peers())==2);time.sleep(6);transfer(out[0]);print('PASS: restored A without restart')
    alternatives=[o for o in json.loads(sub(users[1]))['outbounds'] if o['tag'].startswith(row['name']+'-')]
    assert len(alternatives)==9, 'run tests/matrix.py before the managed acceptance test'
    failures=[]
    for o in alternatives:
        label=o['type']+' '+str(o.get('transport',{}).get('type',''))
        try:
            transfer(o)
            print('PASS: managed echo',label)
        except AssertionError:
            failures.append(label)
            print('FAIL: managed echo',label)
    assert not failures, failures
    assert node.poll() is None

with stack:
    try:run()
    except Exception:
        import re
        text=Path('private.log').read_text(errors='ignore') if Path('private.log').exists() else ''
        lines=[x for x in text.splitlines() if re.search('error|fail|invalid|fatal|warn|panic',x,re.I)]
        for x in lines[-4:]:print(re.sub(r'[a-zA-Z0-9_-]{14,}|token=[^ &]+','[redacted]',x)[:245])
        raise
