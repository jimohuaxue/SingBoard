"""Disposable machine fixtures: check every subscription before exercising the managed core."""
from accept import state, sub, adm, api, json, subprocess

t=json.loads((state/'run.json').read_text());row=t['row']
prefix=row['name']+'-'
tls={'server_name':'origin.test','allow_insecure':True}  # local self-signed non-REALITY fixtures only
reality={**adm('server/manage/realityKey',{}),'server_name':'origin.test','server_port':15443}
transport=dict(network='ws',tls=1,tls_settings=tls,network_settings={'path':'/test'})
specs=[('hysteria',dict(version=2,tls=tls,bandwidth={'up':50,'down':50},obfs={'open':False}),True),
       ('tuic',dict(version=5,tls=tls,alpn=['h3']),True),
       ('vless',dict(network='tcp',tls=2,flow='xtls-rprx-vision',reality_settings=reality,utls={'enabled':True,'fingerprint':'chrome'}),False),
       ('shadowsocks',dict(cipher='2022-blake3-aes-128-gcm'),False),
       ('trojan',dict(network='tcp',tls=1,tls_settings=tls),True),
       ('vmess',transport,True), ('vless',transport,True),
       ('anytls',dict(tls=tls,security='tls'),True), ('vmess',dict(network='tcp',tls=0),False)]
existing={e['name']:e['id'] for e in adm('server/manage/getNodes')}
names=[]
for i,(kind,settings,cert) in enumerate(specs,1):
    name=prefix+str(i)+'-'+kind;names.append(name)
    spec={**row,'name':name,'type':kind,'port':18443+i,'server_port':18443+i,'protocol_settings':settings,
          'cert_config':{'mode':'self' if cert else 'none','domain':'origin.test'}}
    spec.pop('id');
    if name in existing:spec['id']=existing[name]
    adm('server/manage/save',spec)
all_nodes=adm('server/manage/getNodes')
for name in names:
    node=next(i for i in all_nodes if i['name']==name)
    cfg=api('v2/server/config',query={**t['machine'],'node_id':node['id']})
    assert cfg['protocol']==node['type']
for u in t['users']:
    raw=sub(u);cfg=json.loads(raw)
    assert set(names)<={o['tag'] for o in cfg['outbounds']}
    assert reality['private_key'].encode() not in raw
    r=subprocess.run(['sing-box','check','-c','stdin'],input=raw,capture_output=True)
    if r.returncode:raise RuntimeError(r.stderr.decode()[:240])
print('PASS: both users, server configs + full sing-box subscriptions:',len(names)+1,'nodes')
