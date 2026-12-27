"""Use an isolated temporary directory and stub procd. No host configuration changes."""
import os, json, subprocess, tempfile
from pathlib import Path
src=Path('root/usr/libexec/rpcd/podkop.route_log').read_text()
acl=json.loads(Path('root/usr/share/rpcd/acl.d/luci-app-podkop-route-log.json').read_text())['luci-app-podkop-route-log']
assert acl['read']['ubus']['podkop.route_log']==['snapshot','dns']
assert acl['write']['ubus']['podkop.route_log']==['dns_on','dns_off']
with tempfile.TemporaryDirectory() as td:
    d=Path(td)
    dnsdir=d/'tmp/dnsmasq.cfg123.d'
    dnsdir.mkdir(parents=True,mode=0o755)
    (d/'var/etc').mkdir(parents=True)
    (d/'var/run').mkdir(parents=True)
    config=d/'var/etc/dnsmasq.conf.cfg123'
    managed=dnsdir/'95-route-log.conf'
    def cmd(name,body):
        f=d/name
        f.write_text('#!/bin/sh\n'+body+'\n')
        f.chmod(0o755)
    cmd('ubus','cat service.json')
    cmd('logread','test ! -f logfail || exit 1; cat log.txt')
    cmd('init-test','echo "$1" >>actions; [ ! -f fail-once ] || { rm fail-once; exit 1; }')
    cmd('test-configuration','test ! -f bad-config || exit 1\nif [ -n "$DNSMASQ_TEST" ]; then exec "$DNSMASQ_TEST" "$@"; fi')
    for prefix in ('/tmp/','/var/etc/','/var/run/'):
        src=src.replace(prefix,td+prefix)
    src=src.replace(r'^\/var\/etc\/', '^'+td.replace('/',r'\/')+r'\/var\/etc\/')
    src=src.replace('uid==0','uid=='+str(os.getuid())).replace('/usr/sbin/dnsmasq',str(d/'test-configuration')).replace('/etc/init.d/dnsmasq',str(d/'init-test'))
    # Never run the system service script from this test.
    assert '/etc/init.d/' not in src and '/usr/sbin/dnsmasq' not in src
    (d/'rpc.uc').write_text(src)
    uc=os.environ.get('UCODE','ucode')
    if '/' in uc:uc=str(Path(uc).resolve())
    def run(method='dns'):
        result=subprocess.check_output([uc,'rpc.uc','call',method],cwd=d,env={**os.environ,'PATH':td+':'+os.environ['PATH']},timeout=10)
        assert b'unsafe-secret' not in result and td.encode() not in result
        return json.loads(result)
    instance=dict(pid=801,running=True,command=['/usr/sbin/dnsmasq','-C',str(config),'-k'])
    def setinstances(instances):
        (d/'service.json').write_text(json.dumps({'dnsmasq':{'instances':instances}}))
    setinstances({'cfg123':instance})
    cfg='conf-dir='+str(dnsdir)+'\n'
    config.write_text(cfg)
    log=d/'log.txt'
    log.write_text('')
    assert run()['state']=='off',run()
    assert run('dns_on')=={'ok':True,'state':'temporary'}
    assert managed.is_file() and run()['state']=='temporary'
    assert not run('dns_on')['ok']
    log.write_text('Fri Dec 25 15:10:54 2026 daemon.info dnsmasq[5]: 214 192.168.10.8/55301 query[A] example.net from 192.168.10.8\n'
        'Dec 25 15:10:54 dnsmasq[5]: 215 ::1/55301 query[HTTPS] example.org from ::1\n'
        'Dec 25 15:10:54 dnsmasq[5]: 216 192.168.1.3/45220 query[AAAA] example.com from 192.168.1.3\n'
        'Dec 25 15:10:54 dnsmasq[5]: 217 cached unsafe-secret is 10.1.2.3\n'
        'Dec 25 15:10:54 dnsmasq[5]: query[TXT] unsafe-secret\n')
    a=run()
    assert a['logOK'] and a['rejected']==1 and [r['rr'] for r in a['events']]==['A','HTTPS','AAAA']
    assert a['events'][1]['src']=='::1'
    assert run('dns_off')['ok'] and not managed.exists()
    assert (d/'actions').read_text()=='restart\nrestart\n'
    (d/'bad-config').touch()
    assert run('dns_on')['reason']=='config' and not managed.exists()
    (d/'bad-config').unlink()
    (d/'fail-once').touch()
    assert run('dns_on')['reason']=='rollback' and not managed.exists()
    managed.write_text('unsafe-secret')
    assert not run('dns_on')['ok'] and not run('dns_off')['ok']
    assert managed.read_text()=='unsafe-secret'
    managed.unlink()
    config.write_text(cfg+'log-queries=extra\n')
    assert run()['state']=='external' and not run('dns_off')['ok']
    config.write_text(cfg+'log-facility=/tmp/other.log\n')
    assert run()['state']=='file' and not run('dns_on')['ok']
    config.write_text(cfg+'port=0\n')
    assert run()['state']=='disabled'
    config.write_text(cfg)
    (d/'logfail').touch()
    assert not run()['logOK']
    (d/'logfail').unlink()
    log.write_text('Dec 25 15:10:54 dnsmasq[5]: query[A] example.com from 10.0.0.2\n'*280)
    assert len(run()['events'])==250
    setinstances({'cfg123':instance,'other':instance})
    assert run()['state']=='multiple' and not run('dns_on')['ok']
    setinstances({})
    assert run()['state']=='stopped'
    print('PASS DNS logging, ACL, config test, rollback, custom config, extra format, IPv6, malformed input, limit, missing service')
