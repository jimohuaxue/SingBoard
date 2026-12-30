const {chromium}=require('playwright-core');
const fs=require('node:fs'), assert=require('node:assert/strict');
const dir=process.env.SINGBOARD_STATE;
const url='http://127.0.0.1:'+Number(process.env.SINGBOARD_PORT);
assert(fs.existsSync(dir+'/TEST-ONLY'));
const user=JSON.parse(fs.readFileSync(dir+'/run.json')).users[0];
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.SINGBOARD_CHROME,headless:true});
 try {
  const c=await browser.newContext({locale:'zh-CN',permissions:['clipboard-read','clipboard-write']});
  const page=await c.newPage();
  await page.route('**/*',route=>new URL(route.request().url()).origin===url?route.continue():route.abort());
  await page.addInitScript(data=>localStorage.setItem('VUE_NAIVE_ACCESS_TOKEN', JSON.stringify({value:data,expire:Date.now()+120000,time:Date.now()})),user.auth_data);
  await page.goto(url+'/#/dashboard');
  await page.waitForLoadState('networkidle');
  console.log('user route:',new URL(page.url()).hash.split('?')[0]);
  console.log('subscription card:',await page.locator('.n-card .n-card-header').first().count());
  await page.screenshot({path:dir+'/user.png'});
  let button=page.getByRole('button',{name:'复制 sing-box 订阅'});
  assert.equal(await button.count(),1);
  await button.click();
  await page.getByRole('button',{name:'已复制'}).waitFor({timeout:3500});
  let link=await page.evaluate(()=>navigator.clipboard.readText());
  assert.equal(new URL(link).searchParams.get('flag'),'sing-box');
  assert.equal(new URL(link).origin,url);
  const cfg=await (await fetch(link)).json();
  assert(cfg.outbounds.some(x=>x.type==='anytls' && x.tls?.reality?.enabled));
  console.log('PASS: dashboard copies live AnyReality subscription');
  await page.setViewportSize({width:390,height:844});
  await button.waitFor({state:'visible',timeout:4000});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:dir+'/mobile.png'});
 }finally{await browser.close();}
})().catch(e=>{console.error(e.name,e.message.slice(0,155));process.exitCode=1;});
