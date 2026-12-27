const assert=require('node:assert/strict'),fs=require('node:fs');
const res='root/www/luci-static/resources/';
const source=fs.readFileSync(res+'view/podkop-route-log.js','utf8');
const {serviceIndex,classify,serviceKeys}=new Function('rpc',source.split('return view.extend(')[0]+'return {serviceIndex,classify,serviceKeys}')({declare:()=>null});
const db=serviceIndex(JSON.parse(fs.readFileSync(res+'route-log-services-v1.json','utf8')));
const cases={
    'r1---test.googlevideo.com':'YouTube','youtubei.googleapis.com':'YouTube',
    'music.youtube.com':'YouTube Music','youtube.com.evil.example':'Неизвестный сервис',
    'FAKEyoutube.com':'Неизвестный сервис','www.google.com.hk.':'Google',
    'GeMiNi.GOOGLE.com.':'Google Gemini','generativelanguage.googleapis.com':'Google Gemini',
    'fake.generativelanguage.googleapis.com':'Google APIs','wallet.google.com':'Google Wallet',
    'one.google.com':'Google One','update.googleapis.com':'Google Updates','i.ytimg.com':'YouTube',
    'web.whatsapp.com':'WhatsApp','i.instagram.com':'Instagram','www.facebook.com':'Facebook',
    'cdn.cloudflare.example':'Неизвестный сервис','edge.cloudfront.net':'Amazon CloudFront',
    'store.steampowered.com':'Steam','ea.com':'EA','launcher.rockstargames.com':'Rockstar Games',
    'api.nvidia.com':'NVIDIA','foo.chatgpt.com':'ChatGPT','www.twitch.tv':'Twitch',
    '198.18.1.1':'Без домена','2001:db8::1':'Без домена','':'Без домена',
    's3.amazonaws.com':'AWS','foo.cdn2cdn.com':'Несколько сервисов','fonts.gstatic.com':'Google Fonts'
};
for(const [host,expected] of Object.entries(cases)) assert.equal(classify(host,db).name,expected,host);
assert.equal(classify('apple.com',null).status,'missing');
assert.equal(classify('d.cloudfront.net',db).status,'shared');
assert(serviceKeys(classify('i.ytimg.com',db)).includes('f:Google'));
assert(serviceKeys(classify('i.instagram.com',db)).includes('f:Meta'));
assert.equal(classify('news.yandex.ru',db).family,'Яндекс');
console.log('PASS '+Object.keys(cases).length+' hostnames, families, shared domains, label boundaries, exact rules, missing DB');
