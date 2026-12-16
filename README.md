# OpenWrt APK feed

GitHub Actions prepares APKs from the upstream GitHub release assets pinned in
[feed.json](feed.json) and commits the signed feed under `feed/` on `main`
after each push, including merges. Routers download it from GitHub's raw URLs.

The initial feed targets OpenWrt **25.12.6**.

| Router target | Package architecture | APK index |
| --- | --- | --- |
| `x86/64` | `x86_64` | [packages.adb](https://raw.githubusercontent.com/pradumnk-mahanta/openwrt-packages/main/feed/25.12.6/x86_64/packages.adb) |
| `mediatek/filogic` | `aarch64_cortex-a53` | [packages.adb](https://raw.githubusercontent.com/pradumnk-mahanta/openwrt-packages/main/feed/25.12.6/aarch64_cortex-a53/packages.adb) |

## Update package versions

**Check for OpenWrt Package Updates** runs on pushes to `main` (including
merges) and can also be started manually in GitHub Actions. It checks each
upstream project's latest stable release. A newer release needs one matching
asset with a SHA-256 digest for each architecture listed for the package. When
pins update, the workflow verifies the updated feed, commits `feed.json`, and
starts **Publish OpenWrt APK Feed**. If no pins change upstream, it still
starts **Publish OpenWrt APK Feed** whenever packages are missing from `feed/`
or feed inputs changed without a publish; otherwise the run ends after the
check.

## Install on a router

APK expands `${APK_ARCH}` in the repository file to select the matching index.
##### 1. Trust the feed signing key
```
wget -O /etc/apk/keys/openwrt-packages-pm.pem 'https://raw.githubusercontent.com/pradumnk-mahanta/openwrt-packages/main/feed/keys/openwrt-packages-pm.pem'
```
##### 2. Add the feed
```
printf '%s\n' 'https://raw.githubusercontent.com/pradumnk-mahanta/openwrt-packages/main/feed/25.12.6/${APK_ARCH}/packages.adb' > /etc/apk/repositories.d/openwrt-packages-pm.list
```
##### e.g.
```
printf '%s\n' 'https://raw.githubusercontent.com/pradumnk-mahanta/openwrt-packages/main/feed/25.12.6/aarch64_cortex-a53/packages.adb' > /etc/apk/repositories.d/openwrt-packages-pm.list
```
##### 3. Refresh the package index
```
apk update
```

Install the packages you want individually. For example,
`apk add luci-theme-fluent` installs the Fluent theme, and
`apk add luci-app-mwan3` installs the LuCI app and its `mwan3` dependency.

### Available packages

- `mwan3` — MWAN3 multi-WAN service
- `luci-app-mwan3` — LuCI interface for MWAN3
- `luci-app-topologifi` — Live network topology map for LuCI
- `luci-theme-fluent` — Fluent theme
- `luci-theme-uniwrt` — UniWRT Portal theme (Standard edition)
- `luci-theme-uniwrt-full` — UniWRT Portal Full edition Traffic Map add-on (depends on `luci-theme-uniwrt`)
- `luci-theme-carbon` — Carbon glass-style theme
- `luci-theme-outline` — Outline ChatGPT-style theme
- `luci-theme-vantage` — Vantage console-style theme
- `luci-app-vantage` — Vantage live dashboard and firewall overview
- `luci-app-vantage-aps` — Vantage paired access point monitoring add-on (depends on `luci-app-vantage`)
- `luci-app-vantage-traffic` — Vantage experimental per-device traffic add-on (depends on `luci-app-vantage`)
- `luci-app-outline-topology` — Outline-styled interactive network topology and discovered devices dashboard (plus optional `luci-mod-dashboard` tab widget)
- `luci-app-vantage-tailscale` — Vantage read-only Tailscale status tile add-on (depends on `luci-app-vantage`)
- `luci-theme-consola` — Consola UniFi-inspired theme and live dashboard
- `pangolin-cli` — Pangolin CLI and site connector

## Start Pangolin CLI

With the feed configured, install the APK. It creates `/etc/pangolin` and
`pangolin-site.env` with root-only permissions when they are missing.
Existing files and permissions are preserved.

```sh
apk -U add pangolin-cli
vi /etc/pangolin/pangolin-site.env
```

Add these shell assignments using your existing Newt site ID and secret.

```sh
SITE_ID='replace-with-site-id'
SITE_SECRET='replace-with-site-secret'
PANGOLIN_ENDPOINT='https://pangolin.itryto.win'
```


```sh
/etc/init.d/pangolin enable
/etc/init.d/pangolin start
logread -e pangolin
```

Run `/etc/init.d/pangolin restart` after editing the environment file.
Pangolin writes its generated config to `/etc/pangolin/site.json` by default.

### Firmware upgrades

The APK adds the site environment file, feed repository entry, and feed signing
key to the sysupgrade backup list. Before upgrading with **Keep settings**
enabled, verify the files are listed.

```sh
sysupgrade -l | grep -E 'pangolin-site\.env|openwrt-packages-pm\.'
```

After flashing stock firmware, reinstall `pangolin-cli` from a feed matching
the new OpenWrt release, then enable and start the service again. An image
built with this APK can carry the service through the upgrade. The sysupgrade
backup contains the site secret.

## Upstream projects

- **mwan3** is the nftables port maintained by Ian Cooper (dl12345), based on
  OpenWrt's MultiWAN manager. [Upstream repository](https://github.com/dl12345/mwan3)
- **luci-app-mwan3** is the LuCI frontend for the nftables port.
  [Upstream repository](https://github.com/dl12345/luci-app-mwan3)
- **luci-app-topologifi** is a live network topology map for LuCI by d1-m4ss.
  [Upstream repository](https://github.com/d1-m4ss/topologifi)
- **luci-theme-fluent** is the Fluent 2-inspired LuCI theme by LazuliKao.
  [Upstream repository](https://github.com/LazuliKao/luci-theme-fluent)
- **luci-theme-uniwrt** / **luci-theme-uniwrt-full** provide the UniFi-inspired
  UniWRT Portal LuCI theme and optional Traffic Map add-on by ox1d3x3.
  [Upstream repository](https://github.com/ox1d3x3/uniwrt-luci)
- **luci-theme-carbon** is the glass-style LuCI theme by mrjoechen.
  [Upstream repository](https://github.com/mrjoechen/luci-theme-carbon)
- **luci-theme-outline** is the ChatGPT-style LuCI theme by tickcount.
  [Upstream repository](https://github.com/tickcount/luci-theme-outline)
- **luci-theme-vantage** / **luci-app-vantage** (and its `-aps`, `-traffic`, and
  `-tailscale` add-ons) provide the Vantage LuCI theme and live dashboard by
  anothaDev. [Upstream repository](https://github.com/anothaDev/luci-theme-vantage)
- **luci-theme-consola** is a UniFi-inspired LuCI theme and live dashboard by
  Alexeiare21. [Upstream repository](https://github.com/Alexeiare21/luci-theme-consola)
- **pangolin-cli** repackages the upstream Linux binaries.
  [Release and source](https://github.com/fosrl/cli/releases/tag/0.23.0)

The feed setup was inspired by [UnTangled](https://github.com/bidhata/untangled#readme).
