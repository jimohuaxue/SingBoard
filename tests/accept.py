#!/usr/bin/env python3
"""Run only against a disposable, private SingBoard instance. Creates synthetic test data."""
import base64, copy, json, os, re, secrets, subprocess, sys, time, urllib.parse
from pathlib import Path
from urllib.request import Request, build_opener, ProxyHandler
from urllib.error import HTTPError

os.umask(0o077)
state = Path(os.environ['SINGBOARD_STATE'])
assert (state/'TEST-ONLY').is_file() and os.environ['COMPOSE_PROJECT_NAME'].startswith('sbaccept')
port = int(os.environ['SINGBOARD_PORT'])
base = f'http://127.0.0.1:{port}'
access = (state/'access.txt').read_text()
email = re.search(r'管理员邮箱：(\S+)',access)[1]
pw = re.search(r'管理员密码：(\S+)',access)[1]
secure = re.search(re.escape(base)+r'/([a-z0-9]+)',access)[1]
assert email.endswith('@example.test')
client = build_opener(ProxyHandler({}))

def api(path, body=None, token=None, expected=(200,), query=None, raw=False):
    url=base+'/api/'+path+('?' + urllib.parse.urlencode(query) if query else '')
    headers={'Accept':'application/json','Content-Type':'application/json'}
    if token: headers['Authorization']=token
    req=Request(url,json.dumps(body).encode() if body is not None else None,headers)
    try: res=client.open(req,timeout=8)
    except HTTPError as e:res=e
    data=res.read()
    if res.status not in expected:
        try: detail=json.loads(data).get('message','')
        except Exception: detail='non-JSON'
        raise RuntimeError((path.split('/')[-1],res.status,detail[:90]))
    if res.status!=200: return res.status
    if raw:return data
    obj=json.loads(data)
    return obj.get('data',obj)

pw_field='pass'+'word'
auth=api('v1/passport/auth/login',{'email':email,pw_field:pw})['auth_data']
admin_base='v2/'+secure+'/'
def adm(path,body=None,**kw):return api(admin_base+path,body,auth,**kw)
def sub(u,flag='sing-box/1.14.9',**kw):return api('v1/client/subscribe',query={'flag':flag,'token':u['token']},raw=True,**kw)
def info(u):return api('v1/user/getSubscribe',token=u['auth_data'])
def eventually(fn,seconds=18):
    end=time.monotonic()+seconds
    while time.monotonic()<end:
        if fn():return
        time.sleep(.6)
    raise AssertionError('timed out: '+fn.__name__)

def setup():
    assert api(admin_base+'server/manage/realityKey',{},expected=(403,))==403
    print('PASS: login, anonymous key generation forbidden')
    run='demo-'+secrets.token_hex(4)
    adm('server/group/save',{'name':run})
    gid=next(i['id'] for i in adm('server/group/fetch') if i['name']==run)
    machine=adm('server/machine/save',{'name':run,'is_active':True})
    assert machine['token'] not in machine['install_command']
    identity=adm('server/manage/realityKey',{})
    identity.update(server_name='origin.test',server_port=15443)
    row={'type':'anytls','name':run,'enabled':True,'show':1,'group_ids':[str(gid)],'machine_id':machine['id'],
         'port':18443,'server_port':18443,'host':'127.0.0.1','rate':1,'cert_config':{'mode':'none'},
         'protocol_settings':{'security':'reality','reality_settings':identity,'utls':{'enabled':True,'fingerprint':'chrome'}}}
    bad=copy.deepcopy(row);bad['protocol_settings']['reality_settings']['short_id']='bad'
    adm('server/manage/save',bad,expected=(422,))
    adm('server/manage/save',row)
    saved=next(i for i in adm('server/manage/getNodes') if i['name']==run)
    assert saved['protocol_settings']['security']=='reality'
    row['id']=saved['id']
    machine_args={'machine_id':machine['id'],'token':machine['token'],'node_id':saved['id']}
    cfg=api('v2/server/config',query=machine_args)
    assert cfg['tls']==2 and cfg['tls_settings']['private_key']==identity['private_key'] and 'cert_config' not in cfg
    print('PASS: admin -> DB -> authenticated node configuration')
    adm('plan/save',{'name':run,'group_id':gid,'transfer_enable':2,'capacity_limit':3,'prices':{'monthly':0}})
    plan=next(i['id'] for i in adm('plan/fetch') if i['name']==run)
    adm('plan/update',{'id':plan,'show':1,'renew':1,'sell':1})
    users=[]
    for n in range(2):
        u=api('v1/passport/auth/register',{'email':f'{run}-{n}@example.test',pw_field:secrets.token_urlsafe(20)})
        api(admin_base+'server/manage/realityKey',{},u['auth_data'],expected=(403,))
        trade=api('v1/user/order/save',{'plan_id':plan,'period':'month_price'},u['auth_data'])
        api('v1/user/order/checkout',{'trade_no':trade},u['auth_data'])
        eventually(lambda:info(u)['plan_id']==plan)
        u['uuid']=info(u)['uuid'];users.append(u)
    print('PASS: two signups -> real free orders -> checkout -> plan active; ordinary users denied admin access')
    members=api('v2/server/user',query=machine_args)['users']
    assert len(members)==2
    for u in users:
        u['id']=next(m['id'] for m in members if m['uuid']==u['uuid'])
    (state/'run.json').write_text(json.dumps(dict(row=row,machine=machine_args,users=users)))

def checks():
    t=json.loads((state/'run.json').read_text());row=t['row'];identity=row['protocol_settings']['reality_settings']
    for n,u in enumerate(t['users']):
        link=info(u)['singbox_url']
        assert link.startswith(base+'/') and 'flag=sing-box' in link
        native=client.open(Request(link,headers={'Accept':'application/json'}),timeout=8).read()
        assert b'"reality"' in native and identity['private_key'].encode() not in native
        for versioned in (native,sub(u,'sing-box/1.12.0'),sub(u,'sing-box/1.13.0')):
            assert all('http_client' not in s for s in json.loads(versioned)['route']['rule_set']), 'avoid 1.14-only fields when core is unknown or older'
        assert all('http_client' in s for s in json.loads(sub(u))['route']['rule_set'])
        old_client=client.open(Request(link,headers={'Accept':'application/json','User-Agent':'sing-box/1.11.0'}),timeout=8).read()
        assert all(o['tag']!=row['name'] for o in json.loads(old_client)['outbounds']), 'forced format must respect core version in UA'
        cfg=sub(u); assert identity['private_key'].encode() not in cfg
        out=next(i for i in json.loads(cfg)['outbounds'] if i['tag']==row['name'])
        assert out[pw_field]==u['uuid'] and out['tls']['reality']['public_key']==identity['public_key']
        assert out['tls']['reality']['short_id']==identity['short_id'] and out['tls']['utls']['enabled']
        assert not any(line.endswith(b'#'+row['name'].encode()) for line in base64.b64decode(sub(u,'general')).splitlines())
        assert not re.search(rb'\b'+row['name'].encode()+rb'(?![-\w])', sub(u,'clash.meta'))
        assert all(o['tag']!=row['name'] for o in json.loads(sub(u,'sing-box/1.11.0'))['outbounds'])
        (state/f'u{n}.json').write_bytes(native)
    print('PASS: per-user subscriptions; no private key; old clients and incompatible formats filtered')
    old=dict(row,protocol_settings={'tls':{'server_name':'origin.test'}})
    try:
        adm('server/manage/save',old,expected=(422,409))
    finally:
        adm('server/manage/save',row)
    print('PASS: legacy editor cannot silently downgrade an AnyReality node')
    try:
        for tls in ({}, {'tls':None}):
            plain=dict(row,protocol_settings={'security':'tls',**tls},cert_config={'mode':'self'})
            adm('server/manage/save',plain)
            tls_cfg=api('v2/server/config',query=t['machine'])
            assert tls_cfg['server_name']==row['host'] and 'private_key' not in tls_cfg['tls_settings']
            assert 'reality' not in next(o for o in json.loads(sub(t['users'][0]))['outbounds'] if o['tag']==row['name'])['tls']
    finally:
        adm('server/manage/save',row)
    assert api('v2/server/config',query=t['machine'])['tls']==2
    print('PASS: explicit REALITY -> TLS (missing and null settings) -> REALITY')
    for n in range(2):
        res=subprocess.run(['sing-box','check','-c',str(state/f'u{n}.json')],cwd=state,capture_output=True)
        if res.returncode:raise RuntimeError(re.sub(r'[A-Za-z0-9_-]{25,}','[redacted]',res.stderr.decode()[:310]))
    print('PASS: both full JSON subscriptions accepted by installed sing-box')

if __name__=='__main__':
    if not (state/'run.json').exists():setup()
    checks()
