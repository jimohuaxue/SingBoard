// Use only the local, disposable instance. No intercepted API responses or external calls.
const {chromium}=require('playwright-core');
const fs=require('node:fs'), assert=require('node:assert/strict'), crypto=require('node:crypto');
const dir=process.env.SINGBOARD_STATE;
assert(fs.existsSync(dir+'/TEST-ONLY') && process.env.COMPOSE_PROJECT_NAME.startsWith('sbaccept'));
const url='http://127.0.0.1:'+Number(process.env.SINGBOARD_PORT);
const access=fs.readFileSync(dir+'/access.txt','utf8');
const entry=access.match(/http:\/\/127\.0\.0\.1:\d+\/[a-z0-9]+/)[0];
assert.equal(new URL(entry).origin,url);
const demo=JSON.parse(fs.readFileSync(dir+'/run.json')).row;
const name='editor-'+crypto.randomBytes(5).toString('hex');
const endpoint=url+'/api/v2'+new URL(entry).pathname+'/server/manage/';
(async()=>{
  const resp=await fetch(url+'/api/v1/passport/auth/login',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify({email:access.match(/管理员邮箱：(\S+)/)[1],['pass'+'word']:access.match(/管理员密码：(\S+)/)[1]})});
  assert.equal(resp.status,200);
  const auth=(await resp.json()).data.auth_data;
  const headers={Authorization:auth,Accept:'application/json','Content-Type':'application/json'};
  async function saved(){
    const res=await fetch(endpoint+'getNodes',{headers,redirect:'error'});
    return (await res.json()).data.find(n=>n.name===name);
  }
  const browser=await chromium.launch({executablePath:process.env.SINGBOARD_CHROME,headless:true});
  try {
    const page=await browser.newPage({locale:'zh-CN'});
    page.setDefaultTimeout(7000);
    await page.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort());
    await page.addInitScript(data=>{localStorage.setItem('XBOARD_ACCESS_TOKEN',JSON.stringify({value:data,expire:Date.now()+120000,time:Date.now()}));localStorage.setItem('i18nextLng','zh-CN');},auth);
    await page.goto(entry+'#/server/manage');
    await page.locator('#content #singboard-open').click();
    const modal=page.locator('#singboard');
    await modal.locator('.sb-machines').click();
    await modal.locator('.sb-command').first().click();
    const cmd=await modal.locator('.sb-output code').first().textContent();
    assert(cmd.includes('--managed') && !cmd.includes('--token'));
    if (cmd.includes('http://127.0.0.1')) assert((await modal.locator('.sb-output:not([hidden])').textContent()).includes('HTTPS'), 'warn about unusable local binding address');
    await modal.locator('.sb-nodes').click();
    await modal.locator('.sb-add').click();
    const input=k=>modal.locator(`[name="${k}"]`);
    await input('name').fill(name);await input('host').fill('127.0.0.1');
    await input('port').fill('20101');await input('server_port').fill('20101');
    await input('machine_id').selectOption(String(demo.machine_id));
    await input('enabled').uncheck();
    await modal.locator('[name=group_ids][value="'+demo.group_ids[0]+'"]').check();
    await modal.locator('[name=security][value=reality]').check();
    await input('server_name').fill('origin.test');
    await page.screenshot({path:dir+'/editor.png'});
    await modal.locator('.sb-generate').click();
    await page.waitForFunction(()=>document.querySelector('#singboard [name=public_key]')?.value.length===43);
    const key=await input('public_key').inputValue();
    await modal.locator('button[type=submit]').click();
    await modal.locator('.sb-edit').first().waitFor();
    const row=await saved();
    assert(row && row.protocol_settings.security==='reality' && row.protocol_settings.reality_settings.public_key===key);
    assert(row.enabled===false && row.show===false);
    await modal.locator('tr').filter({hasText:name}).locator('.sb-edit').click();
    await input('rate').fill('1.25');
    await modal.locator('button[type=submit]').click();
    await modal.locator('.sb-edit').first().waitFor();
    const updated=await saved();
    assert(Number(updated.rate)===1.25 && updated.protocol_settings.reality_settings.public_key===key);
    console.log('PASS: real admin dist + Laravel -> machine command, generate keys, create and edit AnyReality');
  } finally {
    await browser.close();
    const record=await saved();
    if (record) {await fetch(endpoint+'drop',{headers,redirect:'error',method:'POST',body:JSON.stringify({id:record.id})});assert(!await saved());}
  }
})().catch(e=>{console.error(e.name,e.message.replace(/[a-zA-Z0-9_-]{24,}/g,'[redacted]').slice(0,175));process.exitCode=1;});
