#!/bin/sh
# Run from the repository root with apk-tools 3. Use a build root that maps file owners to root.
set -eu
apk=${APK:-apk}
out=packages/luci-app-podkop-route-log-1.3.0-r1.apk
mkdir -p packages
"$apk" --root "${BUILDROOT:-/}" mkpkg --info name:luci-app-podkop-route-log --info version:1.3.0-r1 --info arch:noarch --info depends:'luci-base ucode ucode-mod-fs curl' --info description:'Podkop, WAN and optional dnsmasq query log for LuCI' --files "$PWD/root" --output "$PWD/$out"
sed -i "s/    digest=.*/    digest='$(sha256sum "$out"|cut -d' ' -f1)'/" install.sh
sha256sum packages/*.apk install.sh > SHA256SUMS
sh -n install.sh
