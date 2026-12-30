// Scope: disposable test fixture only. No credentials, request URLs or event bodies in logs.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const {setTimeout: delay} = require('node:timers/promises');
const root = process.env.SINGBOARD_STATE;
assert(fs.existsSync(root+'/TEST-ONLY') && process.env.COMPOSE_PROJECT_NAME.startsWith('sbaccept'));
const url = 'http://127.0.0.1:'+Number(process.env.SINGBOARD_PORT);
const access=fs.readFileSync(root+'/access.txt','utf8');
assert(access.includes(url+'/'));
const prefix='/api/v2/'+access.match(/http:\/\/127\.0\.0\.1:\d+\/([a-z0-9]+)/)[1]+'/server/';
const {row,machine} = JSON.parse(fs.readFileSync(root+'/run.json'));
let session;
async function post(path,body){
  const headers={'Content-Type':'application/json',Accept:'application/json'};
  if(session) headers.Authorization=session;
  const r=await fetch(url+path,{method:'POST',headers,redirect:'error',body:JSON.stringify(body)});
  if(!r.ok)throw new Error('unexpected '+path.split('/').pop()+' status '+r.status);
  return (await r.json()).data;
}
async function until(predicate,description){
  for(let i=0;i<100;i++){if(predicate())return;await delay(60);}
  throw new Error('timeout: '+description);
}
function connect(id,token){
  const events=[];
  const ws=new WebSocket(url.replace('http:','ws:')+'/ws?'+new URLSearchParams({machine_id:id,token}));
  ws.onmessage=event=>events.push(JSON.parse(event.data));
  ws.onerror=()=>{};
  return {ws,events};
}
(async()=>{
  session=(await post('/api/v1/passport/auth/login',{email:access.match(/管理员邮箱：(\S+)/)[1],['pass'+'word']:access.match(/管理员密码：(\S+)/)[1]})).auth_data;
  const to=await post(prefix+'machine/save',{name:'temporary owner',is_active:true});
  const old=connect(machine.machine_id,machine.token), next=connect(to.id,to.token);
  try {
    await until(()=>old.events.some(x=>x.event==='sync.config' && x.data.node_id===row.id) && next.events.some(x=>x.event==='auth.success'),'both real sockets authenticated');
    const keys=await post(prefix+'manage/realityKey',{});
    const moved=structuredClone(row); moved.machine_id=to.id;
    Object.assign(moved.protocol_settings.reality_settings,keys);
    await post(prefix+'manage/save',moved);
    await until(()=>next.events.some(x=>x.event==='sync.nodes' && x.data.nodes.some(n=>n.id===row.id)),'new machine notified');
    await delay(250);
    assert.ok(!JSON.stringify(old.events).includes(keys.private_key),'old connection saw the replacement key');
    const get=async(id,token)=>fetch(url+'/api/v2/server/config?'+new URLSearchParams({machine_id:id,token,node_id:row.id}),{redirect:'error',headers:{Accept:'application/json'}});
    assert.ok(!(await get(machine.machine_id,machine.token)).ok,'old machine still allowed via REST');
    const cfg=await (await get(to.id,to.token)).json();
    assert.ok(cfg.tls_settings.private_key===keys.private_key,'new owner missing configuration');
    console.log('PASS: reassign + rotate, real WebSockets and REST restricted to new machine');
  }finally{
    old.ws.close();next.ws.close();
    await post(prefix+'manage/save',row);
    await post(prefix+'machine/drop',{id:to.id});
  }
})().catch(e=>{console.error('machine migration:',e.message.replace(/[a-zA-Z0-9_-]{20,}/g,'[redacted]').slice(0,140));process.exitCode=1;});
