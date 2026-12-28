# OpenWrt APK feed

GitHub Actions prepares APKs from the upstream GitHub release assets pinned in
[feed.json](feed.json) and commits the signed feed under `feed/` on `main`
after each push, including merges. Routers download it from GitHub's raw URLs.

The feed uses an architecture-only layout (`feed/<arch>/packages.adb`), so you do not need to update the feed URL for new OpenWrt point releases. Upstream series-specific packages (currently `mwan3`) follow `openwrt_series` (`25.12`) in [feed.json](feed.json).

| Router target | Package architecture | APK index |
| --- | --- | --- |
| `x86/64` | `x86_64` | [packages.adb](https://raw.githubusercontent.com/pradumnk-mahanta/openwrt-packages/main/feed/x86_64/packages.adb) |
| `mediatek/filogic` | `aarch64_cortex-a53` | [packages.adb](https://raw.githubusercontent.com/pradumnk-mahanta/openwrt-packages/main/feed/aarch64_cortex-a53/packages.adb) |
| `ramips/mt7621` | `mipsel_24kc` | [packages.adb](https://raw.githubusercontent.com/pradumnk-mahanta/openwrt-packages/main/feed/mipsel_24kc/packages.adb) |

`luci-app-topologifi` and `pangolin-cli` are omitted from `mipsel_24kc` because their upstream releases do not publish builds for that architecture.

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
printf '%s\n' 'https://raw.githubusercontent.com/pradumnk-mahanta/openwrt-packages/main/feed/${APK_ARCH}/packages.adb' > /etc/apk/repositories.d/openwrt-packages-pm.list
```
##### e.g.
```
printf '%s\n' 'https://raw.githubusercontent.com/pradumnk-mahanta/openwrt-packages/main/feed/aarch64_cortex-a53/packages.adb' > /etc/apk/repositories.d/openwrt-packages-pm.list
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
- `luci-app-network-topology` — Interactive network topology and discovered devices dashboard for LuCI (with `luci-mod-dashboard` tab widget)
- `luci-app-adblock-fast-dashboard` — Streaming in-memory DNS stats (`uloop` + `ubus` collector), device-tagged query logs, and custom device tags embedded as the default `Dashboard` tab inside `luci-app-adblock-fast` (with `luci-mod-dashboard` Status cards)
- `luci-app-vantage-tailscale` — Vantage read-only Tailscale status tile add-on (depends on `luci-app-vantage`)
- `luci-theme-consola` — Consola UniFi-inspired theme and live dashboard
- `pangolin-cli` — Pangolin CLI and site connector
- `darkmoon` — Adaptive CAKE bandwidth controller in C with integrated LuCI UI
- `cake-autorate` — Adaptive CAKE bandwidth controller (`lynxthecat/cake-autorate` bash daemon + UCI/procd)
- `luci-app-cake-autorate` — LuCI interface and statistics graphs for `cake-autorate` (depends on `cake-autorate`)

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
PANGOLIN_ENDPOINT='https://pangolin.example.com'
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

| Package(s) | Author | Description | Upstream |
| :--- | :--- | :--- | :--- |
| `mwan3` | `dl12345` | MultiWAN manager (nftables port) | [dl12345/mwan3](https://github.com/dl12345/mwan3) |
| `luci-app-mwan3` | `dl12345` | LuCI frontend for the nftables `mwan3` port | [dl12345/luci-app-mwan3](https://github.com/dl12345/luci-app-mwan3) |
| `luci-app-topologifi` | `d1-m4ss` | Live network topology map for LuCI | [d1-m4ss/topologifi](https://github.com/d1-m4ss/topologifi) |
| `luci-theme-fluent` | `LazuliKao` | Fluent 2-inspired LuCI theme | [LazuliKao/luci-theme-fluent](https://github.com/LazuliKao/luci-theme-fluent) |
| `luci-theme-uniwrt` / `luci-theme-uniwrt-full` | `ox1d3x3` | UniFi-inspired UniWRT Portal theme and optional Traffic Map add-on | [ox1d3x3/uniwrt-luci](https://github.com/ox1d3x3/uniwrt-luci) |
| `luci-theme-carbon` | `mrjoechen` | Glass-style LuCI theme (also topology model & device branding inspiration for `luci-app-network-topology`) | [mrjoechen/luci-theme-carbon](https://github.com/mrjoechen/luci-theme-carbon) |
| `luci-theme-outline` | `tickcount` | ChatGPT-style LuCI theme | [tickcount/luci-theme-outline](https://github.com/tickcount/luci-theme-outline) |
| `luci-theme-vantage` / `luci-app-vantage` (`-aps`, `-traffic`, `-tailscale`) | `anothaDev` | Vantage LuCI theme, live dashboard, and add-on tiles | [anothaDev/luci-theme-vantage](https://github.com/anothaDev/luci-theme-vantage) |
| `luci-theme-consola` | `Alexeiare21` | UniFi-inspired LuCI theme and live dashboard | [Alexeiare21/luci-theme-consola](https://github.com/Alexeiare21/luci-theme-consola) |
| `pangolin-cli` | `fosrl` | Repackaged upstream Pangolin Linux binaries (`v0.23.0`) | [fosrl/cli](https://github.com/fosrl/cli/releases/tag/0.23.0) |
| `darkmoon` | `kamikaonashi` | Native C `cake-autorate` implementation with integrated LuCI UI | [kamikaonashi/openwrt-package-darkmoon](https://github.com/kamikaonashi/openwrt-package-darkmoon) |
| `cake-autorate` / `luci-app-cake-autorate` | `deviantintegral` (`lynxthecat` upstream) | OpenWrt UCI/procd/LuCI packaging for `lynxthecat/cake-autorate` (`v3.2.2`) | [deviantintegral/cake-autorate-openwrt](https://github.com/deviantintegral/cake-autorate-openwrt) |