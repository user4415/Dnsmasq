"""Generate the static, browser-only Route Log domain table from V2Fly data/."""
import sys, json, re, ipaddress
from collections import defaultdict
from pathlib import Path

SOURCE = '2c22408bf551d648cad456c14499ca7a508e8952'
ROOT = Path(__file__).resolve().parents[1]
# Preserve upstream membership of direct rules only. Aggregates (include:) would
# turn YouTube into Google and WhatsApp into Meta on the same domain.
SKIP = {'cn','private','test','google-registry-tld','connectivity-check'}
NAMES = {
    'youtube':'YouTube','google-deepmind':'Google DeepMind','google-play':'Google Play',
    'googlefcm':'Firebase Cloud Messaging','google-registry':'Google Registry',
    'google-trust-services':'Google Trust Services','google-scholar':'Google Scholar',
    'apple-tvplus':'Apple TV+','apple-pki':'Apple PKI','apple-update':'Apple Update',
    'icloud':'iCloud','icloudprivaterelay':'iCloud Private Relay','itunes':'iTunes',
    'ea':'EA','rockstar':'Rockstar Games','nvidia':'NVIDIA','epicgames':'Epic Games',
    'riot':'Riot Games','gog':'GOG','playstation':'PlayStation','roblox':'Roblox',
    'activision-blizzard':'Activision Blizzard','xbox':'Xbox','tiktok':'TikTok',
    'whatsapp':'WhatsApp','facebook-dev':'Facebook Developers','meta-ai':'Meta AI',
    'openai':'OpenAI','github':'GitHub','github-copilot':'GitHub Copilot','gitlab':'GitLab',
    'aws':'AWS','azure':'Microsoft Azure','microsoft-dev':'Microsoft Developer',
    'microsoft-pki':'Microsoft PKI','paypal':'PayPal','primevideo':'Prime Video',
    'yandex':'Яндекс','vk':'VK','ok':'Одноклассники','mailru':'Mail.ru',
    'mailru-group':'Mail.ru Group','rutube':'RUTUBE','dzen':'Дзен','sber':'Сбер',
    'sberbank':'СберБанк','ozon':'Ozon','wildberries':'Wildberries',
    'tbank-ru':'Т-Банк','mts-ru':'МТС','t2-ru':'T2','kinopub':'KinoPub',
    'cdn77':'CDN77','cloudflare-ipfs':'Cloudflare IPFS','adguard':'AdGuard',
    'deepl':'DeepL','bytedance':'ByteDance','fastly':'Fastly','pinterest':'Pinterest',
    'protonmail':'Proton Mail','dropbox':'Dropbox','twitter':'X (Twitter)',
}
FAMILIES = {
    'Google': 'Google|YouTube|Google Gemini|Google One|Google Wallet|Google Pay|Google Play|Google Meet|Google Drive|Google Photos|Google Maps|Google Docs|Google Translate|Google DeepMind|Google AI Studio|Google Scholar|Google Trust Services|Google Registry|Google Accounts|Google APIs|Google Cloud|Google Updates|Google CDN|Google Ads|Google Search|Gmail|Google Calendar|Google Chat|Firebase|Firebase Cloud Messaging|Android|NotebookLM|Google Fonts|Google Workspace|Google News|Google Analytics|Google Tag Manager|Google Assistant|YouTube Music|YouTube Studio',
    'Meta': 'Meta|Facebook|Facebook Developers|Instagram|WhatsApp|Messenger|Threads|Meta AI|Oculus|Meta CDN',
    'Apple': 'Apple|iCloud|iCloud Private Relay|iTunes|Apple TV+|Apple Music|Apple Intelligence|Apple Podcasts|Apple Update|Apple PKI|Apple Dev|App Store|FaceTime|Apple Maps|Apple Push|Apple Pay',
    'Microsoft': 'Microsoft|Microsoft Azure|Microsoft Developer|Microsoft PKI|Microsoft Teams|OneDrive|Outlook|Xbox|Bing|GitHub|GitHub Copilot|Microsoft 365|Windows Update|Microsoft Edge|LinkedIn|Skype|Minecraft|Microsoft Copilot',
    'Яндекс': 'Яндекс|Яндекс Музыка|Яндекс Почта|Яндекс Карты|Яндекс Диск|Кинопоиск|Яндекс Метрика|Яндекс Маркет|Яндекс Погода|Яндекс Плюс',
    'OpenAI': 'OpenAI|ChatGPT|Sora|OpenAI API',
    'Amazon': 'Amazon|AWS|Prime Video|Amazon CloudFront|Twitch',
}
# More specific services and shared infrastructure. '=' means one exact host.
EXTRA = {
    'Google Gemini':'gemini.google.com bard.google.com gemini.google gemini.gstatic.com =generativelanguage.googleapis.com =geminiweb-pa.clients.google.com =geminiweb-pa.clients6.google.com =robinfrontend-pa.googleapis.com',
    'Google AI Studio':'aistudio.google.com ai.studio ai.google.dev makersuite.google.com',
    'NotebookLM':'notebooklm.google.com notebooklm.google =notebooklm.googleapis.com =notebooklm-pa.googleapis.com',
    'Google Wallet':'wallet.google.com wallet.google walletobjects.googleapis.com',
    'Google Pay':'pay.google.com payments.google.com',
    'Google One':'one.google.com googleone.google.com',
    'Google Photos':'photos.google.com photos.app.goo.gl photoslibrary.googleapis.com',
    'Google Drive':'drive.google.com drive.googleapis.com drive.usercontent.google.com',
    'Google Meet':'meet.google.com meet.googleapis.com','Google Chat':'chat.google.com',
    'Google Docs':'docs.google.com docs.googleapis.com sheets.googleapis.com slides.googleapis.com',
    'Google Maps':'maps.google.com maps.googleapis.com maps.app.goo.gl maps.gstatic.com',
    'Google Accounts':'accounts.google.com oauth2.googleapis.com accounts.google.cn',
    'Gmail':'mail.google.com gmail.com gmail.googleapis.com googlemail.com',
    'Google Calendar':'calendar.google.com calendar.googleapis.com',
    'Google Translate':'translate.google.com translate.googleapis.com',
    'Google APIs':'googleapis.com','Google Updates':'update.googleapis.com update.google.com',
    'Google CDN':'gstatic.com googleusercontent.com ggpht.com',
    'Google Cloud':'cloud.google.com googleapis.cn storage.googleapis.com cloudfunctions.net run.app appspot.com',
    'Google Fonts':'fonts.googleapis.com fonts.gstatic.com','Google News':'news.google.com',
    'Google Ads':'doubleclick.net googleadservices.com googlesyndication.com',
    'Google Analytics':'google-analytics.com analytics.google.com',
    'Google Tag Manager':'googletagmanager.com',
    'YouTube':'youtube.com youtu.be youtube-nocookie.com googlevideo.com ytimg.com youtubei.googleapis.com youtube.googleapis.com yt3.ggpht.com yt4.ggpht.com',
    'YouTube Music':'music.youtube.com','YouTube Studio':'studio.youtube.com',
    'Meta CDN':'fbcdn.net fbsbx.com','Messenger':'messenger.com',
    'WhatsApp':'whatsapp.net whatsapp.com wa.me','Instagram':'cdninstagram.com instagram.com',
    'ChatGPT':'chatgpt.com chatgpt.livekit.cloud chat.openai.com','OpenAI API':'api.openai.com',
    'Sora':'sora.com sora.chatgpt.com','Claude':'claude.ai claude.com',
    'App Store':'apps.apple.com buy.itunes.apple.com','Apple Push':'push.apple.com',
    'FaceTime':'facetime.apple.com','Apple Maps':'maps.apple.com','Apple Pay':'apple-pay-gateway.apple.com',
    'Microsoft Teams':'teams.microsoft.com teams.live.com teams.cloud.microsoft',
    'OneDrive':'onedrive.com onedrive.live.com 1drv.ms','Outlook':'outlook.com outlook.live.com outlook.office.com outlook.office365.com',
    'Windows Update':'windowsupdate.com windowsupdate.microsoft.com update.microsoft.com',
    'Microsoft 365':'office.com office365.com microsoft365.com','Microsoft Copilot':'copilot.microsoft.com',
    'Amazon CloudFront':'cloudfront.net','GitHub':'github.com githubusercontent.com',
    'Яндекс Музыка':'music.yandex.ru music.yandex.com music.yandex.net',
    'Яндекс Диск':'disk.yandex.ru disk.yandex.com cloud-api.yandex.net',
    'Яндекс Карты':'maps.yandex.ru maps.yandex.net maps.yandex.com',
    'Яндекс Почта':'mail.yandex.ru mail.yandex.com','Яндекс Маркет':'market.yandex.ru',
    'Кинопоиск':'kinopoisk.ru kinopoisk.com','Яндекс Метрика':'mc.yandex.ru metrika.yandex.ru',
    'Яндекс Плюс':'plus.yandex.ru','Яндекс Погода':'weather.yandex.ru',
    'Steam':'steamcontent.com steamstatic.com steampowered.com steamcommunity.com steamserver.net steamcdn-a.akamaihd.net steamcommunity-a.akamaihd.net',
    'NVIDIA':'nvidia.com nvidia.cn geforcenow.com','EA':'ea.com easports.com',
    'Rockstar Games':'rockstargames.com rockstargamescdn.com',
    'Discord':'discord.com discord.gg discordapp.com discordapp.net discord.media',
}
SHARED = {'Google APIs','Google CDN','Google Cloud','Meta CDN','AWS','Amazon CloudFront','Microsoft Azure','Cloudflare','Fastly','Akamai','Cloudinary','CDN77','Google Fonts','Google Accounts','Apple Push','Firebase Cloud Messaging','Google Analytics','Google Ads','Google Tag Manager'}
def compile_index(folder):
    rules=defaultdict(set)
    for f in sorted(folder.iterdir()):
        if not f.is_file() or f.name.startswith(('category-','geolocation-','tld-')) or f.name in SKIP:
            continue
        service=NAMES.get(f.name,f.name.replace('-',' ').title())
        for line in f.read_text().splitlines():
            parts=line.split('#',1)[0].split()
            if not parts: continue
            word=parts[0].lower()
            typ,_,name=word.partition(':') if ':' in word else ('domain',':',word)
            if typ not in ('domain','full') or '.' not in name: continue
            try:
                name=name.encode('idna').decode('ascii').lower()
                ipaddress.ip_address(name)
                continue
            except UnicodeError: continue
            except ValueError: pass
            if re.fullmatch(r'[a-z0-9_-]+(?:\.[a-z0-9_-]+)+',name):
                rules[('=' if typ=='full' else '')+name].add(service)
    for name,words in EXTRA.items():
        for word in words.split():
            rules[word]={name}
            if '=' + word in rules:
                rules.pop('=' + word)
    # A specific product suffix supersedes a redundant exact parent label.
    for key in list(rules):
        if key.startswith('=') and key[1:] in rules:
            if rules[key] == rules[key[1:]] or rules[key] == {'Apple'} and rules[key[1:]] <= {'Apple Dev','Apple Update'}:
                del rules[key]
    grouped=defaultdict(list)
    for word,names in sorted(rules.items()):
        for name in sorted(names):grouped[name].append(word)
    families={s:f for f,names in FAMILIES.items() for s in names.split('|') if s in grouped}
    print(len(grouped),'labels,',len(rules),'domain rules,',sum(len(v)>1 for v in rules.values()),'ambiguous')
    return dict(revision=SOURCE,families=families,shared=sorted(SHARED),services={k:' '.join(grouped[k]) for k in sorted(grouped)})

if __name__=='__main__':
    source=Path(sys.argv[1])
    index=compile_index(source/'data')
    assert len(index['services'])>1000
    (ROOT/'root/www/luci-static/resources/route-log-services-v1.json').write_text(json.dumps(index,ensure_ascii=False,separators=(',',':'))+'\n')
    (ROOT/'root/usr/share/doc/luci-app-podkop-route-log/LICENSE.v2fly').write_bytes((source/'LICENSE').read_bytes())
