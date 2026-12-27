const assert=require('node:assert/strict'),fs=require('node:fs'),{chromium}=require('playwright');
const files='root/www/luci-static/resources/';
(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROME || undefined,args:['--disable-gpu']});
 try{
 const p=await b.newPage({viewport:{width:1030,height:850}});
 p.setDefaultTimeout(2500);
 const errors=[];
 p.on('pageerror',e=>errors.push(String(e)));
 await p.route('http://router/**',r=>r.request().url().endsWith('route-log-services-v1.json')?
 r.fulfill({contentType:'application/json',body:fs.readFileSync(files+'route-log-services-v1.json','utf8')}):
 r.request().url().includes('.css')?
 r.fulfill({contentType:'text/css',body:fs.readFileSync(files+'podkop-route-log.css','utf8')}):
 r.fulfill({contentType:'text/html',body:'<meta charset=utf-8><style>body{background:#0b141f}</style><main></main>'}));
 await p.goto('http://router/');
 await p.evaluate(code=>{
 const base={name:'Phone',src:'192.168.10.8',net:'tcp',sp:34567,dp:443,host:'r2---sn-a5.googlevideo.com',ip:'',via:'podkop',route:'vpn',kind:'VLESS',out:'Node 🇸🇬 Singapore',chain:'Media → Node 🇸🇬 Singapore',rule:'inbound=tproxy-in => route(Media)',up:16042,down:1954000};
 window.sample={api:'ok',ct:true,wan:true,rows:[
 {...base,id:'a'},{...base,id:'b',ip:'203.0.113.12',host:'gemini.google.com',route:'direct',out:'direct-out',kind:'Direct',chain:'direct-out'},
 {id:'c',name:'Desktop',src:'192.168.10.9',ip:'203.0.113.7',net:'udp',dp:443,via:'ct',out:'wan',route:'wan',down:4096,up:256},
 {id:'d',name:'TV',src:'192.168.10.10',ip:'203.0.113.9',net:'tcp',dp:443,via:'ct',out:'',route:'other'}]};
 window.actions=[];window.dnsState='off';window.writeOK=true;
 const api={declare:({method})=>async()=>{
   if(method==='dns')return {state:window.dnsState,logOK:true,events:window.dnsState==='temporary'?[{time:'12:00:00',rr:'AAAA',host:'web.whatsapp.com',src:base.src}]:[]};
   if(method==='snapshot')return window.sample;
   window.actions.push(method);window.dnsState=method==='dns_on'?'temporary':'off';
   return {ok:true,state:window.dnsState};
 }};
 const v=new Function('view','rpc','poll','L',code)({extend:x=>x},api,{add:f=>window.tick=f},{resource:path=>'/'+path,hasViewPermission:()=>window.writeOK});
 document.querySelector('main').append(v.render());
 },fs.readFileSync(files+'view/podkop-route-log.js','utf8'));
 const click=s=>p.locator(s).first().click(), rows=()=>p.locator('.prl-row').count(), body=()=>p.locator('body').innerText();
 await p.waitForSelector('.prl-row');assert.equal(await rows(),4);
 await p.waitForSelector('.prl-service:enabled');
 assert.equal(await p.locator('.prl-tag').first().textContent(),'YouTube');
 await click('.prl-row');assert.match(await body(),/Media → Node/);
 if(process.env.SHOTS)await p.screenshot({path:process.env.SHOTS+'/desktop.png',fullPage:true});
 await p.setViewportSize({width:375,height:815});
 assert(await p.evaluate(()=>document.documentElement.scrollWidth<=375));
 if(process.env.SHOTS)await p.screenshot({path:process.env.SHOTS+'/mobile.png',fullPage:true});
 const directCount=()=>p.locator('.prl-card.direct strong').textContent();
 assert.equal(await directCount(),'2');
 await click('.prl-card.direct');assert.equal(await rows(),2);
 await click('[data-origin=wan]');assert.equal(await rows(),1);
 assert.match(await p.locator('.prl-bytes').innerText(),/4 КБ/);
 await click('[data-origin=direct]');assert.equal(await rows(),1);
 assert.match(await body(),/direct-out/);
 await click('.prl-clear');await p.locator('.prl-client').selectOption('192.168.10.9');
 assert.equal(await directCount(),'1');assert.match(await p.locator('.prl-card.direct').innerText(),/Podkop 0 · WAN 1/);
 await click('.prl-card.direct');assert.equal(await rows(),1);
 assert.match(await p.locator('.prl-row').innerText(),/WAN · NAT/);
 if(process.env.SHOTS)await p.screenshot({path:process.env.SHOTS+'/wan.png',fullPage:true});
 await click('.prl-clear');
 await p.locator('.prl-service').selectOption('f:Google');assert.equal(await rows(),2);
 await p.locator('.prl-service').selectOption('s:YouTube');assert.equal(await rows(),1);
 await click('.prl-row');assert.match(await body(),/Домен · googlevideo.com/);
 await p.evaluate(()=>tick());assert.equal(await rows(),1);
 await click('.prl-quick button[aria-pressed=true]');assert.equal(await rows(),4);
 await p.locator('input').fill('gemini');assert.equal(await rows(),1);
 await click('.prl-clear');await p.locator('.prl-service').selectOption('s:Без домена');assert.equal(await rows(),2);
 await p.locator('.prl-net').selectOption('udp');assert.equal(await rows(),1);
 await click('.prl-clear');
 await click('.prl-card.vpn');assert.equal(await rows(),1);
 await click('.prl-clear');await p.locator('.prl-client').selectOption('192.168.10.8');assert.equal(await rows(),2);
 await p.locator('input').fill('203.0.113.12');assert.equal(await rows(),1);
 const download=p.waitForEvent('download');await click('.prl-export');
 const csv=fs.readFileSync(await (await download).path(),'utf8');
 assert(csv.includes('direct-out')&&csv.includes('Google Gemini')&&!csv.includes('Singapore'));
 await click('.prl-clear');await click('.prl-pause');
 await p.evaluate(async()=>{window.sample.rows=[];await tick();});assert.equal(await rows(),4);
 await click('.prl-pause');assert.equal(await rows(),0);
 await click('[data-tab=log]');assert.equal(await rows(),4);
 await click('.prl-card.direct');assert.equal(await rows(),2);await click('[data-origin=wan]');assert.equal(await rows(),1);await click('.prl-clear');
 await p.locator('.prl-service').selectOption('f:Google');assert.equal(await rows(),2);await click('.prl-clear');await click('.prl-forget');assert.equal(await rows(),0);
 await click('[data-tab=dns]');assert.equal(await rows(),0);
 await p.waitForSelector('.prl-dns-panel button');assert.match(await body(),/Включить до перезагрузки/);
 if(process.env.SHOTS)await p.screenshot({path:process.env.SHOTS+'/dns.png',fullPage:true});
 p.once('dialog',d=>d.dismiss());await click('.prl-dns-panel button');
 assert.deepEqual(await p.evaluate(()=>window.actions),[]);
 p.once('dialog',d=>d.accept());await click('.prl-dns-panel button');
 await p.waitForSelector('.prl-dns .prl-row');assert.equal(await rows(),1);assert.match(await body(),/web.whatsapp.com/);
 await p.locator('.prl-service').selectOption('f:Meta');assert.equal(await rows(),1);
 assert.equal(await p.locator('.prl-tag').textContent(),'WhatsApp');await click('.prl-clear');
 p.once('dialog',d=>d.accept());await click('.prl-dns-panel button');
 assert.deepEqual(await p.evaluate(()=>window.actions),['dns_on','dns_off']);
 await p.evaluate(async()=>{window.writeOK=false;await tick()});assert.equal(await p.locator('.prl-dns-panel button').isVisible(),false);
 await p.evaluate(()=>{window.sample.api='401';window.sample.rows=[{id:'a',route:'other',src:'<img src=x>',host:'=cmd'}]});
 await click('[data-tab=now]');assert.match(await body(),/отклонил ключ/);assert.equal(await p.locator('img').count(),0);
 assert.deepEqual(errors,[]);
 console.log('PASS desktop/mobile, drill-down, filters, CSV, pause/history, DNS, authentication error, safe rendering');
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exit(1)});
