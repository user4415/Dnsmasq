#!/bin/sh
# Route Log 1.3.0-r1 for OpenWrt 25.12 with apk and Podkop Experimental.
set -eu
fail() { printf '%s\n' "$*" >&2; exit 1; }
install_route_log() {
    pkg='luci-app-podkop-route-log-1.3.0-r1.apk'
    url="https://raw.githubusercontent.com/user4415/Dnsmasq/main/packages/$pkg"
    digest='5bda6edad43bc8146ffbc82639fe1254c173cb7037651b8fa9f6a52dd626b6a2'
    [ "$(id -u)" = 0 ] && [ -f /etc/openwrt_release ] || fail 'Выполните команду на OpenWrt от имени root.'
    for tool in apk ubus wget sha256sum mktemp ucode; do
        command -v "$tool" >/dev/null 2>&1 || fail "Не найдена команда $tool. Нужна OpenWrt с apk и LuCI."
    done
    [ -s /etc/config/podkop ] && [ -x /etc/init.d/podkop ] || fail 'Нужен настроенный Podkop.'
    [ -x /etc/init.d/rpcd ] && apk info -e luci-base >/dev/null 2>&1 || fail 'Требуются LuCI и rpcd.'
    if apk info -e 'luci-app-podkop-route-log>=1.3.0-r1' >/dev/null 2>&1; then
        printf '%s\n' 'Route Log уже установлен. Проверяю регистрацию в LuCI.'
    else
        dir=$(mktemp -d /tmp/route-log.XXXXXX) || fail 'Недостаточно места в /tmp.'
        trap 'rm -f "$dir/$pkg"; rmdir "$dir" 2>/dev/null || :' EXIT
        trap 'exit 1' HUP INT TERM
        wget -O "$dir/$pkg" "$url" || fail 'Не удалось скачать пакет с GitHub.'
        result=$(sha256sum "$dir/$pkg") || fail 'Не удалось проверить файл.'
        [ "${result%% *}" = "$digest" ] || fail 'SHA-256 не совпадает. Установка отменена.'
        for dep in curl ucode-mod-fs; do
            if ! apk info -e "$dep" >/dev/null 2>&1; then
                apk add "$dep" || fail "Установка зависимости $dep завершилась ошибкой."
            fi
        done
        apk --no-network add --allow-untrusted "$dir/$pkg" || fail 'Не удалось установить пакет.'
        apk info -e 'luci-app-podkop-route-log>=1.3.0-r1' >/dev/null 2>&1 || fail 'Не удалось подтвердить установку.'
    fi
    for file in /usr/share/luci/menu.d/luci-app-podkop-route-log.json \
                /usr/share/rpcd/acl.d/luci-app-podkop-route-log.json \
                /www/luci-static/resources/view/podkop-route-log.js \
                /www/luci-static/resources/route-log-services-v1.json \
                /www/luci-static/resources/podkop-route-log.css; do
        [ -s "$file" ] || fail "Установка неполная. Отсутствует $file"
    done
    [ -x /usr/libexec/rpcd/podkop.route_log ] || fail 'Отсутствует исполняемый модуль podkop.route_log.'
    rm -f /tmp/luci-indexcache*
    # Staged UCI edits must not be committed or discarded. OpenWrt rpcd
    # handles reload via SIGHUP with session restore. Do not restart it.
    if ! ubus -v list podkop.route_log 2>/dev/null | grep -q 'dns_on'; then
        # Avoid interrupting LuCI's live apply/rollback confirmation window.
        if [ -d /var/run/rpcd/snapshot-files ] && ucode -e '
            import * as fs from "fs";
            for (let path in fs.glob("/var/run/rpcd/snapshot-files/*"))
                if (fs.stat(path)?.ctime > time() - 180) exit(0);
            exit(1);
        '; then
            fail 'Пакет установлен. LuCI недавно применял настройки. После подтверждения или отката подождите 3 минуты и повторите sh /tmp/route-log.sh для активации.'
        fi
        printf '%s\n' 'Подключаю Route Log через rpcd reload. Настройки UCI не применяются.'
        /etc/init.d/rpcd reload || fail 'Пакет установлен, но rpcd reload завершился ошибкой. Проверьте logread -e rpcd.'
    fi
    for i in 1 2 3 4 5; do
        if ubus -v list podkop.route_log 2>/dev/null | grep -q 'dns_on'; then
            printf '%s\n' 'Готово. Откройте Route Log → DNS в новой вкладке LuCI. При необходимости нажмите «Включить до перезагрузки».'
            return 0
        fi
        sleep 1
    done
    fail 'Пакет установлен, но rpcd не зарегистрировал модуль. Проверьте logread -e rpcd.'
}
install_route_log
