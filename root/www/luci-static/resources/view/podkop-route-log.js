'use strict';
'require view';
'require rpc';
'require poll';

const snapshot = rpc.declare({object:'podkop.route_log', method:'snapshot', reject:true});
const dns = rpc.declare({object:'podkop.route_log', method:'dns', reject:true});
const startDNS = rpc.declare({object:'podkop.route_log',method:'dns_on',reject:true});
const stopDNS = rpc.declare({object:'podkop.route_log',method:'dns_off',reject:true});
const dnsStates={
    off:'dnsmasq работает. Запись DNS-запросов в основной конфигурации выключена.',
    temporary:'Запись запросов включена до перезагрузки роутера или ручного отключения.',
    external:'Запись запросов уже настроена вне Route Log.',
    stopped:'У службы dnsmasq нет запущенных экземпляров.',
    disabled:'В dnsmasq выключена обработка DNS (порт 0).',
    multiple:'Работают несколько экземпляров dnsmasq. Настройте запись для нужного экземпляра отдельно.',
    custom:'Нестандартная конфигурация dnsmasq. Доступно чтение системного журнала.',
    file:'dnsmasq пишет в отдельный журнал. Route Log читает только системный журнал OpenWrt.',
    unavailable:'Не удалось определить состояние dnsmasq через procd.'
};
const dnsErrors={
    busy:'Настройка уже выполняется. Обновите страницу через несколько секунд.',
    file:'Не удалось изменить файл Route Log в памяти роутера.',
    config:'dnsmasq отклонил конфигурацию. Перезапуск отменён.',
    changed:'Состояние dnsmasq изменилось. Обновите данные.',
    rollback:'Не удалось применить изменение. Выполнено восстановление прежней настройки.',
    restart:'Не удалось подтвердить запуск dnsmasq. Проверьте службу и logread -e dnsmasq через SSH.'
};
const labels = {all:'Все', vpn:'VPN / прокси', direct:'Напрямую', wan:'WAN · NAT', other:'Не определён', blocked:'Блокировка'};
const hints = {
    vpn:'Тип конечного выхода получен из Podkop. Передача данных не гарантирует, что сайт открылся.',
    direct:'Podkop выбрал direct-out. Дальнейший путь зависит от маршрутизации OpenWrt.',
    wan:'Обратный адрес NAT совпал с адресом WAN. Это косвенный признак выхода через провайдера.',
    other:'Недостаточно данных для определения маршрута. Имя сервера и DNS сами по себе маршрут не подтверждают.',
    blocked:'Podkop указал блокирующий выход.'
};
// The top-level direct filter is inclusive. Keep row-level evidence and
// exports distinct: NAT alone cannot confirm the route beyond the WAN.
function routeGroup(r) {
    return r.route==='wan' ? 'direct' : r.route;
}
function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
}
function bytes(n) {
    if (n == null) return '—';
    let i = 0;
    while (n >= 1024 && i<4) { n/=1024; i++; }
    return n.toLocaleString('ru-RU',{maximumFractionDigits:1})+' '+['Б','КБ','МБ','ГБ','ТБ'][i];
}
function clock(ms) { return new Date(ms).toLocaleTimeString('ru-RU'); }
function csvCell(value) {
    let v = String(value == null ? '' : value).replace(/[\r\n\t]/g,' ');
    if (/^\s*[=+@-]/.test(v)) v="'"+v;
    return '"'+v.replace(/"/g,'""')+'"';
}
function exportRows(fields, data) {
    const content = [fields,...data].map(line=>line.map(csvCell).join(';')).join('\r\n');
    const a=el('a');
    a.href=URL.createObjectURL(new Blob(['\ufeff',content],{type:'text/csv;charset=utf-8'}));
    a.download='route-log-'+Date.now()+'.csv';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
// Look up only the hostname actually reported for the connection or DNS query.
// A route name, a shared IP or a list of possible rules is not service evidence.
function serviceIndex(data) {
    const rules=new Map(), families=new Map(Object.entries(data.families)), shared=new Set(data.shared);
    for(const [service,words] of Object.entries(data.services)) {
        for(const word of words.split(' ')) {
            const old=rules.get(word);
            rules.set(word,old ? old.concat(service) : [service]);
        }
    }
    if(!rules.size) throw Error('Empty service index');
    return {rules,families,shared};
}
function classify(host, index) {
    const raw=String(host||'').trim().toLowerCase().replace(/\.$/,'');
    if(!raw || raw.includes(':') || /^[0-9.]+$/.test(raw))
        return {name:'Без домена',status:'ip'};
    if(!index) return {name:'Нет справочника',status:'missing'};
    if(!/^[a-z0-9_-]+(?:\.[a-z0-9_-]+)+$/.test(raw) || raw.length>253)
        return {name:'Неизвестный сервис',status:'unknown'};
    let key='='+raw;
    if(!index.rules.has(key)) {
        key=raw;
        while(!index.rules.has(key)) {
            const dot=key.indexOf('.');
            if(dot===-1) return {name:'Неизвестный сервис',status:'unknown'};
            key=key.slice(dot+1);
        }
    }
    const names=index.rules.get(key), name=names[0];
    const matched=(key.startsWith('=')?'Точно · '+raw:'Домен · '+key);
    if(names.length>1) return {name:'Несколько сервисов',status:'multiple',candidates:names.join(', '),matched};
    return {name,matched,family:index.families.get(name)||'',status:index.shared.has(name)?'shared':'known'};
}
function serviceKeys(s) {
    const keys=['s:'+s.name];
    if(s.family) keys.push('f:'+s.family);
    if(s.status==='shared') keys.push('shared');
    return keys;
}
function serviceTitle(key) {
    if(key==='shared') return 'Общая инфраструктура';
    return (key.startsWith('f:')?'Все · ':'')+key.slice(2);
}
function serviceFilter(select, quick, rows, choose) {
    const counts=new Map();
    for(const r of rows) for(const k of serviceKeys(r.service)) counts.set(k,(counts.get(k)||0)+1);
    const selected=select.value;
    if(selected && !counts.has(selected)) counts.set(selected,0);
    const options=[new Option('Все сервисы','')], list=[...counts.keys()].sort((a,b)=>a.localeCompare(b,'ru'));
    for(const [prefix,label] of [['f:','Экосистемы'],['shared','Тип домена'],['s:','Сервисы']]) {
        const group=el('optgroup');
        group.label=label;
        for(const k of list.filter(k=>k.startsWith(prefix))) group.append(new Option(serviceTitle(k)+' · '+counts.get(k),k));
        if(group.children.length) options.push(group);
    }
    // Keep an open select usable while the next snapshot arrives.
    if(document.activeElement!==select || !select.options.length) {
        select.replaceChildren(...options);
        select.value=selected;
    }
    const popular=list.filter(k=>k.startsWith('s:') && counts.get(k)>0)
        .sort((a,b)=>counts.get(b)-counts.get(a)).slice(0,6);
    if(selected && !popular.includes(selected)) popular.unshift(selected);
    quick.replaceChildren(...popular.map(k=>{
        const active=selected===k;
        const b=el('button','',serviceTitle(k));
        b.type='button';
        b.setAttribute('aria-pressed',String(active));
        b.append(el('span','',counts.get(k)+(active?' ×':'')));
        b.onclick=()=>choose(active?'':k);
        return b;
    }));
    return selected ? rows.filter(r=>serviceKeys(r.service).includes(selected)) : rows;
}
function matchRow(r, term) {
    return [r.service.name,r.service.family,r.service.candidates,r.src,r.name,r.host,r.ip,r.out,r.rule,r.chain,r.net,r.rr,r.nat,r.sp,r.dp,r.kind].join(' ').toLowerCase().includes(term);
}
return view.extend({
    handleSaveApply:null,handleSave:null,handleReset:null,
    render:function() {
        const root = el('section','prl');
        // Only static markup here. All router-sourced values are inserted as text.
        root.innerHTML =
        '<header><div class="prl-brand"><svg width="40" height="40" viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M10 28V18a9 9 0 0 1 9-9h9m-6-5 6 5-6 5M10 22h12a6 6 0 0 1 6 6v4m-5-5 5 5 5-5"/><circle cx="10" cy="31" r="3"/></svg><div><small>PODKOP  /  OPENWRT</small><strong>Route Log</strong></div></div>'+
        '<div class="prl-tools"><span class="prl-state">Подключение…</span><button class="prl-pause">Пауза</button><button class="prl-refresh" aria-label="Обновить сейчас" title="Обновить сейчас">↻</button></div></header>'+
        '<nav><button data-tab="now">Сейчас</button><button data-tab="log">История</button><button data-tab="dns">DNS</button></nav>'+
        '<div class="prl-warning" role="status"></div><div class="prl-dns-panel" hidden></div><div class="prl-stats"></div><div class="prl-sources" hidden></div>'+
        '<div class="prl-filters"><input type="search" placeholder="Домен, IP, сервис или правило" aria-label="Поиск">'+
        '<select class="prl-client" aria-label="Устройство"></select><select class="prl-service" aria-label="Сервис"></select><select class="prl-net" aria-label="Протокол"><option value="">TCP и UDP</option><option value="tcp">TCP</option><option value="udp">UDP</option></select>'+
        '<button class="prl-clear">Сбросить</button></div>'+
        '<div class="prl-quick" aria-label="Быстрый выбор сервиса"></div><div class="prl-line"><span></span><div><button class="prl-forget">Очистить историю</button><button class="prl-export">Скачать CSV</button></div></div>'+
        '<div class="prl-table"></div><div class="prl-bottom"><button class="prl-more">Показать ещё 50</button></div><footer></footer>';
        const style = el('link');
        style.rel='stylesheet'; style.href=L.resource('podkop-route-log.css')+'?v=1.3';
        root.prepend(style);
        const $=s=>root.querySelector(s), tabs=Array.from(root.querySelectorAll('nav button'));
        root.querySelectorAll('button').forEach(b=>b.type='button');
        const service=$('.prl-service'), quick=$('.prl-quick');
        let index=null, catalogWarning='Загрузка справочника доменов…';
        const search=$('input'), client=$('.prl-client'), net=$('.prl-net'), table=$('.prl-table');
        let tab='now', route='all', origin='all', paused=false, busy=false, limit=50, detail='', current=[], events=[], filtered=[];
        let notes='', error='', last=0, dnsLast=0, failed=false;
        const dnsPanel=$('.prl-dns-panel'), status=el('strong'), note=el('span'), toggle=el('button'), result=el('span','prl-dns-result');
        toggle.type='button';
        result.setAttribute('role','status');
        dnsPanel.append(status,note,toggle,result);
        let dnsInfo={}, dnsBusy=false, dnsResult='';
        function drawDNS() {
            dnsPanel.hidden=tab!=='dns' || !dnsLast;
            if(dnsPanel.hidden) return;
            const state=dnsInfo.state, active=state==='temporary';
            status.textContent=dnsStates[state] || 'Системный журнал dnsmasq';
            const messages=[];
            if(dnsInfo.logOK===false) messages.push('Ошибка чтения logread. Проверьте службу logd.');
            if(dnsInfo.rejected) messages.push('Не удалось разобрать часть строк DNS ('+dnsInfo.rejected+').');
            if(active || state==='external') {
                if(!events.length) messages.push('Откройте новый сайт или выполните на роутере nslookup example.org 127.0.0.1. Запросы через сторонний DoH могут обходить dnsmasq.');
            } else if(state==='off' && events.length) messages.push('В журнале остались предыдущие запросы или запись включена дополнительным файлом.');
            const canWrite=L.hasViewPermission && L.hasViewPermission()===true;
            if((state==='off' || active) && !canWrite) messages.push('Для управления записью нужен доступ администратора LuCI.');
            note.textContent=messages.join(' ');
            result.textContent=dnsResult;
            toggle.hidden=!canWrite || (!active && state!=='off');
            toggle.disabled=dnsBusy;
            toggle.textContent=dnsBusy?'Применение…':active?'Выключить запись':'Включить до перезагрузки';
        }
        toggle.onclick=async()=>{
            if(dnsBusy || !L.hasViewPermission()) return;
            if(busy) {dnsResult='Идёт обновление. Повторите через секунду.';drawDNS();return;}
            const enable=dnsInfo.state==='off';
            if(!enable && dnsInfo.state!=='temporary') return;
            const question=enable
                ? 'Записывать DNS-запросы до перезагрузки? Домены и IP устройств попадут в системный журнал и могут передаваться на настроенный сервер журналов. dnsmasq перезапустится, DNS кратковременно прервётся.'
                : 'Выключить временную запись? dnsmasq перезапустится. Прежние записи останутся в системном журнале.';
            if(!window.confirm(question)) return;
            dnsBusy=true; dnsResult=''; drawDNS();
            try {
                const reply=await (enable?startDNS():stopDNS());
                if(reply.ok) {
                    dnsInfo.state=reply.state;
                    dnsResult=enable?'Запись включена. Ожидаю новые запросы.':'Временная запись выключена.';
                } else dnsResult=dnsErrors[reply.reason] || 'Не удалось изменить режим записи.';
            } catch(e) {dnsResult='Не удалось подтвердить изменение. Проверьте права LuCI и службу dnsmasq.';}
            finally {dnsBusy=false;drawDNS();await refresh(true);}
        };
        const history=new Map();
        service.disabled=true;
        function resetPage() { limit=50; detail=''; }
        function change() {resetPage(); draw();}
        function draw() {
            const isDNS=tab==='dns', stamp=isDNS?dnsLast:last;
            tabs.forEach(b=>b.setAttribute('aria-pressed',String(tab===b.dataset.tab)));
            $('.prl-state').textContent=(paused?'Пауза':failed?'Сбой':stamp?'Обновлено':'Загрузка…')+(stamp?' · '+clock(stamp):'');
            $('.prl-pause').textContent=paused?'Продолжить':'Пауза';
            $('.prl-warning').textContent=[error || (isDNS?'':notes),catalogWarning].filter(Boolean).join(' ');
            drawDNS();
            $('.prl-forget').hidden=tab!=='log';
            $('.prl-stats').hidden=net.hidden=isDNS;
            const sources=$('.prl-sources');
            sources.hidden=isDNS || route!=='direct';
            const source=isDNS?events:tab==='log'?[...history.values()]:current;
            const clients=new Map(source.map(r=>[r.src,r.name]));
            const selected=client.value;
            if (selected && !clients.has(selected)) clients.set(selected,'');
            const options=[new Option('Все устройства','')];
            for (const [ip,name] of [...clients].sort((a,b)=>a[0].localeCompare(b[0])))
                options.push(new Option(name?name+' · '+ip:ip,ip));
            if(document.activeElement!==client || !client.options.length) {
                client.replaceChildren(...options);
                client.value=selected;
            }
            for(const r of source) r.service=classify(r.host,index);
            const term=search.value.toLowerCase().trim();
            let rows=source.filter(r=>(!selected || selected===r.src) && (isDNS || !net.value || net.value===r.net) && (!term || matchRow(r,term)));
            rows=serviceFilter(service,quick,rows,key=>{service.value=key;change();});
            quick.hidden=service.disabled || !quick.children.length;
            if (!isDNS) {
                const cards=[];
                const viaPodkop=rows.filter(r=>r.route==='direct').length;
                const viaWAN=rows.filter(r=>r.route==='wan').length;
                for (const k of ['all','vpn','direct','other','blocked']) {
                    const count=k==='all'?rows.length:rows.filter(r=>routeGroup(r)===k).length;
                    if (k==='blocked' && !count && route!==k) continue;
                    const b=el('button','prl-card '+k);
                    b.type='button'; b.title=hints[k] || 'Все наблюдаемые соединения';
                    b.setAttribute('aria-pressed',String(k===route));
                    b.append(el('span','',labels[k]),el('strong','',count));
                    if(k==='direct') {
                        b.title='Решения Podkop и вероятный прямой выход через WAN. Нажмите для разбивки.';
                        b.append(el('small','', 'Podkop '+viaPodkop+' · WAN '+viaWAN));
                    }
                    b.onclick=()=>{route=route===k?'all':k;origin='all';change();};
                    cards.push(b);
                }
                $('.prl-stats').replaceChildren(...cards);
                if (route!=='all') rows=rows.filter(r=>routeGroup(r)===route);
                if (route==='direct') {
                    const buttons=[];
                    for (const [k,title,n] of [['all','Вместе',rows.length],['direct','Podkop',viaPodkop],['wan','WAN · NAT',viaWAN]]) {
                        const b=el('button','',title+' '+n);
                        b.type='button';
                        b.dataset.origin=k;
                        b.setAttribute('aria-pressed',String(origin===k));
                        b.onclick=()=>{origin=k;change();};
                        buttons.push(b);
                    }
                    sources.replaceChildren(...buttons,el('small','','Podkop — прямой выход по правилу. WAN · NAT — вероятный выход через провайдера.'));
                    if(origin!=='all') rows=rows.filter(r=>r.route===origin);
                }
                rows.sort((a,b)=>b.first-a.first || String(a.id).localeCompare(String(b.id)));
            } else rows.reverse();
            filtered=rows;
            $('.prl-export').disabled=!rows.length;
            $('.prl-line span').textContent=(isDNS?'Запросы DNS':'Соединения')+' · '+Math.min(rows.length,limit)+' из '+rows.length;
            $('.prl-more').hidden=rows.length<=limit;
            const frag=document.createDocumentFragment();
            const head=el('div','prl-head');
            for (const t of isDNS?['Время','Устройство','Сервис и домен','Запрос']:['Замечено','Устройство','Сервис и назначение','Маршрут','Трафик ↓ / ↑'])
                head.append(el('span','',t));
            frag.append(head);
            table.classList.toggle('prl-dns',isDNS);
            for (const r of rows.slice(0,limit)) {
                const line=el(isDNS?'div':'button','prl-row');
                function cell(title,sub,cls) {
                    const d=el('span',cls);
                    d.append(el('b','',title));
                    if(sub) d.append(el('small','',sub));
                    if(cls==='prl-host') {
                        const s=r.service;
                        const badge=el('span','prl-tag '+s.status,s.name+(s.status==='shared'?' · общий':''));
                        badge.title=[s.family,s.matched,s.candidates].filter(Boolean).join(' · ');
                        d.prepend(badge);
                    }
                    line.append(d);
                }
                cell(isDNS?r.time:clock(r.last),isDNS?'':String(r.net).toUpperCase()+' · '+r.dp,'prl-time');
                cell(r.name||r.src,r.name?r.src:'','prl-device');
                cell(r.host||r.ip||'—',r.host&&r.ip?r.ip:'','prl-host');
                if(isDNS) cell(r.rr,'','prl-channel');
                else {
                    const ch=el('span','prl-channel '+r.route);
                    ch.append(el('b','prl-pill',labels[r.route]),el('small','',r.out || (r.via==='ct'?'conntrack':'Podkop')));
                    line.append(ch);
                    cell(bytes(r.down),bytes(r.up),'prl-bytes');
                    line.type='button';
                    line.setAttribute('aria-expanded',String(detail===r.id));
                    line.onclick=()=>{detail=detail===r.id?'':r.id;draw();};
                }
                frag.append(line);
                if(!isDNS && detail===r.id) {
                    const box=el('div','prl-details');
                    box.append(el('strong','',hints[r.route]));
                    function field(k,v) {
                        if(!v) return;
                        const item=el('div');
                        item.append(el('span','',k),el('b','',v));
                        box.append(item);
                    }
                    field('Клиент',r.src+' · порт '+r.sp);
                    field('Сервис',r.service.name);
                    if(r.service.family!==r.service.name) field('Экосистема',r.service.family);
                    field('Совпадение',r.service.matched);
                    field('Варианты',r.service.candidates);
                    if(r.service.status==='shared') field('Общий домен','Этим узлом могут пользоваться разные приложения.');
                    field('Домен',r.host);
                    field('IP назначения',r.ip||'Podkop не передал IP');
                    field('Источник',r.via==='ct'?'OpenWrt · conntrack':'Podkop · '+(r.kind||'тип не указан'));
                    field('Адрес NAT',r.nat);
                    if(r.via==='ct' && (r.up==null || r.down==null))
                        field('Трафик','Прочерк означает, что для этого направления в conntrack нет счётчика байтов.');
                    field('Цепочка',r.chain);
                    field('Правило',r.rule);
                    field('Замечено',clock(r.first)+' – '+clock(r.last));
                    if (r.start) field('Начало',new Date(r.start).toLocaleString('ru-RU'));
                    frag.append(box);
                }
            }
            if(!rows.length) frag.append(el('div','prl-empty',!stamp?(error?'Нет снимка данных':'Ожидание данных…'):source.length?'По этим фильтрам ничего не найдено':isDNS?'В прочитанной части журнала запросов dnsmasq нет.':'Соединений пока нет. Откройте сайт на устройстве в сети.'));
            table.replaceChildren(frag);
            $('footer').textContent=isDNS?'До 250 запросов dnsmasq из последних 2 000 строк системного журнала. DNS-запрос не подтверждает соединение или его маршрут.':'Нажмите на строку, чтобы увидеть правило и цепочку. «Напрямую» включает решения Podkop и вероятный выход через WAN по NAT. Прочерк в трафике означает отсутствие данных. История хранит до 1 000 соединений в памяти вкладки. Опрос каждые 3 с, пока видна страница соединений.';
        }
        async function refresh(force) {
            if(dnsBusy || busy || (!force && (paused || document.hidden))) return;
            const mode=tab;
            busy=true;
            try {
                const data=await (mode==='dns'?dns():snapshot());
                const now=Date.now();
                if (mode==='dns') {
                    if(!Array.isArray(data.events)) throw Error();
                    events=data.events; dnsInfo=data; dnsLast=now;
                    if(events.length && data.state==='temporary') dnsResult='';
                } else {
                    if(!Array.isArray(data.rows)) throw Error();
                    current=data.rows.map(r=>{
                        const item={...r,first:history.get(r.id)?.first || now,last:now};
                        history.delete(item.id); history.set(item.id,item);
                        return item;
                    });
                    while(history.size>1000) history.delete(history.keys().next().value);
                    last=now;
                    const warn=[];
                    if (data.api!=='ok') warn.push(data.api==='401'?'Podkop отклонил ключ YACD. Проверьте настройки Podkop.':'Нет данных Podkop. Проверьте службу и локальный API на порту 9090.');
                    if (!data.ct) warn.push('Таблица conntrack недоступна. Видны только данные Podkop.');
                    else if (!data.wan) warn.push('Адрес WAN не найден. Выход через провайдера не подтверждён.');
                    if(data.limited) warn.push('Снимок ограничен из-за количества соединений.');
                    notes=warn.join(' ');
                }
                error='';failed=false;
            } catch(e) {
                failed=true;
                error='Не удалось обновить журнал. Проверьте права LuCI и rpcd. Предыдущие данные могут устареть.';
            } finally {
                busy=false;
                draw();
                if ((mode==='dns')!==(tab==='dns')) refresh(true);
            }
        }
        tabs.forEach(b=>b.onclick=()=>{tab=b.dataset.tab;error='';failed=false;change();if(!paused || !(tab==='dns'?dnsLast:last))refresh(true);});
        search.oninput=client.onchange=service.onchange=net.onchange=change;
        $('.prl-clear').onclick=()=>{search.value=client.value=service.value=net.value='';route='all';origin='all';change();};
        $('.prl-pause').onclick=()=>{paused=!paused;draw();if(!paused)refresh(true);};
        $('.prl-refresh').onclick=()=>refresh(true);
        $('.prl-forget').onclick=()=>{history.clear();change();};
        $('.prl-more').onclick=()=>{limit+=50;draw();};
        $('.prl-export').onclick=()=>tab==='dns'?
            exportRows(['Время','Клиент','Устройство','Сервис','Экосистема','Совпадение','Другие варианты','Домен','Тип'],filtered.map(r=>[r.time,r.src,r.name,r.service.name,r.service.family,r.service.matched,r.service.candidates,r.host,r.rr])):
            exportRows(['Замечено','Клиент','Порт клиента','Устройство','Сервис','Экосистема','Совпадение','Другие варианты','Домен','IP','Порт','Протокол','Маршрут','Выход','Цепочка','Правило','Источник','NAT','Принято','Отправлено'],filtered.map(r=>[new Date(r.last).toISOString(),r.src,r.sp,r.name,r.service.name,r.service.family,r.service.matched,r.service.candidates,r.host,r.ip,r.dp,r.net,labels[r.route],r.out,r.chain,r.rule,r.via,r.nat,r.down,r.up]));
        fetch(L.resource('route-log-services-v1.json'),{mode:'same-origin'})
            .then(r=>{if(!r.ok) throw Error(); return r.json();})
            .then(data=>{index=serviceIndex(data); catalogWarning='';})
            .catch(()=>{catalogWarning='Справочник не загрузился. Обновите страницу. Маршруты доступны.';})
            .finally(()=>{service.disabled=false;service.value='';draw();});
        draw(); refresh(true);
        poll.add(()=>refresh(false),3);
        return root;
    }
});
