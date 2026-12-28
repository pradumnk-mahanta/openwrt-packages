/*
 * LuCI Network Topology — topology model, SVG wire geometry, HiDPI Canvas
 * optical-fiber flow beams, device discovery merge, and theme-aware panel.
 *
 * Topology model & flow mechanics adapted from luci-theme-carbon (Apache-2.0);
 * inherits active LuCI theme CSS variables and structure with self-contained fallbacks.
 */
'use strict';
'require baseclass';

/* ------------------------------------------------------------------
 * Helpers, i18n, formatting
 * ------------------------------------------------------------------ */
const t = function (s) {
	let out = (typeof window !== 'undefined' && typeof window._ === 'function')
		? (() => { try { return window._(s); } catch (e) { return s; } })()
		: s;
	if (typeof out !== 'string' || !out) out = String(s || '');
	const args = Array.prototype.slice.call(arguments, 1);
	let i = 0;
	return args.length ? out.replace(/%[sd]/g, (m) => (i < args.length ? String(args[i++]) : m)) : out;
};
const N_ = (s) => s;

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
	({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function h(tag, attrs, children) {
	const el = document.createElement(tag);
	if (attrs) {
		for (const k in attrs) {
			const v = attrs[k];
			if (v == null || v === false) continue;
			if (k === 'class') el.className = v;
			else if (k === 'html') el.innerHTML = v;
			else if (k === 'text') el.textContent = v;
			else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
			else el.setAttribute(k, v === true ? '' : v);
		}
	}
	if (children != null) {
		const list = Array.isArray(children) ? children : [children];
		list.forEach((c) => {
			if (c == null || c === false) return;
			el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
		});
	}
	return el;
}

const fmt = {
	bytes(n, perSec) {
		if (n == null || isNaN(n)) return ['—', ''];
		const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
		let i = 0;
		n = Math.max(0, +n);
		while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
		const s = (i === 0 || n >= 100) ? String(Math.round(n)) : n.toFixed(1).replace(/\.0$/, '');
		return [s, units[i] + (perSec ? '/s' : '')];
	},
	bytesStr(n, perSec) {
		const r = fmt.bytes(n, perSec);
		return r[1] ? r[0] + ' ' + r[1] : r[0];
	},
	duration(sec) {
		if (sec == null || isNaN(sec)) return '—';
		sec = Math.max(0, Math.floor(sec));
		const d = Math.floor(sec / 86400), hr = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
		if (d) return t('%dd %dh', d, hr);
		if (hr) return t('%dh %dm', hr, m);
		return m ? t('%d min', m) : t('<1 min');
	}
};

/* Lucide-aligned 24x24 line icons matching Outline's stroke language */
const ICONS = {
	globe: '<circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8M11.5 3a17 17 0 0 0 0 18M12.5 3a17 17 0 0 1 0 18"/>',
	router: '<rect x="2" y="14" width="20" height="6" rx="2"/><path d="M6.01 17H6M10.01 17H10M15 10v4M17.84 7.17a4 4 0 0 0-5.66 0M20.66 4.34a8 8 0 0 0-11.31 0"/>',
	wifi: '<path d="M12 20h.01M2 8.82a15 15 0 0 1 20 0M5 12.859a10 10 0 0 1 14 0M8.5 16.429a5 5 0 0 1 7 0"/>',
	ports: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10v4M10 10v4M14 10v4M18 10v4"/>',
	lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
	close: '<path d="M18 6 6 18M6 6l12 12"/>',
	search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
	laptop: '<path d="M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16"/>',
	phone: '<rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/>',
	tablet: '<rect width="16" height="20" x="4" y="2" rx="2" ry="2"/><path d="M12 18h.01"/>',
	pc: '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>',
	tv: '<rect width="20" height="15" x="2" y="7" rx="2" ry="2"/><polyline points="17 2 12 7 7 2"/>',
	speaker: '<rect width="16" height="20" x="4" y="2" rx="2"/><circle cx="12" cy="14" r="4"/><path d="M12 6h.01"/>',
	gamepad: '<line x1="6" x2="10" y1="11" y2="11"/><line x1="8" x2="8" y1="9" y2="13"/><line x1="15" x2="15.01" y1="12" y2="12"/><line x1="18" x2="18.01" y1="10" y2="10"/><path d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.006.052-.01.101-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258-.007-.05-.011-.1-.017-.151A4 4 0 0 0 17.32 5z"/>',
	printer: '<path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6"/><rect x="6" y="14" width="12" height="8" rx="1"/>',
	camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
	nas: '<rect width="20" height="8" x="2" y="2" rx="2" ry="2"/><rect width="20" height="8" x="2" y="14" rx="2" ry="2"/><line x1="6" x2="6.01" y1="6" y2="6"/><line x1="6" x2="6.01" y1="18" y2="18"/>',
	server: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8M8 10h8M12 17h.01"/>',
	ap: '<circle cx="12" cy="12" r="2"/><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8"/>',
	switch: '<rect x="2" y="8" width="20" height="8" rx="2"/><path d="M6 12h.01M9.5 12h.01M13 12h.01M16.5 12h.01M12 8V4M8 4h8"/>',
	projector: '<rect x="2" y="9" width="20" height="8" rx="2"/><circle cx="15" cy="13" r="2.2"/><path d="M6 13h3M6 17v2M18 17v2"/>',
	iot: '<rect width="16" height="16" x="4" y="4" rx="2"/><rect width="6" height="6" x="9" y="9" rx="1"/><path d="M15 2v2M15 20v2M2 15h2M2 9h2M20 15h2M20 9h2M9 2v2M9 20v2"/>',
	chevron: '<path d="m9 18 6-6-6-6"/>'
};

const icon = (name) =>
	'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
	(ICONS[name] || ICONS.laptop) + '</svg>';

/* ------------------------------------------------------------------
 * Constants & common object helpers
 * ------------------------------------------------------------------ */
const WIRELESS_NAME = /^(wlan\d|phy[0-9a-z]*-|ath\d|wl\d|ra\d|rai\d|rax\d|mld\d)/;
const BACKHAUL_WL_NAME = /(?:^|-)sta\d|\bsta\d+$|\.sta\d+$|(?:^|-)mesh\d/i;
const WAN_PROTO = /^(pppoe|ppp|pppoa|pptp|l2tp|qmi|mbim|ncm|modemmanager|3g|wwan|dslite|map|464xlat)$/;
const SOFTWIRE = /^(dslite|map|464xlat)$/;
const TUNNEL = /^(wireguard|openvpn|openconnect|openfortivpn|vpnc|sstp|gre|gretap|grev6|grev6tap|vti|vtiv6|xfrm|ipip|6in4|6to4|6rd|vxlan|vxlan6)$/;
const TUNNEL_DEV = /^(wireguard|tun|tap|ipip|ip6tnl|sit|gre|gretap|ip6gre|ip6gretap|vti|vti6|xfrm|vxlan)$/;
const IPV6_OVER = /^(6in4|6rd|6to4)$/;
const VLAN_DEV = /^(.+)\.\d{1,4}$/;
const MAC_RE = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/;
const IP_ADDR = /^(?:(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?|(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{0,4}::(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{0,4}(?:(?:\d{1,3}\.){3}\d{1,3})?)(?:\/\d{1,3})?)$/i;
const PLACEHOLDER_HOST = /^[-*?]+$/;
const MAX_LINES = 5;
const MAX_WIRED_PORTS = 8;
const MAX_NETWORKS = 6;
const MAX_BYTES_PER_SEC = 50e9;

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const arr = (v) => (Array.isArray(v) ? v : []);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const own = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);
const getOwn = (o, k) => (own(o, k) ? o[k] : undefined);
const normMac = (v) => {
	const s = String(v || '').trim().toLowerCase();
	return MAC_RE.test(s) && s !== '00:00:00:00:00:00' ? s : null;
};
const naturalCmp = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
const isBridgeDev = (d) => !!d && (d.type === 'bridge' || d.devtype === 'bridge') && Array.isArray(d['bridge-members']);
const ipNum = (ip) => String(ip || '').split('.').reduce((a, b) => a * 256 + (+b || 0), 0);
const cleanHostname = (s) => {
	const v = String(s || '').trim();
	return (!v || PLACEHOLDER_HOST.test(v) || IP_ADDR.test(v)) ? '' : v;
};

/* ------------------------------------------------------------------
 * Wireless summary + device merge helpers (parity with Carbon)
 * ------------------------------------------------------------------ */
const BAND_LABEL = Object.assign(Object.create(null), { '2g': '2.4 GHz', '5g': '5 GHz', '6g': '6 GHz', '60g': '60 GHz' });
const isDisabled = (v) => v === true || v === 1 || v === '1' || v === 'true';

function isApMode(ic, iw, on) {
	const mode = String((ic && ic.mode) || '').trim().toLowerCase();
	if (mode) return /^(?:ap(?:[-_]wds)?|master)$/.test(mode);
	if (on && iw && iw.mode) return /^(?:master\b|unknown$)/i.test(String(iw.mode).trim());
	return true;
}

function bandFromFreq(freq) {
	const f = Number(freq);
	if (!Number.isFinite(f) || f <= 0) return null;
	if (f >= 57000) return '60g';
	if (f >= 5925 && f <= 7125) return '6g';
	if (f >= 4900 && f < 5925) return '5g';
	if (f >= 2400 && f <= 2500) return '2g';
	return null;
}

function bandFromHwmode(hwmode) {
	const hw = String(hwmode || '').trim();
	if (!hw) return null;
	if (/ad/i.test(hw)) return '60g';
	if (/[bg]/i.test(hw)) return '2g';
	if (/^(?:11)?(?:a|na|ac|axa)$/i.test(hw)) return '5g';
	return null;
}

function radioBandInfo(cfg, iw) {
	cfg = cfg || {};
	const band = String(cfg.band || '').toLowerCase();
	if (band && BAND_LABEL[band]) return { key: band, label: BAND_LABEL[band] };
	const fk = iw ? bandFromFreq(iw.frequency) : null;
	if (fk) return { key: fk, label: BAND_LABEL[fk] };
	const hk = bandFromHwmode(cfg.hwmode);
	if (hk) return { key: hk, label: BAND_LABEL[hk] };
	const rawCh = cfg.channel && cfg.channel !== 'auto' && String(cfg.channel) !== '0' ? cfg.channel : (iw && iw.channel);
	const ch = parseInt(rawCh, 10);
	if (ch >= 1 && ch <= 14) return { key: '2g', label: '2.4 GHz' };
	if (ch >= 32 && ch <= 177) return { key: '5g', label: '5 GHz' };
	return { key: '', label: null };
}

function wirelessWidth(htmode) {
	const m = String(htmode || '').trim().match(/(?:^|\D)(80\+80|320|160|80|40|20)[+-]?$/);
	return m ? m[1] + ' MHz' : null;
}

function wirelessEncryption(enc, iwEnc) {
	const raw = String(enc || '').trim().toLowerCase();
	if (raw === 'none') return null;
	if (raw) {
		if (/^sae-mixed\b/.test(raw)) return 'WPA2/WPA3';
		if (/^sae\b/.test(raw)) return 'WPA3';
		if (/^psk-mixed\b/.test(raw)) return 'WPA/WPA2';
		if (/^psk2\b/.test(raw)) return 'WPA2';
		if (/^psk\b/.test(raw)) return 'WPA';
		if (/^owe\b/.test(raw)) return 'OWE';
		return raw.toUpperCase();
	}
	if (iwEnc && typeof iwEnc === 'object' && iwEnc.enabled) {
		const auth = Array.isArray(iwEnc.authentication) ? iwEnc.authentication.map((s) => String(s).toLowerCase()) : [];
		const wpa = Array.isArray(iwEnc.wpa) ? iwEnc.wpa : [];
		if (auth.indexOf('owe') >= 0) return 'OWE';
		if ((wpa.indexOf(2) >= 0 && wpa.indexOf(3) >= 0) || (auth.indexOf('psk') >= 0 && auth.indexOf('sae') >= 0)) return 'WPA2/WPA3';
		if (wpa.indexOf(3) >= 0 || auth.indexOf('sae') >= 0) return 'WPA3';
		if (wpa.indexOf(1) >= 0 && wpa.indexOf(2) >= 0) return 'WPA/WPA2';
		if (wpa.indexOf(2) >= 0) return 'WPA2';
		if (wpa.indexOf(1) >= 0) return 'WPA';
		if (Array.isArray(iwEnc.wep) && iwEnc.wep.length) return 'WEP';
	}
	return null;
}

function wirelessSummary(w, stations) {
	const hasStations = Array.isArray(stations);
	const perIf = hasStations ? new Map() : null;
	const allMacs = hasStations ? new Set() : null;
	if (hasStations) {
		stations.forEach((s) => {
			if (!s || !s.ifname) return;
			const mac = String(s.mac || '').toLowerCase();
			if (!MAC_RE.test(mac) || mac === '00:00:00:00:00:00') return;
			let set = perIf.get(s.ifname);
			if (!set) perIf.set(s.ifname, set = new Set());
			set.add(mac);
		});
	}
	const rows = [];
	if (w && typeof w === 'object') {
		Object.keys(w).sort().forEach((radio) => {
			const r = w[radio] || {}, cfg = r.config || {}, riw = r.iwinfo || null;
			const cfgCh = cfg.channel && cfg.channel !== 'auto' && String(cfg.channel) !== '0' ? String(cfg.channel) : null;
			const width = wirelessWidth(cfg.htmode);
			(r.interfaces || []).forEach((i) => {
				const ic = i.config || {}, iw = i.iwinfo || null;
				const on = !!r.up && !isDisabled(r.disabled) && !isDisabled(ic.disabled) && !isDisabled(cfg.disabled);
				if (!isApMode(ic, iw, on)) return;
				const b = radioBandInfo(cfg, iw || riw);
				const liveCh = on && (iw || riw) && Number((iw || riw).channel) > 0 ? String((iw || riw).channel) : null;
				const channel = cfgCh || liveCh;
				const rawSsid = ic.ssid != null && ic.ssid !== '' ? ic.ssid : (iw && iw.ssid ? iw.ssid : '');
				const ssid = rawSsid ? String(rawSsid) : '';
				const encryption = wirelessEncryption(ic.encryption, iw && iw.encryption);
				const meta = [channel ? 'CH ' + channel : null, width, encryption].filter(Boolean).join(' · ');
				const sub = [b.label, meta].filter(Boolean).join(' · ');
				const ifname = i.ifname || (iw && iw.ifname) || '';
				let clients = null;
				if (on && ifname && hasStations) {
					const set = perIf.get(ifname);
					clients = set ? set.size : 0;
					if (set) set.forEach((mac) => allMacs.add(mac));
				}
				rows.push({
					radio, ifname, ssid, hidden: !ssid,
					band: b.label, bandKey: b.key, channel, width, encryption,
					meta, sub, on, clients
				});
			});
		});
	}
	return { rows, totalClients: hasStations ? allMacs.size : null };
}

function apInterfaces(w) {
	const out = { ifnames: [], bands: {} };
	Object.keys(w || {}).forEach((radio) => {
		const r = w[radio] || {}, cfg = r.config || {}, riw = r.iwinfo || null;
		if (!r.up || isDisabled(r.disabled) || isDisabled(cfg.disabled)) return;
		(r.interfaces || []).forEach((i) => {
			const ic = i.config || {}, iw = i.iwinfo || null;
			const ifname = i.ifname || (iw && iw.ifname) || '';
			if (!ifname || isDisabled(ic.disabled) || !isApMode(ic, iw, true)) return;
			out.ifnames.push(ifname);
			out.bands[ifname] = radioBandInfo(cfg, iw || riw).label;
		});
	});
	return out;
}

function hasDefaultRoute(iface) {
	return (iface.route || []).some((r) => (r.target === '0.0.0.0' || r.target === '::') && r.mask === 0);
}

function parseArp(text, devices, ifs) {
	const gateways = new Set();
	(ifs || []).forEach((i) => {
		if (!i.up) return;
		(i.route || []).forEach((r) => {
			if (r.target !== '0.0.0.0' || r.mask !== 0 || !r.nexthop || r.nexthop === '0.0.0.0') return;
			[i.l3_device, i.device].forEach((d) => { if (d) gateways.add(d + '/' + r.nexthop); });
		});
	});
	return String(text || '').split('\n').slice(1).map((line) => line.trim().split(/\s+/)).filter((f) =>
		f.length >= 6 && (parseInt(f[2], 16) & 2) && MAC_RE.test(f[3].toLowerCase()) && f[3] !== '00:00:00:00:00:00' &&
		(!devices || devices.indexOf(f[5]) >= 0)
	).map((f) => ({ ip: f[0], mac: f[3].toLowerCase(), dev: f[5], gateway: gateways.has(f[5] + '/' + f[0]) }));
}

function lanDevices(ifs) {
	if (!Array.isArray(ifs)) return null;
	const groups = new Map();
	ifs.forEach((i) => {
		const dev = i.l3_device || i.device;
		if (!i.up || i.interface === 'loopback' || !dev || dev === 'lo') return;
		let g = groups.get(dev);
		if (!g) { g = { devices: new Set(), lan: false, wan: false, uplink: false }; groups.set(dev, g); }
		[i.l3_device, i.device].forEach((d) => { if (d) g.devices.add(d); });
		g.lan = g.lan || i.interface === 'lan';
		g.wan = g.wan || /^wan\d*(?:_\d+)?$/i.test(i.interface || '') || /^ppp/.test(i.proto || '') || /^ppp/.test(dev);
		g.uplink = g.uplink || hasDefaultRoute(i);
	});
	const all = Array.from(groups.values());
	const hasLan = ifs.some((i) => i.interface === 'lan');
	const local = all.filter((g) => g.lan || (!g.wan && (!g.uplink || !hasLan)));
	return Array.from(new Set(local.flatMap((g) => Array.from(g.devices))));
}

function mergeDevices(src) {
	src = src || {};
	const byMac = new Map(), list = [];
	const get = (mac) => {
		mac = String(mac || '').toLowerCase();
		if (!MAC_RE.test(mac) || mac === '00:00:00:00:00:00') return null;
		let d = byMac.get(mac);
		if (!d) {
			d = { macaddr: mac, hostname: '', ipaddr: '', ip6addr: '', expires: null, lease: false, active: false, wifi: null, wifiIfname: null, port: null, gateway: false };
			byMac.set(mac, d);
			list.push(d);
		}
		return d;
	};
	const firstAddr = (v) => String((Array.isArray(v) ? v[0] : v) || '').replace(/\/\d+$/, '');

	(src.leases || []).forEach((l) => {
		const d = get(l.macaddr);
		if (!d) return;
		d.hostname = d.hostname || cleanHostname(l.hostname);
		d.ipaddr = d.ipaddr || l.ipaddr || '';
		d.expires = l.expires;
		d.lease = true;
	});
	(src.leases6 || []).forEach((l) => {
		const name = cleanHostname(l.hostname);
		const d = (l.macaddr && get(l.macaddr)) || (name ? list.find((x) => x.hostname === name) : null);
		if (!d) return;
		d.ip6addr = d.ip6addr || firstAddr(l.ip6addrs || l.ip6addr);
		d.hostname = d.hostname || name;
		if (!d.lease) d.expires = l.expires;
		d.lease = true;
	});
	(src.arp || []).forEach((n) => {
		const d = get(n.mac);
		if (!d) return;
		d.ipaddr = d.ipaddr || n.ip;
		d.active = true;
		d.gateway = d.gateway || !!n.gateway;
	});
	(src.stations || []).forEach((st) => {
		const d = get(st.mac);
		if (!d) return;
		d.active = true;
		d.wifi = { band: (src.bands || {})[st.ifname] || null, signal: st.signal != null && st.signal < 0 ? st.signal : null };
		d.wifiIfname = st.ifname || null;
	});
	(src.fdbPorts || []).forEach((f) => {
		if (!f || !f.port) return;
		const d = get(f.mac);
		if (!d || d.wifi || d.gateway) return;
		d.active = true;
		d.port = f.port;
	});
	const hints = src.hints || {};
	list.forEach((d) => {
		const hint = hints[d.macaddr.toUpperCase()] || hints[d.macaddr];
		if (!hint) return;
		d.hostname = d.hostname || cleanHostname(hint.name);
		d.ipaddr = d.ipaddr || firstAddr(hint.ipaddrs || hint.ipv4);
		d.ip6addr = d.ip6addr || firstAddr(hint.ip6addrs || hint.ipv6);
	});
	return list.sort((a, b) => (!a.ipaddr - !b.ipaddr) || (ipNum(a.ipaddr) - ipNum(b.ipaddr)) || a.macaddr.localeCompare(b.macaddr));
}

function DeviceRates() { this.previous = null; }
DeviceRates.prototype.reset = function () { this.previous = null; };
DeviceRates.prototype.update = function (sample, now) {
	const invalid = () => { this.reset(); return null; };
	if (!sample || !Number.isFinite(now) || !Number.isFinite(sample.interval) || sample.interval < 5 ||
		!Array.isArray(sample.columns) || !Array.isArray(sample.data)) return invalid();
	const fields = ['mac', 'rx_bytes', 'tx_bytes'].map((k) => sample.columns.indexOf(k));
	if (fields.some((i) => i < 0)) return invalid();
	const identityIndex = sample.columns.indexOf('identity');
	const counters = new Map();
	for (const row of sample.data) {
		if (!Array.isArray(row)) return invalid();
		const mac = String(row[fields[0]] || '').toLowerCase();
		if (!MAC_RE.test(mac) || mac === '00:00:00:00:00:00') continue;
		const rx = row[fields[1]], tx = row[fields[2]];
		if (!Number.isSafeInteger(rx) || rx < 0 || !Number.isSafeInteger(tx) || tx < 0) return invalid();
		const old = counters.get(mac) || { rx: 0, tx: 0 };
		if (!Number.isSafeInteger(old.rx + rx) || !Number.isSafeInteger(old.tx + tx)) return invalid();
		const identity = identityIndex < 0 ? null : row[identityIndex];
		if (identityIndex >= 0 && (typeof identity !== 'string' || counters.has(mac))) return invalid();
		counters.set(mac, { rx: old.rx + rx, tx: old.tx + tx, identity });
	}
	if (this.previous && this.previous.source !== sample.source) this.reset();
	const rates = new Map(), previous = this.previous;
	const dt = previous ? (now - previous.time) / 1000 : 0;
	const continuous = previous && previous.interval === sample.interval && dt >= sample.interval && dt <= sample.interval * 2.5;
	if (continuous) counters.forEach((value, mac) => {
		const old = previous.counters.get(mac);
		if (old && value.identity === old.identity && value.rx >= old.rx && value.tx >= old.tx)
			rates.set(mac, { down: (value.rx - old.rx) / dt, up: (value.tx - old.tx) / dt });
	});
	if (!previous || dt <= 0 || dt >= sample.interval || previous.interval !== sample.interval)
		this.previous = { counters, interval: sample.interval, time: now, source: sample.source };
	return { rates, interval: sample.interval, seconds: continuous ? dt : null, source: sample.source };
};

/* ------------------------------------------------------------------
 * Network Topology Model
 * ------------------------------------------------------------------ */
function parseIPv4(s) {
	const m = typeof s === 'string' ? /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s) : null;
	if (!m) return null;
	const out = [];
	for (let i = 1; i <= 4; i++) {
		if ((m[i].length > 1 && m[i][0] === '0') || +m[i] > 255) return null;
		out.push(+m[i]);
	}
	return out;
}

function parseSpeed(s) {
	const m = /^(\d+)([FH])?/.exec(String(s == null ? '' : s));
	if (!m || +m[1] <= 0) return null;
	return { mbps: +m[1], duplex: m[2] === 'H' ? 'half' : (m[2] === 'F' ? 'full' : null) };
}

function formatSpeed(sp) {
	if (!sp || !sp.mbps) return '';
	const v = sp.mbps >= 1000 ? (sp.mbps / 1000) + 'G' : sp.mbps + 'M';
	return v + (sp.duplex === 'full' ? ' FD' : sp.duplex === 'half' ? ' HD' : '');
}

function wifiGen(htmode, bandKey) {
	const s = String(htmode || '').toUpperCase();
	if (/^EHT/.test(s)) return 'Wi-Fi 7';
	if (/^HE/.test(s)) return bandKey === '6g' ? 'Wi-Fi 6E' : 'Wi-Fi 6';
	if (/^VHT/.test(s)) return 'Wi-Fi 5';
	if (/^HT/.test(s)) return 'Wi-Fi 4';
	return null;
}

function deviceModel(board) {
	board = obj(board);
	const model = String(board.model || '').trim();
	const m = /^([^,]+),(.+)$/.exec(String(board.board_name || ''));
	if (m && (!model || /Qualcomm Technologies|\bRDP\d|reference board|\bEVB\b|\bRFB\b/i.test(model)))
		return m[1].charAt(0).toUpperCase() + m[1].slice(1) + ' ' + m[2].toUpperCase();
	return model || String(board.board_name || '');
}

function isWirelessDev(name, dev, knownNames) {
	if (knownNames && knownNames.has(name)) return true;
	if (dev && (dev.devtype === 'wlan' || dev.wireless === true)) return true;
	return WIRELESS_NAME.test(String(name || ''));
}

function wirelessNamesFrom(w) {
	const names = new Set();
	const src = obj(w);
	Object.keys(src).forEach((r) => {
		arr(obj(getOwn(src, r)).interfaces).forEach((i) => {
			const n = i && (i.ifname || (i.iwinfo && i.iwinfo.ifname));
			if (typeof n === 'string' && n) names.add(n);
		});
	});
	return names;
}

function backhaulWirelessNamesFrom(w) {
	const names = new Set();
	const src = obj(w);
	Object.keys(src).forEach((r) => {
		arr(obj(getOwn(src, r)).interfaces).forEach((i) => {
			if (!i) return;
			const cfgMode = String(obj(i.config).mode || '').toLowerCase();
			const iwMode = String(obj(i.iwinfo).mode || '');
			if (cfgMode !== 'sta' && cfgMode !== 'mesh' && iwMode !== 'Client' && iwMode !== 'Mesh Point') return;
			const n = i.ifname || (i.iwinfo && i.iwinfo.ifname);
			if (typeof n === 'string' && n) names.add(n);
		});
	});
	return names;
}

function isWirelessBackhaul(name, bhNames) {
	return !!((bhNames && bhNames.has(name)) || BACKHAUL_WL_NAME.test(String(name || '')));
}

function isExplicitWan(i) {
	return !!(i && i.interface && i.interface !== 'loopback' && (/wan/i.test(i.interface) || WAN_PROTO.test(i.proto || '')));
}

function hasLanPeer(i, ifs) {
	if (!i || !i.interface || /^lan$/i.test(i.interface)) return false;
	const l3 = i.l3_device || i.device || '';
	return arr(ifs).some((x) => {
		if (!x || x === i || !x.interface || x.interface === 'loopback') return false;
		if (!/^lan$/i.test(x.interface)) return false;
		const xl3 = x.l3_device || x.device || '';
		return !l3 || !xl3 || xl3 !== l3;
	});
}

function routeMetric(i, r) {
	let m = r.metric != null ? +r.metric : +i.metric;
	m = Number.isFinite(m) ? m : 0;
	return r.target === '::' && m === 0 ? 1024 : m;
}

function mainTable(i, r) {
	const tbl = r.table != null ? r.table : i[r.target === '::' ? 'ip6table' : 'ip4table'];
	return tbl == null || tbl === '' || tbl === 'main' || tbl === 254 || tbl === '254';
}

function defaultRoutes(i) {
	return arr(i && i.route)
		.filter((r) => r && (r.mask === 0 || r.mask === '0') && (r.target === '0.0.0.0' || r.target === '::') && mainTable(i, r))
		.sort((a, b) => (a.target === '::') - (b.target === '::') || routeMetric(i, a) - routeMetric(i, b));
}

function defRoute(i) {
	return defaultRoutes(i)[0] || null;
}

function normalizeGateways(list) {
	return arr(list).map((e) => {
		if (!e || typeof e !== 'object') return null;
		const mac = normMac(e.mac || e.macaddr);
		if (!mac) return null;
		const ip = typeof e.ip === 'string' && e.ip ? e.ip : (typeof e.ipaddr === 'string' && e.ipaddr ? e.ipaddr : null);
		const dev = typeof e.dev === 'string' && e.dev ? e.dev : null;
		return { ip, dev, mac };
	}).filter(Boolean);
}

const wanRank = (i) => (/^wan$/.test(i.interface) ? 0 : /^wan6$/.test(i.interface) ? 1 : /wan/i.test(i.interface) ? 2 : WAN_PROTO.test(i.proto || '') ? 3 : 4);
const upIfaces = (ifs) => arr(ifs).filter((i) => i && i.up && i.interface && i.interface !== 'loopback' && (i.l3_device || i.device));
const cidrs = (list) => arr(list).map((a) => (a && a.address && a.mask != null ? a.address + '/' + a.mask : null)).filter(Boolean);

function isSharedSwitchPort(switches, port) {
	const sw = getOwn(switches, port);
	return !!(sw && arr(sw.ports).length > 1);
}

function uplinkPortSet(uplinks) {
	const set = new Set();
	arr(uplinks).forEach((u) => {
		if (u && u.port && (u.defaultRoute || u.isWan)) set.add(u.port);
	});
	return set;
}

function isTunnelIface(i, devs) {
	const d = getOwn(devs, i.l3_device || i.device);
	return TUNNEL.test(i.proto || '') || !!(d && (TUNNEL_DEV.test(d.devtype || '') || d.type === 'tunnel'));
}

function rankRouted(up, devs, kernel) {
	const taken = Object.create(null);
	arr(kernel).forEach((x) => {
		if (x && (x.family === 4 || x.family === 6) && typeof x.dev === 'string') {
			const fk = x.family === 6 ? 1 : 0;
			if (!own(taken, fk)) taken[fk] = x.dev;
		}
	});
	return up.map((i, n) => {
		const r = defRoute(i);
		if (!r) return null;
		const sw = SOFTWIRE.test(i.proto || '');
		const family = r.target === '::' ? 1 : 0;
		return {
			i, tunnel: !sw && isTunnelIface(i, devs), softwire: sw, family,
			metric: routeMetric(i, r), taken: getOwn(taken, family) === (i.l3_device || i.device) ? 0 : 1,
			wan: wanRank(i), n
		};
	}).filter(Boolean).sort((a, b) =>
		a.tunnel - b.tunnel || a.family - b.family || a.metric - b.metric || a.taken - b.taken || a.wan - b.wan || a.n - b.n
	);
}

function ridingTunnel(ifs, ranked, devs, kernel) {
	if (Array.isArray(kernel)) {
		const pick = (fam) => kernel.find((x) => x && x.family === fam && finite(x.metric));
		const k = pick(4) || pick(6);
		if (!k || typeof k.dev !== 'string') return null;
		const iface = upIfaces(ifs).find((x) => (x.l3_device || x.device) === k.dev && !SOFTWIRE.test(x.proto || '') && isTunnelIface(x, devs));
		return iface ? { i: iface, metric: k.metric } : null;
	}
	const fam = ranked.some((r) => r.family === 0) ? 0 : 1;
	const sameFam = ranked.filter((r) => r.family === fam);
	const tun = sameFam.find((r) => r.tunnel);
	const line = sameFam.find((r) => !r.tunnel);
	return tun && (!line || tun.metric < line.metric) ? { i: tun.i, metric: tun.metric } : null;
}

function groupLines(ifs, devs, kernel) {
	const ranked = rankRouted(upIfaces(ifs), devs, kernel);
	let main = ranked[0];
	if (!main) return { groups: [], ranked };
	const at = main.metric;
	const rider = main.tunnel ? null : ridingTunnel(ifs, ranked, devs, kernel);
	if (main.softwire)
		main = ranked.find((r) => !r.tunnel && !r.softwire && r.family === 1) || main;

	const groups = [];
	const add = (g, r) => {
		g.members.push(r.i);
		g.l3.push(r.i.l3_device || r.i.device);
		if (r.family === 0 && typeof r.i.device === 'string') g.dev4.push(r.i.device);
	};
	const start = (r, m) => {
		const g = { r, members: [], metric: m, l3: [], dev4: [] };
		add(g, r);
		groups.push(g);
	};
	start(main, at);
	groups[0].tunnel = rider;
	ranked.forEach((r) => {
		if (r === main || r.softwire || r.tunnel) return;
		const l3 = r.i.l3_device || r.i.device;
		const g = groups.find((x) => x.l3.indexOf(l3) >= 0 || (r.family === 1 && x.dev4.indexOf(l3) >= 0));
		if (g) add(g, r);
		else start(r, r.metric);
	});
	if (groups.length === 1) {
		ranked.forEach((r) => {
			if (r !== main && r.tunnel && r.family === 1 && IPV6_OVER.test(r.i.proto || '')) add(groups[0], r);
		});
	}
	return { groups, ranked };
}

function lineNat(x) {
	if (!x || !x.isWan) return null;
	const kinds = arr(x.ipv4).map((a) => {
		const o = parseIPv4(String(a).split('/')[0]);
		if (!o) return null;
		if (o[0] === 10 || (o[0] === 172 && o[1] >= 16 && o[1] <= 31) || (o[0] === 192 && o[1] === 168)) return 'private';
		return o[0] === 100 && o[1] >= 64 && o[1] <= 127 ? 'shared' : null;
	});
	return kinds.length && kinds.every(Boolean) ? kinds[0] : null;
}

function buildLine(pick, devs, wlNames, via, ifs) {
	devs = obj(devs);
	const l3 = pick.l3_device || pick.device || null;
	const under = pick.proto === 'pppoe' && typeof pick.device === 'string' && pick.device !== l3 && getOwn(devs, pick.device) ? pick.device : null;
	let dev = under || l3, d = dev ? (getOwn(devs, dev) || null) : null, port = dev;
	const vm = VLAN_DEV.exec(dev || '');
	const vmBase = vm ? getOwn(devs, vm[1]) : null;
	const br = isBridgeDev(d) ? d : (isBridgeDev(vmBase) ? vmBase : null);
	if (br) {
		const members = br['bridge-members'];
		const wired = members.filter((m) => !isWirelessDev(m, getOwn(devs, m), wlNames));
		const eth = wired.filter((m) => { const md = getOwn(devs, m); return md && md.devtype === 'ethernet'; });
		const lit = (m) => { const md = getOwn(devs, m); return md && md.carrier === true; };
		const known = typeof via === 'string' && members.indexOf(via) >= 0 ? via : null;
		if (!known && wired.length > 1) {
			port = null;
		}
		else {
			const next = known || eth.find(lit) || wired.find(lit) || eth[0] || wired[0] || members[0];
			if (next) { dev = next; d = getOwn(devs, dev) || null; }
			port = known || (wired.length === 1 ? wired[0] : null);
		}
	}

	const parentDev = !br && vm ? (getOwn(devs, vm[1]) || null) : null;
	const linkDev = d && parseSpeed(d.speed) ? d : (parentDev || d);

	let statsDev = dev;
	if (!under && d && d.devtype === 'dsa' && d['hw-tc-offload'] && typeof d.conduit === 'string' && getOwn(devs, d.conduit)) {
		const sharedConduit = Object.keys(devs).some((n) => {
			if (n === dev) return false;
			const od = getOwn(devs, n);
			return od && od.conduit === d.conduit;
		});
		if (!sharedConduit) statsDev = d.conduit;
	}

	const route = defRoute(pick);
	const hop = route && route.nexthop;
	const res = {
		iface: pick.interface,
		l3dev: l3,
		dev,
		port,
		statsDev,
		isWan: isExplicitWan(pick) || (!!route && hasLanPeer(pick, ifs)),
		proto: pick.proto || null,
		up: !!pick.up,
		carrier: d ? d.carrier !== false : null,
		speed: linkDev ? parseSpeed(linkDev.speed) : null,
		ipv4: cidrs(pick['ipv4-address']),
		ipv6: cidrs(pick['ipv6-address']),
		gateway: hop && hop !== '0.0.0.0' && hop !== '::' ? hop : null,
		defaultRoute: !!route,
		metric: route ? routeMetric(pick, route) : null,
		dns: arr(pick['dns-server']).filter((s) => typeof s === 'string'),
		ifaces: [pick.interface],
		tunnel: null,
		nat: null,
		rate: null
	};
	res.nat = lineNat(res);
	return res;
}

function absorbLine(x, g) {
	const more = (dst, src) => src.forEach((v) => { if (dst.indexOf(v) < 0) dst.push(v); });
	g.members.slice(1).forEach((i) => {
		more(x.ipv4, cidrs(i['ipv4-address']));
		more(x.ipv6, cidrs(i['ipv6-address']));
		more(x.dns, arr(i['dns-server']).filter((v) => typeof v === 'string'));
	});
	x.metric = g.metric;
	x.ifaces = g.members.map((i) => i.interface);
	x.nat = lineNat(x);
	return x;
}

function ownConduits(lines) {
	const shared = lines.map((x, k) =>
		lines.some((y, j) => j !== k && x.statsDev && (y.statsDev === x.statsDev || y.dev === x.statsDev))
	);
	lines.forEach((x, k) => {
		if (!shared[k]) return;
		if (x.statsDev !== x.dev) x.statsDev = x.dev;
		else if (x.statsDev !== x.l3dev) x.statsDev = x.l3dev;
	});
	return lines;
}

function collectOwnMacs(devs, wireless) {
	const set = new Set();
	const dSrc = obj(devs);
	Object.keys(dSrc).forEach((n) => { const m = normMac(obj(getOwn(dSrc, n)).macaddr); if (m) set.add(m); });
	const wSrc = obj(wireless);
	Object.keys(wSrc).forEach((r) => {
		arr(obj(getOwn(wSrc, r)).interfaces).forEach((i) => {
			const m1 = normMac(obj(i && i.config).macaddr);
			const m2 = normMac(obj(i && i.iwinfo).bssid);
			if (m1) set.add(m1);
			if (m2) set.add(m2);
		});
	});
	return set;
}

function resolveUplinks(ifs, devs, wlNames, kernel, fdb, gwMac, bhNames, gateways) {
	devs = obj(devs);
	gwMac = normMac(gwMac);
	const gwList = normalizeGateways(gateways);
	const { groups, ranked } = groupLines(ifs, devs, kernel);
	const skipIfaces = new Set();
	const skipDevs = new Set();
	const recordSkip = (u) => {
		if (!u) return;
		if (u.iface) skipIfaces.add(u.iface);
		arr(u.ifaces).forEach((n) => skipIfaces.add(n));
		if (u.l3dev) skipDevs.add(u.l3dev);
		if (u.dev) skipDevs.add(u.dev);
		if (u.tunnel) {
			if (u.tunnel.iface) skipIfaces.add(u.tunnel.iface);
			if (u.tunnel.dev) skipDevs.add(u.tunnel.dev);
		}
	};

	if (!groups.length) {
		const pickWan = (list) =>
			list.find((i) => /^wan$/.test(i.interface)) ||
			list.find((i) => /^wan6$/.test(i.interface)) ||
			list.find((i) => /wan/i.test(i.interface)) ||
			list.find((i) => WAN_PROTO.test(i.proto || '')) || null;
		const up = upIfaces(ifs);
		const allNonLo = arr(ifs).filter((i) => i && i.interface && i.interface !== 'loopback');
		const pick = pickWan(up) || pickWan(allNonLo) || up[0] || null;
		const allUplinks = pick ? [buildLine(pick, devs, wlNames, null, ifs)] : [];
		allUplinks.forEach(recordSkip);
		return { uplinks: allUplinks, allUplinks, overflowUplinks: 0, skipIfaces, skipDevs };
	}

	const matchGwMac = (g, idx) => {
		const hops = [];
		arr(g && g.members).forEach((i) => {
			if (!i) return;
			const ifDevs = [i.l3_device, i.device].filter((d) => typeof d === 'string' && d);
			defaultRoutes(i).forEach((r) => {
				const hop = r && r.nexthop && r.nexthop !== '0.0.0.0' && r.nexthop !== '::' ? r.nexthop : null;
				if (hop) hops.push({ hop, ifDevs });
			});
		});
		if (gwList.length && hops.length) {
			for (let k = 0; k < hops.length; k++) {
				const { hop, ifDevs } = hops[k];
				const exact = gwList.find((e) => e.ip === hop && e.dev && ifDevs.indexOf(e.dev) >= 0);
				if (exact) return exact.mac;
			}
			for (let k = 0; k < hops.length; k++) {
				const { hop } = hops[k];
				const byIp = gwList.find((e) => e.ip === hop && !e.dev);
				if (byIp) return byIp.mac;
			}
		}
		return idx === 0 ? gwMac : null;
	};

	const gwVia = (l3, mac) => {
		if (!mac || !Array.isArray(fdb)) return null;
		const vm = VLAN_DEV.exec(l3 || '');
		const br = vm ? vm[1] : l3;
		let best = null;
		fdb.forEach((h) => {
			if (!h || normMac(h.mac) !== mac || h.bridge !== br) return;
			if (typeof h.port !== 'string' || !h.port) return;
			if (isWirelessDev(h.port, getOwn(devs, h.port), wlNames) && !isWirelessBackhaul(h.port, bhNames)) return;
			const seen = finite(h.seen) && h.seen >= 0 ? h.seen : Infinity;
			if (!best || seen < best.seen) best = { port: h.port, seen };
		});
		return best ? best.port : null;
	};

	const allUplinks = ownConduits(groups.map((g, idx) => {
		const l3 = g.r.i.l3_device || g.r.i.device;
		const x = absorbLine(buildLine(g.r.i, devs, wlNames, gwVia(l3, matchGwMac(g, idx)), ifs), g);
		if (idx === 0 && g.tunnel && g.tunnel.i) {
			const ti = g.tunnel.i;
			x.tunnel = {
				iface: ti.interface,
				proto: ti.proto && ti.proto !== 'none' ? ti.proto : null,
				dev: ti.l3_device || ti.device,
				metric: g.tunnel.metric,
				rate: null
			};
		}
		return x;
	}));

	ranked.forEach((r) => {
		if (!r || !r.i) return;
		if (r.i.interface) skipIfaces.add(r.i.interface);
		const rl3 = r.i.l3_device || r.i.device;
		if (rl3) skipDevs.add(rl3);
		if (typeof r.i.device === 'string' && r.i.device) skipDevs.add(r.i.device);
	});
	allUplinks.forEach(recordSkip);

	return {
		uplinks: allUplinks.slice(0, MAX_LINES),
		allUplinks,
		overflowUplinks: Math.max(0, allUplinks.length - MAX_LINES),
		skipIfaces,
		skipDevs
	};
}

function resolveWiredFdb(opts, includeSharedSwitch) {
	opts = opts || {};
	if (!Array.isArray(opts.fdb) || opts.crowded) return [];
	const devs = obj(opts.devs);
	const switches = obj(opts.switches);
	const wlNames = wirelessNamesFrom(opts.wireless);
	const bhNames = backhaulWirelessNamesFrom(opts.wireless);
	const ownMacs = opts.ownMacs || collectOwnMacs(devs, opts.wireless);
	const gwMac = normMac(opts.gwMac);
	const gwList = normalizeGateways(opts.gateways);
	const gwMacs = new Set();
	if (gwMac) gwMacs.add(gwMac);
	gwList.forEach((e) => gwMacs.add(e.mac));
	arr(opts.devices).forEach((d) => {
		if (d && d.gateway) {
			const m = normMac(d.macaddr);
			if (m) gwMacs.add(m);
		}
	});
	const uplinks = Array.isArray(opts.uplinks)
		? opts.uplinks
		: resolveUplinks(opts.ifs, devs, wlNames, opts.routes || null, opts.fdb, gwMac, bhNames, gwList).allUplinks;
	const uplinkPorts = uplinkPortSet(uplinks);
	const byMac = new Map();
	opts.fdb.forEach((h) => {
		const mac = h && normMac(h.mac);
		if (!mac || ownMacs.has(mac) || gwMacs.has(mac)) return;
		if (!h.port || typeof h.port !== 'string') return;
		const seen = finite(h.seen) && h.seen >= 0 ? h.seen : null;
		const prev = byMac.get(mac);
		if (prev && (seen == null || (prev.seen != null && prev.seen <= seen))) return;
		byMac.set(mac, { mac, port: h.port, seen });
	});
	const out = [];
	byMac.forEach((x) => {
		if (isWirelessDev(x.port, getOwn(devs, x.port), wlNames)) return;
		if (uplinkPorts.has(x.port)) return;
		if (!includeSharedSwitch && isSharedSwitchPort(switches, x.port)) return;
		out.push({ mac: x.mac, port: x.port });
	});
	return out;
}

function resolveFdbPorts(opts) {
	return resolveWiredFdb(opts, false);
}

function fdbCoversWiredLan(ifs, devs, wlNames, skipIfaces, mode) {
	const isBackedByBridge = (name) => {
		const d = getOwn(devs, name);
		if (isBridgeDev(d)) return true;
		const vm = VLAN_DEV.exec(name || '');
		return !!(vm && isBridgeDev(getOwn(devs, vm[1])));
	};
	const hasNamedLan = ifs.some((i) => i && i.up && /^lan$/i.test(i.interface || ''));
	const clientDevs = [];
	ifs.forEach((i) => {
		if (!i || !i.up || !i.interface || i.interface === 'loopback') return;
		const dev = i.l3_device || i.device || '';
		if (!dev || dev === 'lo') return;
		if (isExplicitWan(i) || isTunnelIface(i, devs) || isWirelessDev(dev, getOwn(devs, dev), wlNames)) return;
		if (skipIfaces.has(i.interface) && !/^lan$/i.test(i.interface) && !(mode === 'ap' && !hasNamedLan)) return;
		clientDevs.push(dev);
	});
	return clientDevs.length > 0 && clientDevs.every(isBackedByBridge);
}

function activePhysicalLanPorts(devs, wlNames, uplinkPorts, switches, allUplinks) {
	devs = obj(devs);
	switches = obj(switches);
	const conduits = new Set();
	Object.keys(devs).forEach((n) => {
		const c = obj(getOwn(devs, n)).conduit;
		if (typeof c === 'string') conduits.add(c);
	});

	const switchDevs = new Set();
	Object.keys(switches).forEach((k) => {
		switchDevs.add(k);
		const vm = VLAN_DEV.exec(k);
		if (vm) switchDevs.add(vm[1]);
		const sd = getOwn(devs, k);
		if (sd && typeof sd.parent === 'string' && sd.parent) switchDevs.add(sd.parent);
	});

	const uplinkBridgeNames = new Set();
	const uplinkVlanParents = new Set();
	arr(allUplinks).forEach((u) => {
		if (!u || (!u.defaultRoute && !u.isWan)) return;
		[u.port, u.dev, u.l3dev].forEach((name) => {
			if (typeof name !== 'string' || !name) return;
			const d = getOwn(devs, name);
			if (isBridgeDev(d)) uplinkBridgeNames.add(name);
			const vm = VLAN_DEV.exec(name);
			if (vm) {
				const bd = getOwn(devs, vm[1]);
				if (isBridgeDev(bd)) uplinkBridgeNames.add(vm[1]);
				else uplinkVlanParents.add(vm[1]);
			}
			if (d && typeof d.parent === 'string' && d.parent) {
				const pd = getOwn(devs, d.parent);
				if (isBridgeDev(pd)) uplinkBridgeNames.add(d.parent);
				else uplinkVlanParents.add(d.parent);
			}
		});
	});

	const nonUplinkBridgeMembers = new Set();
	Object.keys(devs).forEach((n) => {
		if (uplinkBridgeNames.has(n)) return;
		const d = getOwn(devs, n);
		if (isBridgeDev(d)) {
			d['bridge-members'].forEach((m) => { if (typeof m === 'string') nonUplinkBridgeMembers.add(m); });
		}
	});

	const out = [];
	Object.keys(devs).forEach((n) => {
		const d = obj(getOwn(devs, n));
		if (typeof d.parent === 'string' || conduits.has(n) || uplinkPorts.has(n) || switchDevs.has(n)) return;
		if (uplinkVlanParents.has(n) && !nonUplinkBridgeMembers.has(n)) return;
		const isPort = d.devtype === 'dsa' || (d.devtype === 'ethernet' && arr(d['link-supported']).length > 0);
		if (!isPort || isWirelessDev(n, d, wlNames)) return;
		if (d.carrier !== true) return;
		out.push({ port: n, speed: parseSpeed(d.speed), carrier: true });
	});
	return out.sort((a, b) => naturalCmp(a.port, b.port));
}

function updateRates(prevMap, devs, now) {
	const next = new Map();
	const rates = new Map();
	if (!finite(now)) return { next, rates };
	const prevBase = prevMap instanceof Map ? prevMap : null;
	devs = obj(devs);
	Object.keys(devs).forEach((name) => {
		const devObj = getOwn(devs, name);
		const s = devObj && devObj.statistics;
		if (!s || !finite(s.rx_bytes) || !finite(s.tx_bytes) || s.rx_bytes < 0 || s.tx_bytes < 0) return;
		const cur = { rx: s.rx_bytes, tx: s.tx_bytes, at: now };
		const prev = prevBase ? prevBase.get(name) : null;
		if (prev) {
			const dt = (now - prev.at) / 1000;
			if (dt >= 0 && dt < 1) { next.set(name, prev); return; }
			if (dt >= 1 && dt <= 15 && cur.rx >= prev.rx && cur.tx >= prev.tx) {
				const rx = (cur.rx - prev.rx) / dt;
				const tx = (cur.tx - prev.tx) / dt;
				if (rx <= MAX_BYTES_PER_SEC && tx <= MAX_BYTES_PER_SEC) rates.set(name, { rx, tx });
			}
		}
		next.set(name, cur);
	});
	return { next, rates };
}

function summarizeDevice(d, deviceRates, fallbackRate) {
	const mac = normMac(d && d.macaddr);
	const dr = mac && deviceRates ? deviceRates.get(mac) : null;
	const rate = dr && finite(dr.down) && finite(dr.up)
		? { down: dr.down, up: dr.up }
		: (fallbackRate && finite(fallbackRate.down) && finite(fallbackRate.up)
			? { down: fallbackRate.down, up: fallbackRate.up }
			: null);
	return {
		macaddr: mac || String((d && d.macaddr) || '').toLowerCase(),
		hostname: cleanHostname(d && d.hostname),
		ipaddr: (d && d.ipaddr) || '',
		ip6addr: (d && d.ip6addr) || '',
		expires: d ? d.expires : null,
		lease: !!(d && d.lease),
		active: !!(d && d.active),
		wifi: d && d.wifi ? { band: d.wifi.band || null, signal: d.wifi.signal != null ? d.wifi.signal : null } : null,
		wifiIfname: (d && d.wifiIfname) || null,
		port: (d && d.port) || null,
		rate
	};
}

function buildRadios(wireless, stations, devRates, devices, deviceRates, ownMacs) {
	const summary = wirelessSummary(wireless, stations);
	const radioMap = new Map();
	summary.rows.forEach((row) => {
		const rawRadio = obj(wireless && getOwn(wireless, row.radio));
		const cfg = obj(rawRadio.config);
		let grp = radioMap.get(row.radio);
		if (!grp) {
			grp = {
				id: row.radio,
				band: row.band,
				bandKey: row.bandKey,
				channel: row.channel,
				width: row.width,
				gen: wifiGen(cfg.htmode, row.bandKey),
				up: false,
				ifnames: [],
				totalClients: null,
				rate: null,
				ssids: []
			};
			radioMap.set(row.radio, grp);
		}
		else {
			if (!grp.band && row.band) grp.band = row.band;
			if (!grp.bandKey && row.bandKey) grp.bandKey = row.bandKey;
			if (!grp.channel && row.channel) grp.channel = row.channel;
			if (!grp.width && row.width) grp.width = row.width;
			if (!grp.gen || (grp.bandKey === '6g' && grp.gen === 'Wi-Fi 6'))
				grp.gen = wifiGen(cfg.htmode, grp.bandKey) || grp.gen;
		}
		if (row.on) grp.up = true;
		if (row.ifname) grp.ifnames.push(row.ifname);
		const sr = row.ifname ? devRates.get(row.ifname) : null;
		const sRate = sr ? { down: sr.tx, up: sr.rx } : null;
		if (sRate) {
			grp.rate = grp.rate
				? { down: grp.rate.down + sRate.down, up: grp.rate.up + sRate.up }
				: { down: sRate.down, up: sRate.up };
		}
		if (row.on && row.clients != null)
			grp.totalClients = (grp.totalClients == null ? 0 : grp.totalClients) + row.clients;
		const rawClients = (row.on && row.ifname && Array.isArray(devices))
			? devices.filter((d) => d && d.wifi && d.wifiIfname === row.ifname && (!ownMacs || !ownMacs.has(normMac(d.macaddr))))
			: [];
		const ssidDevices = rawClients.map((d) => summarizeDevice(d, deviceRates, rawClients.length === 1 ? sRate : null));
		grp.ssids.push({
			ifname: row.ifname,
			ssid: row.ssid,
			hidden: row.hidden,
			band: row.band,
			bandKey: row.bandKey,
			encryption: row.encryption,
			open: row.on && !row.encryption,
			on: row.on,
			clients: row.clients,
			rate: sRate,
			devices: ssidDevices
		});
	});
	return Array.from(radioMap.values());
}

function normalizeConfig(raw) {
	const src = obj(raw);
	const settingsSrc = obj(src.settings);
	const toBool = (v, fb) => (v == null ? fb : (v === true || v === 1 || v === '1' || v === 'true'));
	const normRole = (v, allowClient) => {
		const r = String(v || '').trim().toLowerCase();
		if (r === 'ap' || r === 'switch') return r;
		return allowClient && r === 'client' ? 'client' : null;
	};
	const normParent = (v) => {
		const s = String(v || '').trim();
		if (!s) return '';
		const pm = /^port:([A-Za-z0-9_.-]{1,15})$/.exec(s);
		if (pm && pm[1] !== '.' && pm[1] !== '..') return 'port:' + pm[1];
		return normMac(s) || '';
	};
	const nodes = [];
	const seenMac = new Set();
	arr(src.nodes).forEach((n) => {
		const o = obj(n);
		const mac = normMac(o.mac);
		const role = normRole(o.role, true);
		if (!mac || !role || seenMac.has(mac)) return;
		seenMac.add(mac);
		const label = String(o.label || '').trim().slice(0, 48);
		let parent = normParent(o.parent);
		if (parent === mac) parent = '';
		nodes.push({ mac, role, label, parent });
	});
	const ports = [];
	const seenPort = new Set();
	arr(src.ports).forEach((p) => {
		const o = obj(p);
		const port = typeof o.port === 'string' ? o.port.trim() : '';
		const role = normRole(o.role, false);
		if (!port || !/^[A-Za-z0-9_.-]{1,15}$/.test(port) || port === '.' || port === '..' || !role || seenPort.has(port)) return;
		seenPort.add(port);
		const label = String(o.label || '').trim().slice(0, 48);
		ports.push({ port, role, label });
	});
	return {
		settings: {
			single_ap_fallback: toBool(settingsSrc.single_ap_fallback, false),
			show_offline: toBool(settingsSrc.show_offline, true)
		},
		nodes,
		ports
	};
}

function availableLanPorts(ifs, devs, wireless, switches, allUplinks) {
	devs = obj(devs);
	switches = obj(switches);
	const wlNames = wirelessNamesFrom(wireless);
	const uplinkPorts = uplinkPortSet(allUplinks);
	const conduits = new Set();
	Object.keys(devs).forEach((n) => {
		const c = obj(getOwn(devs, n)).conduit;
		if (typeof c === 'string') conduits.add(c);
	});
	const switchDevs = new Set();
	Object.keys(switches).forEach((k) => {
		switchDevs.add(k);
		const vm = VLAN_DEV.exec(k);
		if (vm) switchDevs.add(vm[1]);
		const sd = getOwn(devs, k);
		if (sd && typeof sd.parent === 'string' && sd.parent) switchDevs.add(sd.parent);
	});
	const uplinkBridgeNames = new Set();
	const uplinkVlanParents = new Set();
	arr(allUplinks).forEach((u) => {
		if (!u || (!u.defaultRoute && !u.isWan)) return;
		[u.port, u.dev, u.l3dev].forEach((name) => {
			if (typeof name !== 'string' || !name) return;
			const d = getOwn(devs, name);
			if (isBridgeDev(d)) uplinkBridgeNames.add(name);
			const vm = VLAN_DEV.exec(name);
			if (vm) {
				if (isBridgeDev(getOwn(devs, vm[1]))) uplinkBridgeNames.add(vm[1]);
				else uplinkVlanParents.add(vm[1]);
			}
			if (d && typeof d.parent === 'string' && d.parent) {
				if (isBridgeDev(getOwn(devs, d.parent))) uplinkBridgeNames.add(d.parent);
				else uplinkVlanParents.add(d.parent);
			}
		});
	});
	const lanBridgeMembers = new Set();
	Object.keys(devs).forEach((n) => {
		if (uplinkBridgeNames.has(n)) return;
		const d = getOwn(devs, n);
		if (isBridgeDev(d)) {
			d['bridge-members'].forEach((m) => {
				if (typeof m === 'string' && !isWirelessDev(m, getOwn(devs, m), wlNames)) lanBridgeMembers.add(m);
			});
		}
	});
	const out = new Set();
	Object.keys(devs).forEach((n) => {
		const d = obj(getOwn(devs, n));
		if (typeof d.parent === 'string' || conduits.has(n) || uplinkPorts.has(n) || switchDevs.has(n)) return;
		if (uplinkVlanParents.has(n) && !lanBridgeMembers.has(n)) return;
		if (isWirelessDev(n, d, wlNames)) return;
		const isPort = d.devtype === 'dsa' || (d.devtype === 'ethernet' && arr(d['link-supported']).length > 0) || lanBridgeMembers.has(n);
		if (isPort) out.add(n);
	});
	lanBridgeMembers.forEach((m) => {
		if (!uplinkPorts.has(m) && !switchDevs.has(m) && !conduits.has(m)) out.add(m);
	});
	return Array.from(out).sort(naturalCmp);
}

function wouldCycleInfra(parentMap, id, candidate) {
	const visited = new Set([id]);
	let cur = candidate;
	while (cur) {
		if (visited.has(cur)) return true;
		visited.add(cur);
		cur = parentMap.get(cur) || null;
	}
	return false;
}

function buildInfra(opts) {
	const { config, devices, fdb, crowded, fdbAvailable, devs, ifs, wireless, switches, wlNames, ownMacs, allUplinks, gwMac, gateways, devRates, deviceRates } = opts;
	const cfg = normalizeConfig(config);
	const infraMap = new Map();
	const cfgNodes = new Map();
	const infraMacs = new Set();
	const claimedMacs = new Set();
	const deviceAssignments = Object.create(null);

	cfg.nodes.forEach((n) => {
		cfgNodes.set(n.mac, n);
		if (n.role === 'ap' || n.role === 'switch') {
			const id = 'node:' + n.mac;
			infraMacs.add(n.mac);
			infraMap.set(id, {
				id,
				kind: 'node',
				role: n.role,
				mac: n.mac,
				port: null,
				label: n.label,
				explicitParent: n.parent,
				livePort: null,
				uplinkPort: null,
				linkSource: 'config',
				parentId: null,
				online: false,
				ip: '',
				speed: null,
				rate: null,
				directDevices: [],
				children: [],
				totalClients: 0,
				allDevices: []
			});
		}
	});

	cfg.ports.forEach((p) => {
		const id = 'port:' + p.port;
		const pd = getOwn(devs, p.port);
		infraMap.set(id, {
			id,
			kind: 'port',
			role: p.role,
			mac: null,
			port: p.port,
			label: p.label || p.port,
			explicitParent: '',
			livePort: p.port,
			uplinkPort: p.port,
			linkSource: 'config',
			parentId: null,
			online: !!(pd && pd.carrier === true),
			ip: '',
			speed: pd ? parseSpeed(pd.speed) : null,
			rate: null,
			directDevices: [],
			children: [],
			totalClients: 0,
			allDevices: []
		});
	});

	if (!infraMap.size) {
		return { infra: [], infraMacs, claimedMacs, deviceAssignments, config: cfg };
	}

	const uplinkPorts = uplinkPortSet(allUplinks);
	const fdbByMac = fdbAvailable
		? new Map(
			resolveWiredFdb({ fdb, crowded, devs, ifs, wireless, switches, ownMacs, uplinks: allUplinks, gwMac, gateways, devices }, true)
				.map((x) => [x.mac, x.port])
		)
		: new Map();
	const devByMac = new Map();
	arr(devices).forEach((d) => {
		const m = normMac(d && d.macaddr);
		if (m && !devByMac.has(m)) devByMac.set(m, d);
	});

	// 1. Hydrate live status & port onto each configured AP / switch
	infraMap.forEach((node) => {
		if (node.kind === 'node') {
			const live = devByMac.get(node.mac) || null;
			const rawPort = fdbByMac.get(node.mac) || (live && live.port) || null;
			const validPort = rawPort && !isWirelessDev(rawPort, getOwn(devs, rawPort), wlNames) && !uplinkPorts.has(rawPort) ? rawPort : null;
			node.livePort = validPort;
			node.online = !!(validPort || (live && (live.active || live.lease)));
			node.ip = live ? (live.ipaddr || live.ip6addr || '') : '';
			if (!node.label) {
				node.label = (live && cleanHostname(live.hostname)) || node.mac.toUpperCase();
			}
			if (validPort) {
				const pd = getOwn(devs, validPort);
				node.speed = pd ? parseSpeed(pd.speed) : null;
			}
		}
		else {
			const pd = getOwn(devs, node.port);
			const anyOnPort = Array.from(fdbByMac.values()).some((p) => p === node.port);
			node.online = !!(node.online || anyOnPort);
			node.speed = pd ? parseSpeed(pd.speed) : null;
		}
	});

	// 2. Resolve parent relationships among infra nodes (cycle-safe)
	const parentMap = new Map();
	const resolveInfraTarget = (ref) => {
		if (!ref) return null;
		if (ref.startsWith('port:')) return infraMap.has(ref) ? ref : null;
		const nid = 'node:' + ref;
		return infraMap.has(nid) ? nid : null;
	};

	const switchesByPort = new Map();
	const apsByPort = new Map();
	infraMap.forEach((node) => {
		if (node.kind !== 'node' || !node.livePort) return;
		const map = node.role === 'switch' ? switchesByPort : apsByPort;
		let list = map.get(node.livePort);
		if (!list) map.set(node.livePort, list = []);
		list.push(node);
	});

	infraMap.forEach((node) => {
		let pId = null;
		if (node.explicitParent) {
			const target = resolveInfraTarget(node.explicitParent);
			if (target && target !== node.id && !wouldCycleInfra(parentMap, node.id, target)) {
				pId = target;
				node.linkSource = 'manual';
			}
			else if (node.explicitParent.startsWith('port:')) {
				node.uplinkPort = node.explicitParent.slice(5);
				node.linkSource = 'manual';
			}
		}
		else if (node.kind === 'node' && node.livePort) {
			const portNode = infraMap.get('port:' + node.livePort);
			const portSwitches = (switchesByPort.get(node.livePort) || []).filter((s) => s.id !== node.id);
			if (portNode && portNode.id !== node.id && !wouldCycleInfra(parentMap, node.id, portNode.id)) {
				pId = portNode.id;
				node.linkSource = 'port';
			}
			else if (portSwitches.length === 1 && !wouldCycleInfra(parentMap, node.id, portSwitches[0].id)) {
				pId = portSwitches[0].id;
				node.linkSource = 'port';
			}
			else {
				node.uplinkPort = node.livePort;
				node.linkSource = 'fdb';
			}
		}
		node.parentId = pId;
		if (pId) parentMap.set(node.id, pId);
		if (!node.uplinkPort && node.livePort) node.uplinkPort = node.livePort;
	});

	// Propagate effective uplink port down through manual parent chains for sole-AP fallback matching
	const effectivePort = (node) => {
		const seen = new Set();
		let cur = node;
		while (cur && !seen.has(cur.id)) {
			seen.add(cur.id);
			if (cur.livePort) return cur.livePort;
			if (cur.uplinkPort) return cur.uplinkPort;
			cur = cur.parentId ? infraMap.get(cur.parentId) : null;
		}
		return null;
	};

	const dedicatedApByPort = new Map();
	const switchByPort = new Map();
	infraMap.forEach((node) => {
		if (node.kind === 'port') {
			if (node.role === 'ap') dedicatedApByPort.set(node.port, node.id);
			else switchByPort.set(node.port, node.id);
		}
	});
	switchesByPort.forEach((list, port) => {
		if (!switchByPort.has(port) && !dedicatedApByPort.has(port) && list.length === 1)
			switchByPort.set(port, list[0].id);
	});
	apsByPort.forEach((list, port) => {
		if (!infraMap.has('port:' + port) && !switchByPort.has(port) && list.length === 1)
			dedicatedApByPort.set(port, list[0].id);
	});

	const allAps = Array.from(infraMap.values()).filter((n) => n.role === 'ap');
	const soleAp = cfg.settings.single_ap_fallback && allAps.length === 1 ? allAps[0] : null;
	const soleApPort = soleAp ? effectivePort(soleAp) : null;

	const isSameOrAncestor = (nodeId, targetId) => {
		const seen = new Set();
		let cur = nodeId;
		while (cur && !seen.has(cur)) {
			if (cur === targetId) return true;
			seen.add(cur);
			cur = parentMap.get(cur) || null;
		}
		return false;
	};

	// 3. Assign non-infra client devices
	arr(devices).forEach((d) => {
		if (!d || d.gateway) return;
		const mac = normMac(d.macaddr);
		if (!mac || ownMacs.has(mac) || infraMacs.has(mac)) return;
		// Router's own Wi-Fi clients stay on the router radio/SSID branch
		if (d.wifi) return;

		const cNode = cfgNodes.get(mac) || null;
		const rawPort = (typeof d.port === 'string' && d.port) ? d.port : (fdbByMac.get(mac) || null);
		const port = rawPort && !isWirelessDev(rawPort, getOwn(devs, rawPort), wlNames) && !uplinkPorts.has(rawPort) ? rawPort : null;

		let assignedId = null;
		let source = null;
		let viaPort = null;
		let excludedFromFallback = false;

		if (cNode && cNode.parent) {
			const target = resolveInfraTarget(cNode.parent);
			if (target) {
				assignedId = target;
				source = 'manual';
			}
			else if (cNode.parent.startsWith('port:')) {
				excludedFromFallback = true;
			}
		}
		else if (cNode && cNode.role === 'client') {
			excludedFromFallback = true;
		}

		let tentativeSwitchId = null;
		if (!assignedId && port) {
			if (dedicatedApByPort.has(port)) {
				assignedId = dedicatedApByPort.get(port);
				source = 'inferred-port';
				viaPort = port;
			}
			else if (switchByPort.has(port)) {
				tentativeSwitchId = switchByPort.get(port);
			}
		}

		if (!assignedId && soleAp && !excludedFromFallback) {
			const onSharedPort = !soleApPort || !port || port === soleApPort;
			const onSoleApSwitch = tentativeSwitchId && isSameOrAncestor(soleAp.id, tentativeSwitchId);
			if (onSharedPort || onSoleApSwitch) {
				assignedId = soleAp.id;
				source = 'inferred-single-ap';
				viaPort = port || soleApPort || null;
			}
		}

		if (!assignedId && tentativeSwitchId) {
			assignedId = tentativeSwitchId;
			source = 'inferred-port';
			viaPort = port;
		}

		if (assignedId) {
			const owner = infraMap.get(assignedId);
			if (owner) {
				const sum = summarizeDevice(d, deviceRates, null);
				sum.assignSource = source;
				sum.viaPort = viaPort;
				owner.directDevices.push(sum);
				claimedMacs.add(mac);
				deviceAssignments[mac] = {
					nodeId: owner.id,
					nodeLabel: owner.label,
					role: owner.role,
					source,
					viaPort
				};
			}
		}
	});

	// 4. Build tree, optionally prune offline empty nodes, and roll up counts
	const rootIds = [];
	infraMap.forEach((node) => { node.children = []; });
	infraMap.forEach((node) => {
		if (node.parentId && infraMap.has(node.parentId)) infraMap.get(node.parentId).children.push(node);
		else rootIds.push(node.id);
	});

	const sortNodes = (list) => list.sort((a, b) =>
		(a.role === 'switch' ? 0 : 1) - (b.role === 'switch' ? 0 : 1) ||
		naturalCmp(a.label || a.id, b.label || b.id)
	);

	const finalize = (node, depth) => {
		if (depth > 6) return null;
		const kids = [];
		sortNodes(node.children).forEach((ch) => {
			const res = finalize(ch, depth + 1);
			if (res) kids.push(res);
		});
		const allSet = new Map();
		node.directDevices.forEach((d) => { if (d.macaddr) allSet.set(d.macaddr, d); });
		kids.forEach((k) => {
			k.allDevices.forEach((d) => { if (d.macaddr && !allSet.has(d.macaddr)) allSet.set(d.macaddr, d); });
		});
		const allDevices = Array.from(allSet.values());
		const anyChildOnline = kids.some((k) => k.online || k.totalClients > 0);
		if (!cfg.settings.show_offline && !node.online && node.directDevices.length === 0 && !anyChildOnline) {
			return kids.length ? kids : null;
		}
		return {
			id: node.id,
			kind: node.kind,
			role: node.role,
			mac: node.mac,
			port: node.livePort || node.uplinkPort || node.port || null,
			label: node.label,
			ip: node.ip,
			online: !!(node.online || anyChildOnline),
			linkSource: node.linkSource,
			speed: node.speed,
			rate: null,
			directDevices: node.directDevices,
			children: kids,
			allDevices,
			totalClients: allDevices.length
		};
	};

	let roots = [];
	const rootNodes = sortNodes(rootIds.map((id) => infraMap.get(id)).filter(Boolean));
	rootNodes.forEach((rn) => {
		const res = finalize(rn, 0);
		if (Array.isArray(res)) res.forEach((promoted) => roots.push(promoted));
		else if (res) roots.push(res);
	});
	roots = sortNodes(roots);

	// Assign live port rate to a root infra node when it is the sole root claiming that physical port
	const rootPortCounts = new Map();
	roots.forEach((r) => {
		if (r.port) rootPortCounts.set(r.port, (rootPortCounts.get(r.port) || 0) + 1);
	});
	roots.forEach((r) => {
		if (r.port && rootPortCounts.get(r.port) === 1) {
			const rr = devRates.get(r.port);
			if (rr) r.rate = { down: rr.tx, up: rr.rx };
		}
	});

	return { infra: roots, infraMacs, claimedMacs, deviceAssignments, config: cfg };
}

function buildWired(opts) {
	const { devices, fdb, crowded, fdbAvailable, devs, ifs, wireless, switches, wlNames, ownMacs, allUplinks, skipIfaces, mode, gwMac, gateways, devRates, deviceRates, infraMacs, claimedMacs } = opts;
	const uplinkPorts = uplinkPortSet(allUplinks);
	const allWiredDevices = devices ? devices.filter((d) => d && !d.wifi && !d.gateway && !ownMacs.has(normMac(d.macaddr))) : null;
	const wiredDevices = allWiredDevices
		? allWiredDevices.filter((d) => {
			const m = normMac(d.macaddr);
			return (!infraMacs || !infraMacs.has(m)) && (!claimedMacs || !claimedMacs.has(m));
		})
		: null;
	const portGroups = new Map();
	const allPortMacs = new Set();
	const filterByFdb = fdbAvailable && fdbCoversWiredLan(ifs, devs, wlNames, skipIfaces, mode);
	const attachedWired = [];
	const allAttachedMacs = [];
	const fdbByMac = (fdbAvailable && allWiredDevices)
		? new Map(
			resolveWiredFdb({ fdb, crowded, devs, ifs, wireless, switches, ownMacs, uplinks: allUplinks, gwMac, gateways, devices }, true)
				.map((x) => [x.mac, x.port])
		)
		: new Map();
	if (fdbAvailable && allWiredDevices) {
		allWiredDevices.forEach((d) => {
			const mac = normMac(d.macaddr);
			const port = (typeof d.port === 'string' && d.port) ? d.port : (mac ? (fdbByMac.get(mac) || null) : null);
			if (typeof port !== 'string' || !port || isWirelessDev(port, getOwn(devs, port), wlNames)) return;
			if (uplinkPorts.has(port)) return;
			if (mac) allAttachedMacs.push(mac);
		});
	}
	if (fdbAvailable && wiredDevices) {
		wiredDevices.forEach((d) => {
			const mac = normMac(d.macaddr);
			const port = (typeof d.port === 'string' && d.port) ? d.port : (mac ? (fdbByMac.get(mac) || null) : null);
			if (typeof port !== 'string' || !port || isWirelessDev(port, getOwn(devs, port), wlNames)) return;
			if (uplinkPorts.has(port)) return;
			attachedWired.push(d);
			if (mac) allPortMacs.add(mac);
			if (isSharedSwitchPort(switches, port)) return;
			let pg = portGroups.get(port);
			if (!pg) {
				const pd = getOwn(devs, port);
				const pr = devRates.get(port) || null;
				pg = {
					port,
					speed: pd ? parseSpeed(pd.speed) : null,
					carrier: pd ? pd.carrier !== false : null,
					count: 0,
					isSwitch: false,
					macs: [],
					_devices: [],
					rate: pr ? { down: pr.tx, up: pr.rx } : null
				};
				portGroups.set(port, pg);
			}
			pg.count++;
			pg.isSwitch = pg.count >= 2;
			pg.macs.push(d.macaddr);
			pg._devices.push(d);
		});
	}
	const sortedPorts = Array.from(portGroups.values())
		.sort((a, b) => naturalCmp(a.port, b.port))
		.map((pg) => ({
			port: pg.port,
			speed: pg.speed,
			carrier: pg.carrier,
			count: pg.count,
			isSwitch: pg.count >= 2,
			macs: pg.macs,
			rate: pg.rate,
			devices: pg._devices.map((d) => summarizeDevice(d, deviceRates, pg.count === 1 ? pg.rate : null))
		}));
	const wiredPorts = sortedPorts.slice(0, MAX_WIRED_PORTS);
	const overflowPorts = Math.max(0, sortedPorts.length - wiredPorts.length);
	const wiredMode = fdbAvailable && wiredPorts.length > 0 ? 'ports' : 'aggregate';
	let wiredRate = null;
	const allActivePorts = activePhysicalLanPorts(devs, wlNames, uplinkPorts, switches, allUplinks);
	const ratePorts = wiredMode === 'ports' ? sortedPorts.map((p) => p.port) : allActivePorts.map((p) => p.port);
	ratePorts.forEach((p) => {
		const r = devRates.get(p);
		if (!r) return;
		wiredRate = wiredRate ? { down: wiredRate.down + r.tx, up: wiredRate.up + r.rx } : { down: r.tx, up: r.rx };
	});
	const matchedWired = wiredDevices ? (filterByFdb ? attachedWired : wiredDevices) : null;
	const allWiredMacs = allWiredDevices
		? (filterByFdb ? allAttachedMacs : allWiredDevices.map((d) => normMac(d.macaddr)).filter(Boolean))
		: null;
	const unassignedRaw = (wiredMode === 'ports' && matchedWired)
		? matchedWired.filter((d) => !allPortMacs.has(normMac(d.macaddr)))
		: [];
	const portRateByName = new Map(sortedPorts.map((p) => [p.port, p.count === 1 ? p.rate : null]));
	const wiredDeviceList = matchedWired
		? matchedWired.map((d) => summarizeDevice(d, deviceRates, d.port ? portRateByName.get(d.port) : null))
		: [];
	return {
		mode: wiredMode,
		totalCount: matchedWired ? matchedWired.length : null,
		macs: allWiredMacs,
		devices: wiredDeviceList,
		unassignedCount: unassignedRaw.length,
		unassignedDevices: unassignedRaw.map((d) => summarizeDevice(d, deviceRates, null)),
		rate: wiredRate,
		ports: wiredMode === 'ports' ? wiredPorts : [],
		overflowPorts: wiredMode === 'ports' ? overflowPorts : 0,
		activePorts: allActivePorts.slice(0, MAX_WIRED_PORTS)
	};
}

function buildNetworks(ifs, skipIfaces, skipDevs, devRates) {
	const networks = [];
	const seenNetDev = new Set();
	ifs.filter((i) => i && i.up && i.interface && i.interface !== 'loopback' && !skipIfaces.has(i.interface))
		.sort((a, b) => naturalCmp(a.interface, b.interface))
		.forEach((i) => {
			const d = i.l3_device || i.device || '';
			if (d && (skipDevs.has(d) || seenNetDev.has(d))) return;
			if (d) seenNetDev.add(d);
			if (networks.length >= MAX_NETWORKS) return;
			const a4 = arr(i['ipv4-address']).find((a) => a && a.address && a.mask != null);
			const r = d ? devRates.get(d) : null;
			networks.push({
				name: i.interface,
				proto: i.proto || null,
				dev: d || null,
				ip: a4 ? a4.address + '/' + a4.mask : null,
				rate: r ? { down: r.tx, up: r.rx } : null
			});
		});
	return networks;
}

function build(input) {
	input = input || {};
	const board = obj(input.board);
	const info = obj(input.info);
	const ifs = arr(input.ifs);
	const devs = obj(input.devs);
	const wireless = input.wireless && typeof input.wireless === 'object' ? input.wireless : null;
	const stations = Array.isArray(input.stations) ? input.stations : null;
	const devices = Array.isArray(input.devices) ? input.devices : null;
	const devRates = input.devRates instanceof Map ? input.devRates : new Map();
	const deviceRates = input.deviceRates instanceof Map ? input.deviceRates : null;
	const switches = obj(input.switches);
	const wlNames = wirelessNamesFrom(wireless);
	const bhNames = backhaulWirelessNamesFrom(wireless);
	const ownMacs = collectOwnMacs(devs, wireless);
	const hasGateways = Array.isArray(input.gateways);
	const gateways = hasGateways
		? input.gateways
		: (devices ? devices.filter((d) => d && d.gateway).map((d) => ({ ip: d.ipaddr || null, mac: d.macaddr, dev: null })) : null);
	const gwDev = !hasGateways && devices ? devices.find((d) => d && d.gateway) : null;
	const gwMac = normMac(input.gwMac) || (gwDev ? normMac(gwDev.macaddr) : null);
	const fdbAvailable = Array.isArray(input.fdb) && !input.crowded;

	const resolved = resolveUplinks(
		ifs, devs, wlNames,
		Array.isArray(input.routes) ? input.routes : null,
		fdbAvailable ? input.fdb : null,
		gwMac,
		bhNames,
		gateways
	);
	const { uplinks, allUplinks, overflowUplinks, skipIfaces, skipDevs } = resolved;
	uplinks.forEach((u) => {
		if (!u.up || !u.defaultRoute) return;
		const r = (u.statsDev && devRates.get(u.statsDev)) || (u.dev && devRates.get(u.dev)) || (u.l3dev && devRates.get(u.l3dev)) || null;
		if (r) u.rate = { down: r.rx, up: r.tx };
		if (u.tunnel) {
			const tr = u.tunnel.dev ? (devRates.get(u.tunnel.dev) || null) : null;
			if (tr) u.tunnel.rate = { down: tr.rx, up: tr.tx };
		}
	});

	const main = uplinks[0] || null;
	const separateLan = !!(main && ifs.some((i) =>
		i && i.up && /^lan$/i.test(i.interface || '') && main.ifaces.indexOf(i.interface) < 0 &&
		(!main.l3dev || (i.l3_device || i.device) !== main.l3dev)
	));
	const mode = main && main.up && main.defaultRoute && !main.isWan && (/^lan$/i.test(main.iface) || !separateLan) ? 'ap' : 'router';
	const online = allUplinks.some((u) => u.up && u.defaultRoute);
	const hasIpv4 = (i) => arr(i['ipv4-address']).some((a) => a && a.address);
	const lanIf = ifs.find((i) => i && i.interface === 'lan' && hasIpv4(i)) ||
		ifs.find((i) => i && i.up && i.interface !== 'loopback' && hasIpv4(i) && (!main || main.ifaces.indexOf(i.interface) < 0));
	const lanAddr = lanIf ? arr(lanIf['ipv4-address']).find((a) => a && a.address) : null;
	const lanIp = lanAddr ? lanAddr.address : null;
	const mainIp = main && main.ipv4[0] ? main.ipv4[0].split('/')[0] : null;

	const router = {
		hostname: board.hostname || 'OpenWrt',
		model: deviceModel(board),
		ip: mode === 'router' ? (lanIp || mainIp || null) : (mainIp || lanIp || null),
		uptime: finite(info.uptime) ? info.uptime : null,
		online
	};

	const radios = buildRadios(wireless, stations, devRates, devices, deviceRates, ownMacs);
	const infraOut = buildInfra({
		config: input.config,
		devices, fdb: input.fdb, crowded: input.crowded, fdbAvailable,
		devs, ifs, wireless, switches, wlNames, ownMacs, allUplinks, gwMac, gateways, devRates, deviceRates
	});
	const wired = buildWired({
		devices, fdb: input.fdb, crowded: input.crowded, fdbAvailable,
		devs, ifs, wireless, switches, wlNames, ownMacs, allUplinks, skipIfaces, mode, gwMac, gateways, devRates, deviceRates,
		infraMacs: infraOut.infraMacs,
		claimedMacs: infraOut.claimedMacs
	});
	const networks = radios.length ? [] : buildNetworks(ifs, skipIfaces, skipDevs, devRates);
	const wifiDevices = devices ? devices.filter((d) => d && d.wifi && !ownMacs.has(normMac(d.macaddr))).length : 0;
	const totalDevices = devices ? wifiDevices + (wired.totalCount || 0) + infraOut.claimedMacs.size : null;
	const lanPorts = availableLanPorts(ifs, devs, wireless, switches, allUplinks);

	return {
		mode,
		router,
		uplinks,
		overflowUplinks,
		radios,
		infra: infraOut.infra,
		deviceAssignments: infraOut.deviceAssignments,
		lanPorts,
		wired,
		networks,
		totalDevices
	};
}

const topologyModel = {
	MAX_LINES,
	MAX_WIRED_PORTS,
	parseSpeed,
	formatSpeed,
	wifiGen,
	deviceModel,
	lineNat,
	resolveFdbPorts,
	normalizeConfig,
	availableLanPorts,
	updateRates,
	build
};

/* ------------------------------------------------------------------
 * Pure SVG wire geometry & HiDPI Canvas 2D optical-fiber flow helpers
 * ------------------------------------------------------------------ */
const WIRE_STEPS = 32;
const WIRE_MAX_SAMPLES = 512;
const WIRE_LANE = 10;
const DOT_GAP = 20;
const DOT_MAX = 16;
const DOT_STRIDE = 36;
const PERIOD = { 1: 1800, 2: 1100, 3: 640 };
const BEAM_RATE = { 1: 1, 2: 1.55, 3: 2.35 };
const BEAM_CAP_PAD = 6;
const COMET_TAIL_STEPS = [
	[1.00, 0.85, 0.035],
	[0.90, 0.98, 0.045],
	[0.80, 1.12, 0.055],
	[0.70, 1.26, 0.068],
	[0.60, 1.40, 0.082],
	[0.50, 1.54, 0.098],
	[0.41, 1.68, 0.120],
	[0.32, 1.82, 0.150],
	[0.24, 1.96, 0.190],
	[0.17, 2.10, 0.245],
	[0.11, 2.24, 0.320],
	[0.05, 2.38, 0.450]
];
const COMET_SHEEN_STEPS = [
	[0.72, 3.2, 0.036],
	[0.45, 4.4, 0.052],
	[0.22, 5.4, 0.072]
];
const FLOW_MIN_BPS = 1024;
const FLOW_LOG_MIN = Math.log10(FLOW_MIN_BPS);
const FLOW_LOG_SPAN = 5.5;
const FALLBACK_RGB_LIGHT = { down: [58, 131, 247], up: [0, 162, 64] };
const FALLBACK_RGB_DARK = { down: [58, 131, 247], up: [64, 201, 119] };
const f1 = (v) => v.toFixed(1);

function pushQuad(pts, x0, y0, cx, cy, x2, y2) {
	for (let i = 0; i <= 8; i++) {
		const s = i / 8, v = 1 - s;
		pts.push([
			v * v * x0 + 2 * v * s * cx + s * s * x2,
			v * v * y0 + 2 * v * s * cy + s * s * y2
		]);
	}
}

function speedTier(bytesPerSec) {
	if (!finite(bytesPerSec) || bytesPerSec <= 6144) return 0;
	if (bytesPerSec > 12.5e6) return 3;
	if (bytesPerSec > 625e3) return 2;
	return 1;
}

function curve(a, b) {
	const pts = [];
	if (b.l >= a.r - 2) {
		const x1 = a.r, y1 = a.cy, x2 = b.l, y2 = b.cy, mx = (x1 + x2) / 2;
		for (let i = 0; i <= WIRE_STEPS; i++) {
			const k = i / WIRE_STEPS, u = 1 - k;
			pts.push([
				u * u * u * x1 + 3 * u * k * mx + k * k * k * x2,
				(u * u * u + 3 * u * u * k) * y1 + (3 * u * k * k + k * k * k) * y2
			]);
		}
		return { d: 'M' + f1(x1) + ' ' + f1(y1) + 'C' + f1(mx) + ' ' + f1(y1) + ' ' + f1(mx) + ' ' + f1(y2) + ' ' + f1(x2) + ' ' + f1(y2), pts };
	}
	const x1 = a.l + 18, y1 = a.b, x2 = b.l, y2 = b.cy;
	if (x2 <= x1 + 2)
		return { d: 'M' + f1(x1) + ' ' + f1(y1) + 'V' + f1(b.t), pts: [[x1, y1], [x1, b.t]] };
	const rad = Math.min(8, Math.max(0, y2 - y1), Math.max(0, x2 - x1));
	if (!(rad > 0))
		return { d: 'M' + f1(x1) + ' ' + f1(y1) + 'V' + f1(y2) + 'H' + f1(x2), pts: [[x1, y1], [x1, y2], [x2, y2]] };
	pts.push([x1, y1]);
	pushQuad(pts, x1, y2 - rad, x1, y2, x1 + rad, y2);
	pts.push([x2, y2]);
	return { d: 'M' + f1(x1) + ' ' + f1(y1) + 'V' + f1(y2 - rad) + 'Q' + f1(x1) + ' ' + f1(y2) + ' ' + f1(x1 + rad) + ' ' + f1(y2) + 'H' + f1(x2), pts };
}

function extraLine(a, b, k) {
	const pts = [];
	if (b.l >= a.r - 2 && a.cy > b.b) {
		const x1 = a.r, y1 = a.cy, y2 = b.b;
		const x2 = Math.min(b.l + 20 + 14 * (k || 0), (b.l + b.r) / 2);
		const rad = Math.min(8, y1 - y2, x2 - x1);
		if (rad > 0) {
			pts.push([x1, y1]);
			pushQuad(pts, x2 - rad, y1, x2, y1, x2, y1 - rad);
			pts.push([x2, y2]);
			return { d: 'M' + f1(x1) + ' ' + f1(y1) + 'H' + f1(x2 - rad) + 'Q' + f1(x2) + ' ' + f1(y1) + ' ' + f1(x2) + ' ' + f1(y1 - rad) + 'V' + f1(y2), pts };
		}
	}
	if (b.l < a.r - 2 && a.b <= b.t) {
		const x1 = a.l, y1 = a.cy, x2 = b.l + 18 + WIRE_LANE, y2 = b.t;
		const rad = Math.min(8, x1 - x2, y2 - y1);
		if (rad > 0) {
			pts.push([x1, y1]);
			pushQuad(pts, x2 + rad, y1, x2, y1, x2, y1 + rad);
			pts.push([x2, y2]);
			return { d: 'M' + f1(x1) + ' ' + f1(y1) + 'H' + f1(x2 + rad) + 'Q' + f1(x2) + ' ' + f1(y1) + ' ' + f1(x2) + ' ' + f1(y1 + rad) + 'V' + f1(y2), pts };
		}
	}
	return curve(a, b);
}

function resample(pts, step) {
	if (!Array.isArray(pts) || pts.length < 2) return { pts: [], len: 0 };
	const cum = [0];
	for (let i = 1; i < pts.length; i++)
		cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
	const len = cum[cum.length - 1];
	if (!finite(len) || !(len > 0)) return { pts: [], len: 0 };
	const st = finite(step) && step > 0 ? step : 8;
	const n = Math.min(WIRE_MAX_SAMPLES, Math.max(1, Math.ceil(len / st)));
	const out = [];
	let j = 1, prev = null;
	for (let i = 0; i <= n; i++) {
		const s = i === n ? len : len * (i / n);
		while (j < pts.length - 1 && cum[j] < s) j++;
		let k = j;
		while (k < pts.length - 1 && cum[k] === cum[k - 1]) k++;
		while (k > 1 && cum[k] === cum[k - 1]) k--;
		const seg = cum[j] - cum[j - 1];
		const frac = seg > 0 ? (s - cum[j - 1]) / seg : 0;
		const dx = pts[k][0] - pts[k - 1][0], dy = pts[k][1] - pts[k - 1][1];
		let deg = Math.atan2(dy, dx) * 180 / Math.PI;
		if (prev != null) {
			while (deg - prev > 180) deg -= 360;
			while (deg - prev < -180) deg += 360;
		}
		prev = deg;
		out.push([
			pts[j - 1][0] + (pts[j][0] - pts[j - 1][0]) * frac,
			pts[j - 1][1] + (pts[j][1] - pts[j - 1][1]) * frac,
			deg
		]);
	}
	return { pts: out, len };
}

function keyframes(samples) {
	return arr(samples).map((p) => ({
		transform: 'translate(' + p[0].toFixed(2) + 'px, ' + p[1].toFixed(2) + 'px) rotate(' + p[2].toFixed(1) + 'deg)'
	}));
}

const dotCount = (len) => (finite(len) && len > 0 ? Math.min(DOT_MAX, Math.max(1, Math.round(len / DOT_GAP))) : 1);
const tripMs = (len) => (finite(len) && len > 0 ? (len / DOT_STRIDE) * PERIOD[1] : PERIOD[1]);
const playbackRate = (tier) => PERIOD[1] / (getOwn(PERIOD, tier) || PERIOD[1]);

function beamSpec(len) {
	const L = finite(len) && len > 0 ? len : 0;
	const beamLen = Math.round(Math.min(48, Math.max(20, L * 0.34)));
	const tipLen = +(Math.min(3.5, Math.max(2.2, beamLen * 0.07))).toFixed(1);
	const bloomTail = +(beamLen * 0.68).toFixed(1);
	const bloomHead = +(Math.max(6, beamLen * 0.24)).toFixed(1);
	const restGap = Math.round(Math.min(108, Math.max(48, L * 0.4)));
	const period = Math.ceil(L + beamLen + restGap);
	const duration = Math.round(Math.min(2800, Math.max(1250, period * 7.6)));
	return { beamLen, headLen: tipLen, tipLen, glowLen: bloomTail, bloomTail, bloomHead, restGap, period, duration, capPad: BEAM_CAP_PAD };
}

const beamRate = (tier) => getOwn(BEAM_RATE, tier) || 1;

function flowRate(bytesPerSec) {
	if (!finite(bytesPerSec) || bytesPerSec < FLOW_MIN_BPS) return 0;
	const frac = Math.min(1, Math.max(0, (Math.log10(bytesPerSec) - FLOW_LOG_MIN) / FLOW_LOG_SPAN));
	return +(0.45 * Math.pow(9.5, frac)).toFixed(3);
}

function flowOpacity(bytesPerSec) {
	if (!finite(bytesPerSec) || bytesPerSec < FLOW_MIN_BPS) return 0;
	const frac = Math.min(1, Math.max(0, (Math.log10(bytesPerSec) - FLOW_LOG_MIN) / 4));
	return +(0.62 + 0.38 * frac).toFixed(3);
}

function buildArc(pts) {
	if (!Array.isArray(pts) || pts.length < 2) return { pts: [], cum: [0], len: 0 };
	const cum = [0];
	for (let i = 1; i < pts.length; i++)
		cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
	const len = cum[cum.length - 1];
	return finite(len) && len > 0 ? { pts, cum, len } : { pts: [], cum: [0], len: 0 };
}

function pointAt(arc, s, out) {
	const pts = arc.pts, cum = arc.cum, last = pts.length - 1;
	if (s <= 0) { out[0] = pts[0][0]; out[1] = pts[0][1]; return out; }
	if (s >= arc.len) { out[0] = pts[last][0]; out[1] = pts[last][1]; return out; }
	let lo = 1, hi = last;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (cum[mid] < s) lo = mid + 1;
		else hi = mid;
	}
	const seg = cum[lo] - cum[lo - 1];
	const frac = seg > 0 ? (s - cum[lo - 1]) / seg : 0;
	out[0] = pts[lo - 1][0] + (pts[lo][0] - pts[lo - 1][0]) * frac;
	out[1] = pts[lo - 1][1] + (pts[lo][1] - pts[lo - 1][1]) * frac;
	return out;
}

const _arcPtA = [0, 0];
const _arcPtB = [0, 0];

function traceArcSubpath(ctx, arc, s0, s1) {
	const a = Math.max(0, Math.min(arc.len, s0));
	const b = Math.max(0, Math.min(arc.len, s1));
	if (b - a < 0.08) return false;
	const pts = arc.pts, cum = arc.cum, last = pts.length - 1;
	pointAt(arc, a, _arcPtA);
	ctx.beginPath();
	ctx.moveTo(_arcPtA[0], _arcPtA[1]);
	let lo = 1, hi = last;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (cum[mid] <= a) lo = mid + 1;
		else hi = mid;
	}
	for (let i = lo; i < pts.length && cum[i] < b; i++)
		ctx.lineTo(pts[i][0], pts[i][1]);
	pointAt(arc, b, _arcPtB);
	ctx.lineTo(_arcPtB[0], _arcPtB[1]);
	return true;
}

let _probeCtx = null;

function parseCssRgb(str, fallback) {
	if (typeof str === 'string') {
		const s = str.trim();
		const hm = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s);
		if (hm) {
			const h = hm[1].length === 3
				? hm[1][0] + hm[1][0] + hm[1][1] + hm[1][1] + hm[1][2] + hm[1][2]
				: hm[1].slice(0, 6);
			return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
		}
		const rm = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(s);
		if (rm) return [Math.round(+rm[1]), Math.round(+rm[2]), Math.round(+rm[3])];
		if (s && typeof document !== 'undefined' && typeof document.createElement === 'function') {
			try {
				if (!_probeCtx) {
					const pc = document.createElement('canvas');
					pc.width = 1;
					pc.height = 1;
					_probeCtx = typeof pc.getContext === 'function' ? pc.getContext('2d', { willReadFrequently: true }) : null;
				}
				if (_probeCtx && typeof _probeCtx.getImageData === 'function') {
					_probeCtx.clearRect(0, 0, 1, 1);
					_probeCtx.fillStyle = '#010203';
					_probeCtx.fillStyle = s;
					_probeCtx.fillRect(0, 0, 1, 1);
					const px = _probeCtx.getImageData(0, 0, 1, 1).data;
					if (px[3] > 0) return [px[0], px[1], px[2]];
				}
			}
			catch (e) { /* fallback */ }
		}
	}
	return fallback;
}

function makePhotonSprite(rgb, dark, dpr) {
	const r = 13;
	const size = r * 2;
	const c = document.createElement('canvas');
	c.width = Math.max(1, Math.round(size * dpr));
	c.height = Math.max(1, Math.round(size * dpr));
	const ctx = typeof c.getContext === 'function' ? c.getContext('2d') : null;
	if (!ctx) return null;
	ctx.scale(dpr, dpr);
	const R = rgb[0], G = rgb[1], B = rgb[2];
	const g1 = ctx.createRadialGradient(r, r, 0, r, r, r);
	g1.addColorStop(0, 'rgba(' + R + ',' + G + ',' + B + ',' + (dark ? 0.56 : 0.34) + ')');
	g1.addColorStop(0.24, 'rgba(' + R + ',' + G + ',' + B + ',' + (dark ? 0.24 : 0.14) + ')');
	g1.addColorStop(0.58, 'rgba(' + R + ',' + G + ',' + B + ',' + (dark ? 0.06 : 0.03) + ')');
	g1.addColorStop(1, 'rgba(' + R + ',' + G + ',' + B + ',0)');
	ctx.fillStyle = g1;
	ctx.fillRect(0, 0, size, size);
	const cr = dark ? 2.6 : 2.3;
	const g2 = ctx.createRadialGradient(r, r, 0, r, r, cr);
	if (dark) {
		g2.addColorStop(0, 'rgba(255,255,255,0.98)');
		g2.addColorStop(0.45, 'rgba(' + Math.round(R + (255 - R) * 0.52) + ',' + Math.round(G + (255 - G) * 0.52) + ',' + Math.round(B + (255 - B) * 0.52) + ',0.92)');
		g2.addColorStop(1, 'rgba(' + R + ',' + G + ',' + B + ',0)');
	}
	else {
		g2.addColorStop(0, 'rgba(' + Math.round(R + (255 - R) * 0.62) + ',' + Math.round(G + (255 - G) * 0.62) + ',' + Math.round(B + (255 - B) * 0.62) + ',0.98)');
		g2.addColorStop(0.55, 'rgba(' + R + ',' + G + ',' + B + ',0.9)');
		g2.addColorStop(1, 'rgba(' + R + ',' + G + ',' + B + ',0)');
	}
	ctx.fillStyle = g2;
	ctx.beginPath();
	ctx.arc(r, r, cr, 0, Math.PI * 2);
	ctx.fill();
	return { canvas: c, radius: r };
}

function drawComet(ctx, arc, sHead, beamLen, isUp, rgb, sprite, op, dark) {
	const L = arc.len;
	if (!(L >= 12) || !(op > 0.005)) return;
	const dir = isUp ? -1 : 1;
	const sTail = sHead - dir * beamLen;
	const minS = Math.min(sHead, sTail);
	const maxS = Math.max(sHead, sTail);
	if (maxS <= 0 || minS >= L) return;

	const R = rgb[0], G = rgb[1], B = rgb[2];
	const baseStroke = 'rgb(' + R + ',' + G + ',' + B + ')';
	const warmStroke = dark
		? 'rgb(' + Math.round(R + (255 - R) * 0.42) + ',' + Math.round(G + (255 - G) * 0.42) + ',' + Math.round(B + (255 - B) * 0.42) + ')'
		: baseStroke;
	ctx.lineCap = 'round';
	ctx.lineJoin = 'round';

	const sheenScale = op * (dark ? 1 : 0.62);
	ctx.strokeStyle = baseStroke;
	for (let i = 0; i < COMET_SHEEN_STEPS.length; i++) {
		const st = COMET_SHEEN_STEPS[i];
		const segEnd = sHead - dir * (beamLen * st[0]);
		const lo = isUp ? sHead : segEnd;
		const hi = isUp ? segEnd : sHead;
		if (!traceArcSubpath(ctx, arc, lo, hi)) continue;
		ctx.lineWidth = st[1];
		ctx.globalAlpha = sheenScale * st[2];
		ctx.stroke();
	}

	const coreScale = op * (dark ? 1 : 0.94);
	for (let i = 0; i < COMET_TAIL_STEPS.length; i++) {
		const st = COMET_TAIL_STEPS[i];
		const segEnd = sHead - dir * (beamLen * st[0]);
		const lo = isUp ? sHead : segEnd;
		const hi = isUp ? segEnd : sHead;
		if (!traceArcSubpath(ctx, arc, lo, hi)) continue;
		ctx.strokeStyle = i >= 10 ? warmStroke : baseStroke;
		ctx.lineWidth = st[1];
		ctx.globalAlpha = coreScale * st[2];
		ctx.stroke();
	}

	if (sprite && sHead >= -4 && sHead <= L + 4) {
		const edgeFade = Math.max(0, Math.min(1, Math.min(sHead + 4, L - sHead + 4) / 9));
		if (edgeFade > 0.01) {
			pointAt(arc, Math.max(0, Math.min(L, sHead)), _arcPtA);
			ctx.globalAlpha = op * edgeFade;
			const r = sprite.radius;
			ctx.drawImage(sprite.canvas, _arcPtA[0] - r, _arcPtA[1] - r, r * 2, r * 2);
		}
	}
}

const topologyWires = {
	speedTier, curve, extraLine, resample, keyframes, dotCount, tripMs,
	playbackRate, beamSpec, beamRate, flowRate, flowOpacity, buildArc, pointAt
};

/* ------------------------------------------------------------------
 * LuCI Network Topology Panel renderer
 * ------------------------------------------------------------------ */
const SVGNS = 'http://www.w3.org/2000/svg';
const COLORS = {
	accent: 'var(--nt-accent)',
	blue: 'var(--nt-blue)',
	green: 'var(--nt-green)',
	teal: 'var(--nt-teal)',
	purple: 'var(--nt-purple)',
	orange: 'var(--nt-orange)',
	red: 'var(--nt-red)',
	gray: 'var(--nt-gray)'
};
const BAND_COLOR = { '2g': COLORS.green, '5g': COLORS.blue, '6g': COLORS.orange, '60g': COLORS.teal };
const PROTO_LABEL = { static: N_('Static address'), dhcp: N_('DHCP client'), pppoe: N_('PPPoE'), none: N_('Unmanaged') };

function svgEl(tag, attrs) {
	const el = document.createElementNS(SVGNS, tag);
	if (attrs) Object.keys(attrs).forEach((k) => el.setAttribute(k, attrs[k]));
	return el;
}

const countText = (n) => (n === 1 ? t('%d device', 1) : t('%d devices', n));
const fmtRate = (bps) => (bps == null ? '—' : fmt.bytesStr(bps, true));
const isReducedMotion = () => !!(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpe?g|gif|webp|avif|svg\+xml)[;,]/i;
const UNSAFE_LOGO_SCHEME_RE = /^(?:javascript|vbscript):/i;
const DATA_SCHEME_RE = /^data:/i;

function parseRgbOpaque(str) {
	if (typeof str !== 'string') return null;
	const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/i.exec(str.trim());
	if (!m) return null;
	const a = m[4] == null ? 1 : +m[4];
	return a > 0.2 ? [+m[1], +m[2], +m[3]] : null;
}

function isDarkMode() {
	if (typeof document === 'undefined') return false;
	const root = document.documentElement;
	if (!root || typeof root.getAttribute !== 'function') return false;
	const attr = root.getAttribute('data-darkmode');
	if (attr === 'true') return true;
	if (attr === 'false') return false;
	if (root.getAttribute('data-theme') === 'dark') return true;
	if ((root.classList && root.classList.contains('dark')) || (document.body && document.body.classList && document.body.classList.contains('dark')))
		return true;
	if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
		const targets = [document.body, root];
		for (let i = 0; i < targets.length; i++) {
			const el = targets[i];
			if (!el) continue;
			try {
				const rgb = parseRgbOpaque(window.getComputedStyle(el).backgroundColor);
				if (rgb) return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) < 128;
			}
			catch (e) { /* fallback */ }
		}
	}
	return !!(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

function resolveRouterLogoSrc() {
	if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return null;
	const sidebar = document.getElementById ? document.getElementById('sidebar') : null;
	const sidebarLogo = (sidebar && typeof sidebar.getAttribute === 'function' && sidebar.getAttribute('data-logo')) || '';
	const customLogo = document.querySelector('.cb-brand-logo[data-custom], .sidebar-logo');
	const raw = sidebarLogo || (customLogo && typeof customLogo.getAttribute === 'function' ? customLogo.getAttribute('src') : '');
	const src = typeof raw === 'string' ? raw.trim() : '';
	if (!src) return null;
	if (src.indexOf('/images/logo.svg') >= 0) return null;
	const compact = src.replace(/[\u0000-\u0020]+/g, '');
	if (UNSAFE_LOGO_SCHEME_RE.test(compact)) return null;
	if (DATA_SCHEME_RE.test(compact) && !SAFE_DATA_IMAGE_RE.test(compact)) return null;
	return src;
}

function syncRouterLogo(n) {
	const src = resolveRouterLogoSrc();
	if (n.routerLogoSrc === src) return;
	n.routerLogoSrc = src;
	n.routerIco.classList.toggle('is-custom', !!src);
	if (src) {
		n.routerIco.innerHTML = '';
		n.routerIco.appendChild(h('img', { src, alt: '' }));
	}
	else {
		n.routerIco.innerHTML = icon('router');
	}
}

function infraStruct(list) {
	return arr(list).map((x) => [
		x.id, x.role, x.port || '',
		x.directDevices.length > 0 ? 1 : 0,
		infraStruct(x.children)
	]);
}

function findInfraNode(list, id) {
	for (let i = 0; i < arr(list).length; i++) {
		const x = list[i];
		if (x.id === id) return x;
		const hit = findInfraNode(x.children, id);
		if (hit) return hit;
	}
	return null;
}

function assignSourceLabel(source, viaPort) {
	if (source === 'manual') return t('Pinned');
	if (source === 'inferred-single-ap') return t('Sole AP');
	if (source === 'inferred-port') return viaPort ? t('Via %s', viaPort) : t('Inferred');
	return '';
}

function structKey(m) {
	if (!m) return 'empty';
	const w = obj(m.wired);
	const infra = arr(m.infra);
	const hideWired = infra.length > 0 && !w.totalCount && arr(w.ports).length === 0 && !w.unassignedCount;
	return JSON.stringify([
		m.mode,
		arr(m.uplinks).map((u) => u.iface),
		m.overflowUplinks || 0,
		arr(m.radios).map((r) => [r.id, arr(r.ssids).map((s) => s.ifname || s.ssid)]),
		infraStruct(infra),
		hideWired ? 0 : 1,
		w.mode,
		w.mode === 'ports' ? arr(w.ports).map((p) => p.port) : arr(w.activePorts).map((p) => p.port),
		w.mode === 'ports' && w.unassignedCount > 0 ? 1 : 0,
		w.overflowPorts || 0,
		arr(m.networks).map((n) => n.name)
	]);
}

function defaultDeviceAvatar(d) {
	const name = cleanHostname(d && d.hostname);
	const ch = name ? Array.from(name)[0].toUpperCase() : null;
	return h('span', { class: 'nt-avatar sm', html: ch ? esc(ch) : icon(d && d.wifi ? 'wifi' : 'laptop') });
}

function TopologyPanel(opts) {
	opts = opts || {};
	this.onFilter = typeof opts.onFilter === 'function' ? opts.onFilter : () => {};
	this.onNavigate = typeof opts.onNavigate === 'function' ? opts.onNavigate : () => {};
	this.renderAvatar = typeof opts.renderAvatar === 'function' ? opts.renderAvatar : null;
	this.identify = typeof opts.identify === 'function' ? opts.identify : null;
	this.urls = opts.urls || {};
	this.key = '';
	this.model = null;
	this.nodes = null;
	this.expanded = null;
	this._expandedSig = '';
	this._expandedSourceEl = null;
	this._expandedSourceBranch = null;
	this._deviceNodes = [];
	this._deviceRateEls = new Map();
	this.colDevices = null;
	this._baseCols = [];
	this.wireMap = Object.create(null);
	this.pinItems = [];
	this.wireRaf = 0;
	this.flowRaf = 0;
	this._expandAnimRaf = 0;
	this._closing = false;
	this._deviceWireOpacity = 1;
	this._lastFrame = 0;
	this._canvasW = 0;
	this._canvasH = 0;
	this._canvasDpr = 0;
	this._paletteKey = '';
	this._palette = null;
	this.ro = null;
	this._mo = null;
	this._laidOut = false;
	this._destroyed = false;

	this.countEl = h('span', { class: 'nt-count' });
	this.legendEl = h('span', { class: 'nt-topo-legend', 'aria-hidden': 'true' }, [
		h('span', { class: 'nt-topo-leg is-down' }, [
			h('span', { class: 'nt-topo-leg-bar' }),
			h('span', { text: t('Download') })
		]),
		h('span', { class: 'nt-topo-leg is-up' }, [
			h('span', { class: 'nt-topo-leg-bar' }),
			h('span', { text: t('Upload') })
		])
	]);
	this.statusEl = h('span', { class: 'nt-pill sm off', text: '…' });
	this.viewAllBtn = h('button', { type: 'button', class: 'nt-link-btn nt-topo-all-btn', text: t('View devices') });
	this.viewAllBtn.addEventListener('click', () => {
		this.setExpanded(null);
		this.onFilter(null);
	});

	this.svg = svgEl('svg', { class: 'nt-topo-wires', 'aria-hidden': 'true', focusable: 'false' });
	this.wireLayer = svgEl('g', { class: 'nt-topo-wire-layer' });
	this.pinLayer = svgEl('g', { class: 'nt-topo-pin-layer' });
	this.svg.appendChild(this.wireLayer);
	this.svg.appendChild(this.pinLayer);
	this.canvas = h('canvas', { class: 'nt-topo-flows', 'aria-hidden': 'true' });
	this.ctx = typeof this.canvas.getContext === 'function' ? this.canvas.getContext('2d') : null;
	this.grid = h('div', { class: 'nt-topo-grid' });
	this.stage = h('div', { class: 'nt-topo-stage' }, [this.svg, this.canvas, this.grid]);
	this.scrollWrap = h('div', { class: 'nt-topo-scroll' }, [this.stage]);

	this.el = h('section', { class: 'cbi-section nt-section nt-topology-section', 'data-panel-key': 'topology' }, [
		h('div', { class: 'nt-section-head' }, [
			h('h3', null, [t('Network Topology'), this.countEl]),
			h('div', { class: 'nt-topo-head-aside' }, [this.legendEl, this.statusEl, this.viewAllBtn])
		]),
		h('div', { class: 'cbi-section-node nt-card nt-topology' }, [this.scrollWrap])
	]);

	this._onKeyDown = (ev) => {
		if (ev && ev.key === 'Escape' && this.expanded) {
			this.setExpanded(null);
			this.onFilter(null);
		}
	};
	this.el.addEventListener('keydown', this._onKeyDown);

	this._onVis = () => {
		if (this._destroyed) return;
		if (document.hidden) this.stopFlows();
		else {
			this.paintWireState();
			this.scheduleWires();
		}
	};
	document.addEventListener('visibilitychange', this._onVis);

	this._rmMq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
	this._onMotion = () => {
		if (this._destroyed) return;
		this.paintWireState();
	};
	if (this._rmMq) {
		if (typeof this._rmMq.addEventListener === 'function')
			this._rmMq.addEventListener('change', this._onMotion);
		else if (typeof this._rmMq.addListener === 'function')
			this._rmMq.addListener(this._onMotion);
	}

	const RO = window.ResizeObserver || (typeof ResizeObserver === 'function' ? ResizeObserver : null);
	if (typeof RO === 'function') {
		this.ro = new RO(() => this.scheduleWires());
		this.ro.observe(this.stage);
	}
	else {
		this._onResize = () => this.scheduleWires();
		window.addEventListener('resize', this._onResize, { passive: true });
	}

	const MO = window.MutationObserver || (typeof MutationObserver === 'function' ? MutationObserver : null);
	if (typeof MO === 'function' && document.documentElement) {
		this._mo = new MO(() => {
			if (this._destroyed) return;
			this._paletteKey = '';
			if (this._laidOut) this.paintWireState();
		});
		const moOpts = { attributes: true, attributeFilter: ['data-darkmode', 'data-theme', 'class', 'style'] };
		this._mo.observe(document.documentElement, moOpts);
		if (document.body) this._mo.observe(document.body, moOpts);
		const appStyle = document.getElementById ? document.getElementById('outline-appearance') : null;
		if (appStyle) this._mo.observe(appStyle, { childList: true, characterData: true, subtree: true });
	}
}

TopologyPanel.structKey = structKey;

TopologyPanel.prototype.render = function (model) {
	if (this._destroyed) return;
	this.model = model || null;
	const k = structKey(this.model);
	if (k !== this.key) {
		this.key = k;
		this.buildSkeleton(this.model);
	}
	if (!this.model) {
		if (this.wireRaf && typeof window.cancelAnimationFrame === 'function')
			window.cancelAnimationFrame(this.wireRaf);
		this.wireRaf = 0;
		this._laidOut = false;
		this.countEl.textContent = '';
		this.statusEl.className = 'nt-pill sm off';
		this.statusEl.textContent = '…';
		return;
	}
	this.updateContent(this.model);
	if (this._laidOut) this.paintWireState();
	else this.scheduleWires();
};

TopologyPanel.prototype.buildSkeleton = function (m) {
	this._clearExpandAnim();
	this._laidOut = false;
	this.stopFlows();
	Object.keys(this.wireMap).forEach((k) => {
		const g = this.wireMap[k];
		if (g.base.parentNode) g.base.parentNode.removeChild(g.base);
		delete this.wireMap[k];
	});
	while (this.pinLayer.firstChild) this.pinLayer.removeChild(this.pinLayer.firstChild);
	this.pinItems = [];
	this.pinKey = '';
	this.grid.innerHTML = '';
	this._baseCols = [];
	if (!m) {
		this.nodes = null;
		return;
	}

	const n = { extra: [], radios: [], infra: [], infraRows: new Map(), wiredPorts: [], unassignedRow: null, activePortPills: [], networks: [] };
	this._expandedSig = '';
	this._expandedSourceEl = null;
	this._expandedSourceBranch = null;
	this._deviceNodes = [];
	this._deviceRateEls.clear();

	// 1. Left column: primary uplink + optional extra WAN lines
	n.gwKicker = h('span', { class: 'nt-topo-kicker' });
	n.gwTag = h('span', { class: 'nt-topo-tag hidden' });
	n.gwTitle = h('span', { class: 'nt-topo-title nt-mono' });
	n.gwSub = h('span', { class: 'nt-topo-sub' });
	n.gwIco = h('span', { class: 'nt-ico', style: '--c:' + COLORS.green, html: icon('globe') });
	n.gw = h('button', { type: 'button', class: 'nt-topo-node nt-topo-gw' }, [
		n.gwIco,
		h('span', { class: 'nt-topo-body' }, [
			h('span', { class: 'nt-topo-kicker-row' }, [n.gwKicker, n.gwTag]),
			n.gwTitle,
			n.gwSub
		])
	]);
	n.gw.addEventListener('click', () => this.onNavigate('network'));

	const upColChildren = [n.gw];
	if (m.uplinks.length > 1 || m.overflowUplinks > 0) {
		const extraWrap = h('div', { class: 'nt-topo-extras' });
		m.uplinks.slice(1).forEach((u) => {
			const en = {
				iface: u.iface,
				kicker: h('span', { class: 'nt-topo-kicker' }),
				title: h('span', { class: 'nt-topo-title nt-mono' }),
				sub: h('span', { class: 'nt-topo-sub nt-mono' })
			};
			en.el = h('button', { type: 'button', class: 'nt-topo-node nt-topo-extra' }, [
				h('span', { class: 'nt-ico', style: '--c:' + COLORS.teal, html: icon('globe') }),
				h('span', { class: 'nt-topo-body' }, [en.kicker, en.title, en.sub])
			]);
			en.el.addEventListener('click', () => this.onNavigate('network'));
			n.extra.push(en);
			extraWrap.appendChild(en.el);
		});
		if (m.overflowUplinks > 0) {
			const moreWanBtn = h('button', { type: 'button', class: 'nt-topo-node nt-topo-extra nt-topo-extra-more', text: t('+%d more', m.overflowUplinks) });
			moreWanBtn.addEventListener('click', () => this.onNavigate('network'));
			n.extraMore = moreWanBtn;
			extraWrap.appendChild(moreWanBtn);
		}
		upColChildren.push(extraWrap);
	}
	const colUp = h('div', { class: 'nt-topo-col nt-topo-col-up' }, upColChildren);

	// 2. Link capsule between primary uplink and router
	n.dnVal = h('span', { class: 'nt-topo-rate nt-topo-dn nt-mono' });
	n.upVal = h('span', { class: 'nt-topo-rate nt-topo-up nt-mono' });
	n.linkMeta = h('span', { class: 'nt-topo-link-meta nt-mono' });
	n.tunnelText = h('span');
	n.tunnelBadge = h('span', { class: 'nt-topo-tunnel hidden' }, [
		h('span', { class: 'nt-topo-tunnel-ico', html: icon('lock') }),
		n.tunnelText
	]);
	n.link = h('div', { class: 'nt-topo-link' }, [
		h('div', { class: 'nt-topo-rates' }, [n.dnVal, n.upVal]),
		n.linkMeta,
		n.tunnelBadge
	]);
	const colLink = h('div', { class: 'nt-topo-col nt-topo-col-link' }, [n.link]);

	// 3. Center hub: this router
	n.routerIco = h('span', { class: 'nt-topo-logo' });
	n.routerLogoSrc = undefined;
	syncRouterLogo(n);
	n.rtTitle = h('span', { class: 'nt-topo-title' });
	n.rtModel = h('span', { class: 'nt-topo-sub' });
	n.rtIp = h('span', { class: 'nt-topo-sub nt-mono' });
	n.rtUp = h('span', { class: 'nt-topo-sub' });
	n.router = h('button', { type: 'button', class: 'nt-topo-node nt-topo-router' }, [
		n.routerIco,
		h('span', { class: 'nt-topo-body' }, [n.rtTitle, n.rtModel, n.rtIp, n.rtUp])
	]);
	n.router.addEventListener('click', () => this.onNavigate('network'));
	const colRouter = h('div', { class: 'nt-topo-col nt-topo-col-router' }, [n.router]);

	// 4. Right column: downstream branches
	const branches = h('div', { class: 'nt-topo-branches' });

	m.radios.forEach((r) => {
		const rn = {
			id: r.id,
			bandKey: r.bandKey,
			badge: h('span', { class: 'nt-band' + (r.bandKey ? ' nt-band-' + r.bandKey : '') }),
			gen: h('span', { class: 'nt-topo-gen' }),
			meta: h('span', { class: 'nt-topo-sub' }),
			rate: h('span', { class: 'nt-topo-branch-rate nt-mono' }),
			ssids: []
		};
		rn.head = h('button', { type: 'button', class: 'nt-topo-branch-head', 'aria-expanded': 'false' }, [
			h('span', { class: 'nt-topo-branch-title' }, [rn.badge, rn.gen]),
			rn.rate,
			rn.meta
		]);
		rn.head.addEventListener('click', () => {
			const cur = this.model && this.model.radios.find((x) => x.id === r.id);
			if (cur && cur.totalClients > 0)
				this.toggleExpanded(
					{ key: 'radio:' + cur.id, kind: 'radio', id: cur.id },
					{ type: 'radio', ifnames: cur.ifnames.slice(), label: cur.band || cur.id }
				);
			else
				this.onNavigate('wireless');
		});

		const rowsWrap = h('div', { class: 'nt-topo-rows' });
		r.ssids.forEach((s, si) => {
			const sn = {
				key: s.ifname || s.ssid,
				ifname: s.ifname,
				name: h('span', { class: 'nt-topo-row-name' }),
				warn: h('span', { class: 'nt-topo-warn hidden', role: 'img', 'aria-label': t('Open network'), title: t('Open network'), html: icon('lock') }),
				count: h('span', { class: 'nt-topo-count-btn' })
			};
			sn.el = h('button', { type: 'button', class: 'nt-topo-row', 'aria-expanded': 'false' }, [
				h('span', { class: 'nt-topo-row-main' }, [sn.name, sn.warn]),
				sn.count
			]);
			sn.el.addEventListener('click', () => {
				const curR = this.model && this.model.radios.find((x) => x.id === r.id);
				const curS = curR && (
					(curR.ssids[si] && (curR.ssids[si].ifname || curR.ssids[si].ssid) === sn.key)
						? curR.ssids[si]
						: curR.ssids.find((x) => (x.ifname || x.ssid) === sn.key)
				);
				if (curS && curS.ifname && curS.on) {
					const lbl = (curS.ssid || t('Hidden network')) + (curS.band ? ' · ' + curS.band : '');
					this.toggleExpanded(
						{ key: 'ssid:' + curS.ifname, kind: 'ssid', radioId: r.id, ifname: curS.ifname },
						{ type: 'ssid', ifname: curS.ifname, label: lbl }
					);
				}
				else {
					this.onNavigate('wireless');
				}
			});
			rn.ssids.push(sn);
			rowsWrap.appendChild(sn.el);
		});

		rn.el = h('div', { class: 'nt-topo-node nt-topo-branch nt-topo-radio' }, [rn.head, rowsWrap]);
		n.radios.push(rn);
		branches.appendChild(rn.el);
	});

	// Configured AP / Switch branches
	const addInfraRows = (wrap, kids, rootEl, depth) => {
		arr(kids).forEach((ch) => {
			const isAp = ch.role === 'ap';
			const rn = {
				id: ch.id,
				role: ch.role,
				branchEl: rootEl,
				isRoot: false,
				name: h('span', { class: 'nt-topo-row-name' }),
				badge: h('span', { class: 'nt-topo-infra-pill' + (isAp ? ' is-ap' : '') }),
				meta: h('span', { class: 'nt-topo-speed hidden' }),
				count: h('span', { class: 'nt-topo-count-btn' })
			};
			rn.el = h('button', {
				type: 'button',
				class: 'nt-topo-row nt-topo-infra-row' + (depth > 0 ? ' is-nested' : ''),
				'aria-expanded': 'false',
				style: depth > 0 ? ('padding-left:' + (8 + depth * 14) + 'px') : null
			}, [
				h('span', { class: 'nt-topo-row-main' }, [
					h('span', { class: 'nt-topo-switch-ico' + (isAp ? ' is-ap' : ''), html: icon(isAp ? 'ap' : 'switch') }),
					rn.name,
					rn.badge,
					rn.meta
				]),
				rn.count
			]);
			rn.el.addEventListener('click', () => {
				const cur = this.model && findInfraNode(this.model.infra, ch.id);
				if (!cur) return;
				this.toggleExpanded(
					{ key: 'infra:' + cur.id, kind: 'infra', id: cur.id },
					{ type: 'infra', id: cur.id, label: cur.label, macs: cur.allDevices.map((d) => d.macaddr).filter(Boolean) }
				);
			});
			n.infraRows.set(ch.id, rn);
			wrap.appendChild(rn.el);
			if (ch.children && ch.children.length) addInfraRows(wrap, ch.children, rootEl, depth + 1);
		});
	};

	arr(m.infra).forEach((inf) => {
		const isAp = inf.role === 'ap';
		const titleEl = h('span', { class: 'nt-topo-infra-name' });
		const roleBadge = h('span', { class: 'nt-topo-infra-pill' + (isAp ? ' is-ap' : '') });
		const rateEl = h('span', { class: 'nt-topo-branch-rate nt-mono' });
		const countEl = h('span', { class: 'nt-topo-count-btn' });
		const subEl = h('span', { class: 'nt-topo-sub' });
		const headEl = h('button', { type: 'button', class: 'nt-topo-branch-head nt-topo-infra-head', 'aria-expanded': 'false' }, [
			h('span', { class: 'nt-topo-branch-title' }, [
				h('span', { class: 'nt-ico nt-topo-ico-sm', style: '--c:' + (isAp ? COLORS.blue : COLORS.accent), html: icon(isAp ? 'ap' : 'switch') }),
				titleEl,
				roleBadge
			]),
			rateEl,
			countEl,
			subEl
		]);
		headEl.addEventListener('click', () => {
			const cur = this.model && findInfraNode(this.model.infra, inf.id);
			if (!cur) return;
			this.toggleExpanded(
				{ key: 'infra:' + cur.id, kind: 'infra', id: cur.id },
				{ type: 'infra', id: cur.id, label: cur.label, macs: cur.allDevices.map((d) => d.macaddr).filter(Boolean) }
			);
		});

		const rowsWrap = h('div', { class: 'nt-topo-rows' });
		const branchEl = h('div', { class: 'nt-topo-node nt-topo-branch nt-topo-infra' + (isAp ? ' is-ap' : ' is-switch') }, [headEl, rowsWrap]);
		let directRow = null;
		if (inf.children && inf.children.length) {
			addInfraRows(rowsWrap, inf.children, branchEl, 0);
			if (inf.directDevices.length > 0) {
				const dCount = h('span', { class: 'nt-topo-count-btn' });
				const dEl = h('button', { type: 'button', class: 'nt-topo-row nt-topo-infra-direct', 'aria-expanded': 'false' }, [
					h('span', { class: 'nt-topo-row-main' }, [
						h('span', { class: 'nt-topo-row-name', text: t('Direct devices') })
					]),
					dCount
				]);
				dEl.addEventListener('click', () => {
					const cur = this.model && findInfraNode(this.model.infra, inf.id);
					if (!cur) return;
					this.toggleExpanded(
						{ key: 'infra-direct:' + cur.id, kind: 'infra-direct', id: cur.id },
						{ type: 'infra', id: cur.id, label: cur.label + ' · ' + t('Direct'), macs: cur.directDevices.map((d) => d.macaddr).filter(Boolean) }
					);
				});
				directRow = { el: dEl, count: dCount };
				rowsWrap.appendChild(dEl);
			}
		}

		const rec = {
			id: inf.id,
			role: inf.role,
			el: branchEl,
			head: headEl,
			title: titleEl,
			roleBadge,
			rate: rateEl,
			count: countEl,
			sub: subEl,
			directRow,
			isRoot: true,
			branchEl
		};
		n.infra.push(rec);
		n.infraRows.set(inf.id, rec);
		branches.appendChild(branchEl);
	});

	// Wired branch
	n.wiredRate = h('span', { class: 'nt-topo-branch-rate nt-mono' });
	n.wiredCount = h('span', { class: 'nt-topo-count-btn' });
	n.wiredHead = h('button', { type: 'button', class: 'nt-topo-branch-head nt-topo-wired-head', 'aria-expanded': 'false' }, [
		h('span', { class: 'nt-topo-branch-title' }, [
			h('span', { class: 'nt-ico nt-topo-ico-sm', style: '--c:' + COLORS.accent, html: icon('ports') }),
			h('span', { text: t('Wired') })
		]),
		n.wiredRate,
		n.wiredCount
	]);
	n.wiredHead.addEventListener('click', () => {
		this.toggleExpanded(
			{ key: 'wired', kind: 'wired' },
			{ type: 'wired', label: t('Wired') }
		);
	});

	const wiredBody = h('div', { class: 'nt-topo-rows' });
	if (m.wired.mode === 'ports') {
		m.wired.ports.forEach((p) => {
			const pn = {
				port: p.port,
				swIco: h('span', { class: 'nt-topo-switch-ico hidden', role: 'img', 'aria-label': t('Switch / Bridge'), title: t('Multiple devices sharing this port'), html: icon('switch') }),
				name: h('span', { class: 'nt-topo-row-name nt-mono' }),
				speed: h('span', { class: 'nt-topo-speed' }),
				rate: h('span', { class: 'nt-topo-row-rate nt-mono' }),
				count: h('span', { class: 'nt-topo-count-btn' })
			};
			pn.el = h('button', { type: 'button', class: 'nt-topo-row', 'aria-expanded': 'false' }, [
				h('span', { class: 'nt-topo-row-main' }, [pn.swIco, pn.name, pn.speed]),
				pn.rate,
				pn.count
			]);
			pn.el.addEventListener('click', () => {
				this.toggleExpanded(
					{ key: 'port:' + p.port, kind: 'port', port: p.port },
					{ type: 'port', port: p.port, label: p.port }
				);
			});
			n.wiredPorts.push(pn);
			wiredBody.appendChild(pn.el);
		});
		if (m.wired.unassignedCount > 0) {
			const un = {
				name: h('span', { class: 'nt-topo-row-name', text: t('Unassigned') }),
				count: h('span', { class: 'nt-topo-count-btn' })
			};
			un.el = h('button', { type: 'button', class: 'nt-topo-row nt-topo-row-unassigned', 'aria-expanded': 'false', title: t('Wired devices without a live bridge port entry') }, [
				h('span', { class: 'nt-topo-row-main' }, [un.name]),
				un.count
			]);
			un.el.addEventListener('click', () => {
				this.toggleExpanded(
					{ key: 'unassigned', kind: 'unassigned' },
					{ type: 'unassigned', label: t('Unassigned') }
				);
			});
			n.unassignedRow = un;
			wiredBody.appendChild(un.el);
		}
		if (m.wired.overflowPorts > 0) {
			const moreBtn = h('button', { type: 'button', class: 'nt-topo-row nt-topo-row-more', text: t('+%d ports', m.wired.overflowPorts) });
			moreBtn.addEventListener('click', () => {
				this.toggleExpanded(
					{ key: 'wired', kind: 'wired' },
					{ type: 'wired', label: t('Wired') }
				);
			});
			wiredBody.appendChild(moreBtn);
		}
	}
	else if (m.wired.activePorts.length) {
		const pills = h('div', { class: 'nt-topo-port-pills' });
		m.wired.activePorts.forEach((p) => {
			const pill = h('span', { class: 'nt-topo-port-pill nt-mono' });
			n.activePortPills.push({ port: p.port, el: pill });
			pills.appendChild(pill);
		});
		wiredBody.appendChild(pills);
	}
	n.wired = h('div', { class: 'nt-topo-node nt-topo-branch nt-topo-wired' }, [n.wiredHead, wiredBody]);
	const hideEmptyWired = arr(m.infra).length > 0 && !m.wired.totalCount && arr(m.wired.ports).length === 0 && !m.wired.unassignedCount;
	n.wiredVisible = !hideEmptyWired;
	if (!hideEmptyWired) branches.appendChild(n.wired);

	// Extra logical networks when no wireless hardware exists
	m.networks.forEach((net) => {
		const nn = {
			name: net.name,
			title: h('span', { class: 'nt-topo-title' }),
			sub: h('span', { class: 'nt-topo-sub nt-mono' }),
			rate: h('span', { class: 'nt-topo-branch-rate nt-mono' })
		};
		nn.el = h('button', { type: 'button', class: 'nt-topo-node nt-topo-net' }, [
			h('span', { class: 'nt-ico nt-topo-ico-sm', style: '--c:' + COLORS.teal, html: icon('globe') }),
			h('span', { class: 'nt-topo-body' }, [nn.title, nn.sub]),
			nn.rate
		]);
		nn.el.addEventListener('click', () => this.onNavigate('network'));
		n.networks.push(nn);
		branches.appendChild(nn.el);
	});

	const colDown = h('div', { class: 'nt-topo-col nt-topo-col-down' }, [branches]);
	this.colDevices = h('div', { class: 'nt-topo-col nt-topo-col-devices hidden' });
	this.grid.appendChild(colUp);
	this.grid.appendChild(colLink);
	this.grid.appendChild(colRouter);
	this.grid.appendChild(colDown);
	this.grid.appendChild(this.colDevices);
	this._baseCols = [colUp, colLink, colRouter, colDown];
	this.nodes = n;
};

TopologyPanel.prototype.updateContent = function (m) {
	const n = this.nodes;
	if (!n || !m) return;

	this.countEl.textContent = m.totalDevices != null ? String(m.totalDevices) : '';
	this.statusEl.className = 'nt-pill sm ' + (m.router.online ? 'ok' : 'bad');
	this.statusEl.textContent = m.router.online ? t('Online') : t('Offline');

	const main = m.uplinks[0] || null;
	const mainActive = !!(main && main.up && main.defaultRoute);
	const multi = m.uplinks.length > 1;
	n.gw.classList.toggle('is-off', !mainActive);
	n.gwIco.style.setProperty('--c', mainActive ? COLORS.green : COLORS.gray);
	n.gwKicker.textContent = multi && main ? main.iface.toUpperCase() : (m.mode === 'ap' ? t('Upstream gateway') : t('Internet'));
	n.gwTag.classList.toggle('hidden', !multi);
	if (multi) n.gwTag.textContent = mainActive && main.tunnel ? t('Via %s', main.tunnel.iface) : t('Default route');

	const mainIp = main && main.ipv4[0] ? main.ipv4[0].split('/')[0] : null;
	n.gwTitle.textContent = !mainActive
		? t('No default route')
		: (m.mode === 'ap'
			? (main.gateway || mainIp || main.l3dev || t('No default route'))
			: (mainIp || main.gateway || main.l3dev || t('No default route')));
	const protoStr = main && main.proto ? (getOwn(PROTO_LABEL, main.proto) ? t(PROTO_LABEL[main.proto]) : main.proto.toUpperCase()) : '';
	const natStr = main && main.nat === 'private' ? t('Double NAT') : (main && main.nat === 'shared' ? t('CGNAT') : '');
	const dnsStr = main && main.dns[0] ? 'DNS ' + main.dns[0] : '';
	n.gwSub.textContent = (mainActive || (main && main.isWan) ? [protoStr, natStr || dnsStr].filter(Boolean).join(' · ') : '') || '—';
	n.gw.title = mainActive
		? [
			main.iface ? main.iface.toUpperCase() : '',
			m.mode === 'ap' ? mainIp : (main.gateway ? t('Gateway') + ' ' + main.gateway : ''),
			main.ipv6[0] ? main.ipv6[0] : ''
		].filter(Boolean).join('\n')
		: (main && main.isWan && main.iface ? main.iface.toUpperCase() : '');

	n.dnVal.textContent = '↓ ' + fmtRate(mainActive && main.rate ? main.rate.down : null);
	n.upVal.textContent = '↑ ' + fmtRate(mainActive && main.rate ? main.rate.up : null);
	n.linkMeta.textContent = (main && (mainActive || main.isWan) ? [main.dev, formatSpeed(main.speed)].filter(Boolean).join(' · ') : '') || '—';
	const tun = mainActive && main.tunnel ? main.tunnel : null;
	n.tunnelBadge.classList.toggle('hidden', !tun);
	if (tun) {
		n.tunnelText.textContent = [tun.iface, tun.proto ? tun.proto.toUpperCase() : ''].filter(Boolean).join(' · ');
		n.tunnelBadge.title = tun.rate ? '↓ ' + fmtRate(tun.rate.down) + ' · ↑ ' + fmtRate(tun.rate.up) : tun.iface;
	}
	else {
		n.tunnelBadge.title = '';
	}

	n.extra.forEach((en) => {
		const u = m.uplinks.find((x) => x.iface === en.iface);
		if (!u) return;
		const active = !!(u.up && u.defaultRoute);
		en.el.classList.toggle('is-off', u.carrier === false || !active);
		en.kicker.textContent = u.iface.toUpperCase();
		en.title.textContent = (u.ipv4[0] && u.ipv4[0].split('/')[0]) || u.gateway || u.l3dev || '—';
		en.sub.textContent = active && u.rate
			? (u.rate.down + u.rate.up > 0 ? '↓ ' + fmtRate(u.rate.down) + ' · ↑ ' + fmtRate(u.rate.up) : t('Idle'))
			: '—';
	});

	syncRouterLogo(n);
	n.rtTitle.textContent = m.router.hostname;
	n.rtModel.textContent = m.router.model || '';
	n.rtModel.classList.toggle('hidden', !m.router.model);
	n.rtIp.textContent = m.router.ip || '—';
	n.rtUp.textContent = m.router.uptime != null ? t('Uptime') + ' · ' + fmt.duration(m.router.uptime) : '';
	n.rtUp.classList.toggle('hidden', m.router.uptime == null);

	n.radios.forEach((rn) => {
		const r = m.radios.find((x) => x.id === rn.id);
		if (!r) return;
		rn.el.classList.toggle('is-off', !r.up);
		rn.badge.className = 'nt-band' + (r.bandKey ? ' nt-band-' + r.bandKey : '');
		rn.badge.textContent = r.band || r.id;
		rn.gen.textContent = r.gen || '';
		rn.gen.classList.toggle('hidden', !r.gen);
		rn.meta.textContent = [r.channel ? 'CH ' + r.channel : null, r.width].filter(Boolean).join(' · ');
		rn.rate.textContent = !r.up ? t('Off') : (r.rate ? '↓ ' + fmtRate(r.rate.down) : '');
		rn.ssids.forEach((sn, si) => {
			const s = (r.ssids[si] && (r.ssids[si].ifname || r.ssids[si].ssid) === sn.key)
				? r.ssids[si]
				: r.ssids.find((x) => (x.ifname || x.ssid) === sn.key);
			if (!s) return;
			sn.el.classList.toggle('is-off', !s.on);
			sn.name.textContent = s.ssid || t('Hidden network');
			sn.warn.classList.toggle('hidden', !s.open);
			if (!s.on) sn.count.textContent = t('Off');
			else if (s.clients != null) sn.count.textContent = countText(s.clients) + ' ›';
			else sn.count.textContent = t('On');
		});
	});

	n.wiredRate.textContent = m.wired.rate ? '↓ ' + fmtRate(m.wired.rate.down) : '';
	n.wiredCount.textContent = m.wired.totalCount != null ? countText(m.wired.totalCount) + ' ›' : '—';
	n.wiredPorts.forEach((pn) => {
		const p = m.wired.ports.find((x) => x.port === pn.port);
		if (!p) return;
		const isSw = !!(p.isSwitch || p.count >= 2);
		pn.swIco.classList.toggle('hidden', !isSw);
		pn.el.title = isSw ? t('%d devices sharing this port (switch / bridge)', p.count) : '';
		pn.name.textContent = p.port;
		pn.speed.textContent = formatSpeed(p.speed);
		pn.speed.classList.toggle('hidden', !pn.speed.textContent);
		pn.rate.textContent = p.rate && (p.rate.down + p.rate.up > 0) ? '↓ ' + fmtRate(p.rate.down) : '';
		pn.count.textContent = countText(p.count) + ' ›';
	});
	if (n.unassignedRow) {
		n.unassignedRow.count.textContent = countText(m.wired.unassignedCount || 0) + ' ›';
	}
	n.activePortPills.forEach((ap) => {
		const p = m.wired.activePorts.find((x) => x.port === ap.port);
		if (!p) return;
		ap.el.textContent = p.speed ? p.port + ' · ' + formatSpeed(p.speed) : p.port;
	});

	const paintInfraTree = (list) => {
		arr(list).forEach((inf) => {
			const rec = n.infraRows.get(inf.id);
			if (!rec) return;
			const isAp = inf.role === 'ap';
			const sp = formatSpeed(inf.speed);
			const cnt = inf.totalClients || 0;
			if (rec.isRoot) {
				rec.el.classList.toggle('is-off', !inf.online);
				rec.title.textContent = inf.label;
				rec.roleBadge.textContent = isAp ? t('AP') : t('Switch');
				rec.rate.textContent = !inf.online ? t('Offline') : (inf.rate ? '↓ ' + fmtRate(inf.rate.down) : '');
				rec.count.textContent = countText(cnt) + ' ›';
				const metaBits = [
					inf.port || null,
					sp || null,
					inf.ip || null,
					!inf.online ? t('Offline') : null
				].filter(Boolean);
				rec.sub.textContent = metaBits.join(' · ');
				if (rec.directRow) rec.directRow.count.textContent = countText(inf.directDevices.length) + ' ›';
			}
			else {
				rec.el.classList.toggle('is-off', !inf.online);
				rec.name.textContent = inf.label;
				rec.badge.textContent = isAp ? t('AP') : t('Switch');
				const meta = !inf.online ? t('Offline') : (inf.ip || (inf.port && inf.linkSource !== 'port' ? inf.port : ''));
				rec.meta.textContent = meta;
				rec.meta.classList.toggle('hidden', !meta);
				rec.count.textContent = countText(cnt) + ' ›';
			}
			if (inf.children && inf.children.length) paintInfraTree(inf.children);
		});
	};
	paintInfraTree(m.infra);

	n.networks.forEach((nn) => {
		const net = m.networks.find((x) => x.name === nn.name);
		if (!net) return;
		nn.title.textContent = net.name.toUpperCase();
		nn.sub.textContent = net.ip || net.dev || '—';
		nn.rate.textContent = net.rate && (net.rate.down + net.rate.up > 0) ? '↓ ' + fmtRate(net.rate.down) : '';
	});
	this.syncExpandedColumn(false);
};

TopologyPanel.prototype.toggleExpanded = function (target, filter) {
	if (this.expanded && target && this.expanded.key === target.key) {
		this.setExpanded(null);
		this.onFilter(null);
		return;
	}
	this.expanded = target || null;
	this.syncExpandedColumn(true);
	this.onFilter(filter || null);
};

TopologyPanel.prototype.setExpanded = function (target) {
	const prevKey = this.expanded ? this.expanded.key : null;
	const nextKey = target ? target.key : null;
	this.expanded = target || null;
	if (prevKey !== nextKey)
		this.syncExpandedColumn(false);
};

TopologyPanel.prototype.resolveExpanded = function () {
	const exp = this.expanded, m = this.model, n = this.nodes;
	if (!exp || !m || !n) return null;
	if (exp.kind === 'ssid') {
		const rn = n.radios.find((x) => x.id === exp.radioId);
		const r = m.radios.find((x) => x.id === exp.radioId);
		if (!rn || !r) return null;
		const sn = rn.ssids.find((x) => x.ifname === exp.ifname);
		const s = r.ssids.find((x) => x.ifname === exp.ifname);
		if (!sn || !s || !s.on) return null;
		const devs = arr(s.devices);
		return {
			key: exp.key,
			sourceEl: sn.el,
			sourceBranch: rn.el,
			color: getOwn(BAND_COLOR, r.bandKey) || COLORS.blue,
			title: s.ssid || t('Hidden network'),
			badge: r.band || r.id,
			badgeCls: 'nt-band' + (r.bandKey ? ' nt-band-' + r.bandKey : ''),
			sub: [t('Wi-Fi AP'), s.encryption, countText(devs.length)].filter(Boolean).join(' · '),
			showPort: false,
			devices: devs
		};
	}
	if (exp.kind === 'radio') {
		const rn = n.radios.find((x) => x.id === exp.id);
		const r = m.radios.find((x) => x.id === exp.id);
		if (!rn || !r) return null;
		const seen = new Set();
		const devs = [];
		arr(r.ssids).forEach((s) => {
			arr(s.devices).forEach((d) => {
				const k = d.macaddr || d.ipaddr;
				if (!k || seen.has(k)) return;
				seen.add(k);
				devs.push(d);
			});
		});
		return {
			key: exp.key,
			sourceEl: rn.head,
			sourceBranch: rn.el,
			color: getOwn(BAND_COLOR, r.bandKey) || COLORS.blue,
			title: r.band || r.id,
			badge: r.gen || null,
			badgeCls: 'nt-topo-gen',
			sub: [t('Wi-Fi AP'), countText(devs.length)].filter(Boolean).join(' · '),
			showPort: false,
			devices: devs
		};
	}
	if (exp.kind === 'port') {
		const pn = n.wiredPorts.find((x) => x.port === exp.port);
		const p = m.wired.ports.find((x) => x.port === exp.port);
		if (!pn || !p) return null;
		const devs = arr(p.devices);
		const isSw = !!(p.isSwitch || devs.length >= 2);
		const sp = formatSpeed(p.speed);
		return {
			key: exp.key,
			sourceEl: pn.el,
			sourceBranch: n.wired,
			color: COLORS.accent,
			title: p.port,
			badge: isSw ? t('Switch / Bridge') : (sp || null),
			badgeCls: isSw ? 'nt-topo-switch-pill' : 'nt-topo-speed',
			sub: [isSw && sp ? sp : null, countText(devs.length)].filter(Boolean).join(' · '),
			showPort: false,
			devices: devs
		};
	}
	if (exp.kind === 'unassigned') {
		if (!n.unassignedRow || !(m.wired.unassignedCount > 0)) return null;
		const devs = arr(m.wired.unassignedDevices);
		return {
			key: exp.key,
			sourceEl: n.unassignedRow.el,
			sourceBranch: n.wired,
			color: COLORS.gray,
			title: t('Unassigned'),
			badge: null,
			badgeCls: '',
			sub: [t('No live port'), countText(devs.length)].filter(Boolean).join(' · '),
			showPort: false,
			devices: devs
		};
	}
	if (exp.kind === 'infra' || exp.kind === 'infra-direct') {
		const inf = findInfraNode(m.infra, exp.id);
		const rec = n.infraRows.get(exp.id);
		if (!inf || !rec) return null;
		const isDirect = exp.kind === 'infra-direct';
		const sourceEl = isDirect && rec.directRow ? rec.directRow.el : (rec.isRoot ? rec.head : rec.el);
		const devs = isDirect ? arr(inf.directDevices) : arr(inf.allDevices);
		const isAp = inf.role === 'ap';
		return {
			key: exp.key,
			sourceEl,
			sourceBranch: rec.branchEl,
			color: isAp ? COLORS.blue : COLORS.accent,
			title: isDirect ? inf.label + ' · ' + t('Direct') : inf.label,
			badge: isAp ? t('Access point') : t('Switch'),
			badgeCls: 'nt-topo-infra-pill' + (isAp ? ' is-ap' : ''),
			sub: [inf.port || null, inf.ip || null, !inf.online ? t('Offline') : null, countText(devs.length)].filter(Boolean).join(' · '),
			showPort: false,
			devices: devs
		};
	}
	if (exp.kind === 'wired') {
		const devs = arr(m.wired.devices);
		return {
			key: exp.key,
			sourceEl: n.wiredHead,
			sourceBranch: n.wired,
			color: COLORS.accent,
			title: t('Wired'),
			badge: null,
			badgeCls: '',
			sub: countText(devs.length),
			showPort: true,
			devices: devs
		};
	}
	return null;
};

const EXPAND_OPEN_MS = 300;
const EXPAND_SWITCH_MS = 220;
const EXPAND_CLOSE_OUT_MS = 180;
const EXPAND_CLOSE_FLIP_MS = 260;
const EXPAND_SLIDE_PX = 28;

function setCssProp(el, prop, val) {
	if (!el || !el.style) return;
	if (!val && typeof el.style.removeProperty === 'function') el.style.removeProperty(prop);
	else if (typeof el.style.setProperty === 'function') el.style.setProperty(prop, val || '');
}

function easeOutQuart(p) {
	const t = Math.max(0, Math.min(1, p));
	return 1 - Math.pow(1 - t, 4);
}

function easeInQuad(p) {
	const t = Math.max(0, Math.min(1, p));
	return t * t;
}

TopologyPanel.prototype._clearExpandAnim = function () {
	if (this._expandAnimRaf && typeof window.cancelAnimationFrame === 'function')
		window.cancelAnimationFrame(this._expandAnimRaf);
	this._expandAnimRaf = 0;
	this._closing = false;
	this._deviceWireOpacity = 1;
	if (this.stage && this.stage.classList) this.stage.classList.remove('is-animating');
	arr(this._baseCols).forEach((col) => {
		setCssProp(col, 'transform', '');
		setCssProp(col, 'will-change', '');
	});
	if (this.colDevices) {
		setCssProp(this.colDevices, 'transform', '');
		setCssProp(this.colDevices, 'opacity', '');
		setCssProp(this.colDevices, 'will-change', '');
	}
	Object.keys(this.wireMap || {}).forEach((k) => {
		if (k.startsWith('d:') && this.wireMap[k] && this.wireMap[k].base)
			setCssProp(this.wireMap[k].base, 'opacity', '');
	});
};

TopologyPanel.prototype._canAnimateExpand = function () {
	return !this._destroyed &&
		!!(this.stage && this.stage.isConnected) &&
		this._laidOut &&
		!isReducedMotion() &&
		typeof window.requestAnimationFrame === 'function';
};

TopologyPanel.prototype._snapshotBaseCols = function () {
	if (!this._baseCols || !this._baseCols.length || !this.stage || !this.stage.isConnected) return null;
	return this._baseCols.map((col) => col.getBoundingClientRect().left);
};

TopologyPanel.prototype._runAnimLoop = function (durationMs, onStep, onDone) {
	if (this._expandAnimRaf && typeof window.cancelAnimationFrame === 'function')
		window.cancelAnimationFrame(this._expandAnimRaf);
	let t0 = null;
	const tick = (ts) => {
		this._expandAnimRaf = 0;
		if (this._destroyed || !this.stage.isConnected || isReducedMotion()) {
			this._clearExpandAnim();
			this.drawWires();
			if (onDone) onDone(true);
			return;
		}
		const now = finite(ts) ? ts : Date.now();
		if (t0 === null) t0 = now;
		const p = durationMs > 0 ? Math.min(1, (now - t0) / durationMs) : 1;
		onStep(p);
		if (p < 1) {
			this._expandAnimRaf = window.requestAnimationFrame(tick);
		}
		else if (onDone) {
			onDone(false);
		}
	};
	this._expandAnimRaf = window.requestAnimationFrame(tick);
};

TopologyPanel.prototype._animateOpenOrSwitch = function (fromLefts, isSwitch) {
	const cols = this._baseCols || [];
	const deltas = fromLefts && fromLefts.length === cols.length
		? cols.map((col, i) => fromLefts[i] - col.getBoundingClientRect().left)
		: cols.map(() => 0);
	const slidePx = isSwitch ? 14 : EXPAND_SLIDE_PX;
	const duration = isSwitch ? EXPAND_SWITCH_MS : EXPAND_OPEN_MS;

	this.stage.classList.add('is-animating');
	cols.forEach((col, i) => {
		if (Math.abs(deltas[i]) > 0.5) setCssProp(col, 'will-change', 'transform');
	});
	setCssProp(this.colDevices, 'will-change', 'transform, opacity');

	const applyFrame = (p) => {
		const e = easeOutQuart(p);
		const rem = 1 - e;
		cols.forEach((col, i) => {
			if (Math.abs(deltas[i]) > 0.5)
				setCssProp(col, 'transform', 'translateX(' + (deltas[i] * rem).toFixed(2) + 'px)');
		});
		setCssProp(this.colDevices, 'transform', 'translateX(' + (slidePx * rem).toFixed(2) + 'px)');
		setCssProp(this.colDevices, 'opacity', e.toFixed(3));
		this._deviceWireOpacity = e;
		this.drawWires();
	};

	applyFrame(0);
	this._runAnimLoop(duration, applyFrame, () => {
		this._clearExpandAnim();
		this.drawWires();
	});
};

TopologyPanel.prototype._finalizeCollapse = function () {
	this.expanded = null;
	this._activeExpandedKey = '';
	this._expandedSig = '';
	this._expandedSourceBranch = null;
	this._deviceNodes = [];
	this._deviceRateEls.clear();
	this.colDevices.classList.add('hidden');
	this.colDevices.innerHTML = '';
	this.stage.classList.remove('is-expanded');
};

TopologyPanel.prototype.syncExpandedColumn = function (shouldScroll) {
	if (this._destroyed || !this.colDevices) return;
	const info = this.resolveExpanded();
	const prevKey = this._activeExpandedKey || '';
	const wasExpanded = !this.colDevices.classList.contains('hidden');
	const canAnim = this._canAnimateExpand();

	if (this._expandedSourceEl && (!info || info.sourceEl !== this._expandedSourceEl)) {
		this._expandedSourceEl.classList.remove('is-expanded');
		this._expandedSourceEl.setAttribute('aria-expanded', 'false');
		this._expandedSourceEl = null;
	}
	if (!info) {
		if (!wasExpanded) {
			this._clearExpandAnim();
			this._finalizeCollapse();
			this.scheduleWires();
			return;
		}
		if (!canAnim || this._closing) {
			if (!canAnim) {
				this._clearExpandAnim();
				this._finalizeCollapse();
				this.scheduleWires();
			}
			return;
		}
		this._closing = true;
		this.stage.classList.add('is-animating');
		setCssProp(this.colDevices, 'will-change', 'transform, opacity');
		const applyExit = (p) => {
			const e = easeInQuad(p);
			setCssProp(this.colDevices, 'transform', 'translateX(' + (22 * e).toFixed(2) + 'px)');
			setCssProp(this.colDevices, 'opacity', (1 - e).toFixed(3));
			this._deviceWireOpacity = 1 - e;
			this.drawWires();
		};
		this._runAnimLoop(EXPAND_CLOSE_OUT_MS, applyExit, (aborted) => {
			if (aborted || this._destroyed) return;
			const fromLefts = this._snapshotBaseCols();
			this._clearExpandAnim();
			this._finalizeCollapse();
			const cols = this._baseCols || [];
			const deltas = fromLefts && fromLefts.length === cols.length
				? cols.map((col, i) => fromLefts[i] - col.getBoundingClientRect().left)
				: cols.map(() => 0);
			const anyShift = deltas.some((d) => Math.abs(d) > 0.5);
			if (!anyShift || !this._canAnimateExpand()) {
				this.drawWires();
				return;
			}
			this.stage.classList.add('is-animating');
			cols.forEach((col, i) => {
				if (Math.abs(deltas[i]) > 0.5) setCssProp(col, 'will-change', 'transform');
			});
			const applyBack = (p) => {
				const rem = 1 - easeOutQuart(p);
				cols.forEach((col, i) => {
					if (Math.abs(deltas[i]) > 0.5)
						setCssProp(col, 'transform', 'translateX(' + (deltas[i] * rem).toFixed(2) + 'px)');
				});
				this.drawWires();
			};
			applyBack(0);
			this._runAnimLoop(EXPAND_CLOSE_FLIP_MS, applyBack, () => {
				this._clearExpandAnim();
				this.drawWires();
			});
		});
		return;
	}

	const keyChanged = info.key !== prevKey || !wasExpanded || this._closing;
	const fromLefts = (canAnim && keyChanged) ? this._snapshotBaseCols() : null;
	if (keyChanged && (this._expandAnimRaf || this._closing)) this._clearExpandAnim();

	this._activeExpandedKey = info.key;
	this._expandedSourceEl = info.sourceEl;
	this._expandedSourceBranch = info.sourceBranch;
	info.sourceEl.classList.add('is-expanded');
	info.sourceEl.setAttribute('aria-expanded', 'true');
	this.stage.classList.add('is-expanded');
	this.colDevices.classList.remove('hidden');

	const identified = info.devices.map((d) => ({
		d,
		id: this.identify ? (this.identify(d) || { brand: null, type: null, priv: false }) : { brand: null, type: null, priv: false }
	}));
	const sig = JSON.stringify([
		info.key, info.title, info.badge, info.sub, info.showPort,
		identified.map(({ d, id }) => [
			d.macaddr, d.hostname, d.ipaddr, d.ip6addr, d.port,
			d.assignSource || '', d.viaPort || '',
			d.wifi && d.wifi.signal,
			id.key, id.brand && id.brand.n, id.type, !!id.priv
		])
	]);

	if (sig !== this._expandedSig) {
		this._expandedSig = sig;
		this._deviceNodes = [];
		this._deviceRateEls.clear();
		this.colDevices.innerHTML = '';

		const closeBtn = h('button', {
			type: 'button',
			class: 'nt-topo-devices-close',
			'aria-label': t('Collapse'),
			title: t('Collapse'),
			html: icon('close')
		});
		closeBtn.addEventListener('click', () => {
			this.setExpanded(null);
			this.onFilter(null);
		});

		const head = h('div', { class: 'nt-topo-devices-head' }, [
			h('div', { class: 'nt-topo-devices-head-main' }, [
				h('div', { class: 'nt-topo-devices-title-row' }, [
					h('span', { class: 'nt-topo-devices-title', text: info.title }),
					info.badge ? h('span', { class: info.badgeCls, text: info.badge }) : null
				]),
				info.sub ? h('span', { class: 'nt-topo-sub', text: info.sub }) : null
			]),
			closeBtn
		]);
		this.colDevices.appendChild(head);

		const listWrap = h('div', { class: 'nt-topo-devices-list' });
		if (!identified.length) {
			listWrap.appendChild(h('div', { class: 'nt-topo-devices-empty', text: t('No connected devices') }));
		}
		else {
			identified.forEach(({ d, id }) => {
				const kind = id.brand ? id.brand.n : null;
				const name = d.hostname || (kind ? t('%s device', kind) : t('Unknown device'));
				const addr = d.ipaddr || d.ip6addr || (d.macaddr ? d.macaddr.toUpperCase() : '');
				const avatar = this.renderAvatar ? this.renderAvatar(d, id, true) : defaultDeviceAvatar(d);
				const metaBits = [];
				if (info.showPort && d.port) metaBits.push(h('span', { class: 'nt-tag nt-mono', text: d.port }));
				const srcLbl = assignSourceLabel(d.assignSource, d.viaPort);
				if (srcLbl) metaBits.push(h('span', { class: 'nt-tag' + (d.assignSource === 'manual' ? ' nt-tag-pin' : ''), text: srcLbl }));
				if (d.wifi && d.wifi.signal != null) metaBits.push(h('span', { class: 'nt-tag', text: d.wifi.signal + ' dBm' }));
				if (id.priv) metaBits.push(h('span', { class: 'nt-tag', text: t('Private') }));
				const rateEl = h('span', { class: 'nt-topo-client-rate nt-mono hidden' });
				const metaEl = h('span', { class: 'nt-topo-client-meta' + (metaBits.length ? '' : ' hidden') }, metaBits.concat(rateEl));
				if (d.macaddr) this._deviceRateEls.set(d.macaddr, { rateEl, metaEl, hasBits: metaBits.length > 0 });

				const card = h('div', { class: 'nt-topo-node nt-topo-client' }, [
					avatar,
					h('span', { class: 'nt-topo-body' }, [
						h('span', { class: 'nt-topo-title', text: name, title: name }),
						addr ? h('span', { class: 'nt-topo-sub nt-mono', text: addr }) : null,
						metaEl
					])
				]);
				card.style.setProperty('--c', info.color);
				this._deviceNodes.push({
					key: 'd:' + (d.macaddr || addr),
					mac: d.macaddr,
					el: card,
					color: info.color,
					rate: d.rate
				});
				listWrap.appendChild(card);
			});
		}
		this.colDevices.appendChild(listWrap);
	}
	else {
		const byMac = new Map(info.devices.map((d) => [d.macaddr, d]));
		this._deviceNodes.forEach((dn) => {
			const cur = byMac.get(dn.mac);
			dn.rate = cur ? cur.rate : null;
		});
	}

	this._deviceNodes.forEach((dn) => {
		const entry = this._deviceRateEls.get(dn.mac);
		if (!entry) return;
		const active = dn.rate && (dn.rate.down > 0 || dn.rate.up > 0);
		entry.rateEl.classList.toggle('hidden', !active);
		entry.metaEl.classList.toggle('hidden', !entry.hasBits && !active);
		if (active) entry.rateEl.textContent = '↓ ' + fmtRate(dn.rate.down) + ' · ↑ ' + fmtRate(dn.rate.up);
	});

	if (keyChanged && canAnim) {
		this._animateOpenOrSwitch(fromLefts, wasExpanded && prevKey !== '');
	}
	else {
		this.scheduleWires();
	}
	if (shouldScroll && this.scrollWrap && typeof this.scrollWrap.scrollTo === 'function' && typeof window.requestAnimationFrame === 'function') {
		window.requestAnimationFrame(() => {
			if (this._destroyed || !this.expanded || !this.scrollWrap) return;
			const targetLeft = Math.max(0, (this.scrollWrap.scrollWidth || 0) - (this.scrollWrap.clientWidth || 0));
			if (targetLeft > 0)
				this.scrollWrap.scrollTo({ left: targetLeft, behavior: isReducedMotion() ? 'auto' : 'smooth' });
		});
	}
};

TopologyPanel.prototype.wireList = function () {
	const n = this.nodes, m = this.model, out = [];
	if (!n || !m) return out;
	const ratePair = (r) => ({
		down: r && finite(r.down) && r.down > 0 ? r.down : 0,
		up: r && finite(r.up) && r.up > 0 ? r.up : 0
	});
	const main = m.uplinks[0];
	const mainActive = !!(main && main.up && main.defaultRoute);
	const mainR = mainActive ? ratePair(main.rate) : { down: 0, up: 0 };
	out.push({ key: 'gw', from: n.gw, to: n.router, down: mainR.down, up: mainR.up, bps: mainR.down + mainR.up, color: COLORS.accent, main: true });
	n.extra.forEach((en, idx) => {
		const u = m.uplinks.find((x) => x.iface === en.iface);
		const r = u && u.up && u.defaultRoute ? ratePair(u.rate) : { down: 0, up: 0 };
		out.push({ key: 'x:' + en.iface, from: en.el, to: n.router, down: r.down, up: r.up, bps: r.down + r.up, color: COLORS.teal, extraIdx: idx });
	});
	n.radios.forEach((rn) => {
		const rad = m.radios.find((x) => x.id === rn.id);
		const r = ratePair(rad && rad.rate);
		const bk = rad ? rad.bandKey : rn.bandKey;
		out.push({ key: 'r:' + rn.id, from: n.router, to: rn.el, down: r.down, up: r.up, bps: r.down + r.up, color: getOwn(BAND_COLOR, bk) || COLORS.blue });
	});
	n.infra.forEach((rec) => {
		const inf = arr(m.infra).find((x) => x.id === rec.id);
		const r = ratePair(inf && inf.rate);
		out.push({ key: 'i:' + rec.id, from: n.router, to: rec.el, down: r.down, up: r.up, bps: r.down + r.up, color: rec.role === 'ap' ? COLORS.blue : COLORS.accent });
	});
	if (n.wiredVisible !== false) {
		const wR = ratePair(m.wired.rate);
		out.push({ key: 'w', from: n.router, to: n.wired, down: wR.down, up: wR.up, bps: wR.down + wR.up, color: COLORS.accent });
	}
	n.networks.forEach((nn) => {
		const net = m.networks.find((x) => x.name === nn.name);
		const r = ratePair(net && net.rate);
		out.push({ key: 'n:' + nn.name, from: n.router, to: nn.el, down: r.down, up: r.up, bps: r.down + r.up, color: COLORS.teal });
	});
	if (this._expandedSourceEl && this._deviceNodes.length) {
		this._deviceNodes.forEach((dn) => {
			const r = ratePair(dn.rate);
			out.push({
				key: dn.key,
				from: this._expandedSourceEl,
				fromBranch: this._expandedSourceBranch,
				to: dn.el,
				down: r.down,
				up: r.up,
				bps: r.down + r.up,
				color: dn.color || COLORS.accent
			});
		});
	}
	return out;
};

TopologyPanel.prototype.scheduleWires = function () {
	if (this._destroyed || this.wireRaf || typeof window.requestAnimationFrame !== 'function') return;
	this.wireRaf = window.requestAnimationFrame(() => {
		this.wireRaf = 0;
		this.drawWires();
	});
};

TopologyPanel.prototype.drawWires = function () {
	if (this._destroyed) return;
	if (!this.nodes || !this.stage.isConnected) {
		this._laidOut = false;
		this.stopFlows();
		return;
	}
	const box = this.stage.getBoundingClientRect();
	const W = Math.round(box.width), H = Math.round(box.height);
	if (!box.width || !box.height || !(W > 0) || !(H > 0)) {
		this._laidOut = false;
		this.stopFlows();
		return;
	}
	const vb = '0 0 ' + W + ' ' + H;
	const dpr = Math.min(2, Math.max(1, finite(window.devicePixelRatio) ? window.devicePixelRatio : 1));
	if (this.svg.getAttribute('viewBox') !== vb) {
		this.svg.setAttribute('viewBox', vb);
		this.svg.setAttribute('width', String(W));
		this.svg.setAttribute('height', String(H));
	}
	if (this._canvasW !== W || this._canvasH !== H || this._canvasDpr !== dpr) {
		this._canvasW = W;
		this._canvasH = H;
		this._canvasDpr = dpr;
		this.canvas.width = Math.max(1, Math.round(W * dpr));
		this.canvas.height = Math.max(1, Math.round(H * dpr));
		this._paletteKey = '';
	}
	const rectOf = (el) => {
		const b = el.getBoundingClientRect();
		return { l: b.left - box.left, r: b.right - box.left, t: b.top - box.top, b: b.bottom - box.top, cy: (b.top + b.bottom) / 2 - box.top };
	};
	const list = this.wireList(), seen = Object.create(null), pins = new Map();
	const addPin = (pt, color, active, isHub, wireKey) => {
		if (!pt) return;
		const pk = Math.round(pt[0]) + ',' + Math.round(pt[1]);
		const prev = pins.get(pk);
		if (!prev) pins.set(pk, { x: pt[0], y: pt[1], color: isHub ? COLORS.accent : color, active: !!active, count: 1, wires: [wireKey] });
		else {
			prev.count++;
			prev.active = prev.active || !!active;
			prev.wires.push(wireKey);
			if (prev.count > 1) prev.color = COLORS.accent;
		}
	};
	list.forEach((w, wIdx) => {
		seen[w.key] = true;
		let g = this.wireMap[w.key];
		if (!g) {
			g = this.wireMap[w.key] = {
				base: svgEl('path', { class: 'nt-topo-wire' }),
				dirs: {
					down: { pos: -1, rate: 0, targetRate: 0, op: 0, targetOp: 0, active: false, phaseFrac: (wIdx * 0.37) % 1 },
					up: { pos: -1, rate: 0, targetRate: 0, op: 0, targetOp: 0, active: false, phaseFrac: ((wIdx * 0.37) + 0.5) % 1 }
				},
				d: null, arc: null, spec: null, len: 0, tier: 0, active: false, start: null, end: null
			};
			this.wireLayer.appendChild(g.base);
		}
		const fromRect = rectOf(w.from);
		if (w.fromBranch) {
			const br = rectOf(w.fromBranch);
			fromRect.r = br.r;
		}
		const geom = w.extraIdx != null
			? extraLine(fromRect, rectOf(w.to), w.extraIdx)
			: curve(fromRect, rectOf(w.to));
		if (g.d !== geom.d) {
			g.base.setAttribute('d', geom.d);
			g.d = geom.d;
			const arc = buildArc(geom.pts);
			g.arc = arc;
			g.len = arc.len;
			g.spec = beamSpec(arc.len);
			g.start = geom.pts.length ? geom.pts[0] : null;
			g.end = geom.pts.length ? geom.pts[geom.pts.length - 1] : null;
			if (g.dirs.down.pos >= 0) g.dirs.down.pos = g.dirs.down.pos % g.spec.period;
			if (g.dirs.up.pos >= 0) g.dirs.up.pos = g.dirs.up.pos % g.spec.period;
		}
		const active = flowRate(w.down) > 0 || flowRate(w.up) > 0;
		if (w.key.startsWith('d:')) {
			setCssProp(g.base, 'opacity', this._deviceWireOpacity < 0.999 ? this._deviceWireOpacity.toFixed(3) : '');
		}
		addPin(g.start, w.color, active, w.from === this.nodes.router, w.key);
		addPin(g.end, w.color, active, w.to === this.nodes.router, w.key);
	});
	Object.keys(this.wireMap).forEach((k) => {
		if (seen[k]) return;
		const g = this.wireMap[k];
		if (g.base.parentNode) g.base.parentNode.removeChild(g.base);
		delete this.wireMap[k];
	});
	const pinSig = Array.from(pins.entries()).map(([k, p]) => k + ':' + p.color + ':' + p.wires.join(',')).join('|');
	if (pinSig !== this.pinKey) {
		this.pinKey = pinSig;
		this.pinItems = [];
		while (this.pinLayer.firstChild) this.pinLayer.removeChild(this.pinLayer.firstChild);
		pins.forEach((p) => {
			const c = svgEl('circle', {
				class: 'nt-topo-pin' + (p.active ? ' is-active' : ''),
				cx: f1(p.x),
				cy: f1(p.y),
				r: '2.5'
			});
			c.style.setProperty('--c', p.color);
			this.pinLayer.appendChild(c);
			this.pinItems.push({ el: c, wires: p.wires });
		});
	}
	const devPinOp = this._deviceWireOpacity < 0.999 ? this._deviceWireOpacity.toFixed(3) : '';
	for (let i = 0; i < this.pinItems.length; i++) {
		const pi = this.pinItems[i];
		if (pi.wires.length && pi.wires.every((wk) => wk.startsWith('d:')))
			setCssProp(pi.el, 'opacity', devPinOp);
	}
	this._laidOut = true;
	this.paintWireState(list);
};

TopologyPanel.prototype.ensurePalette = function () {
	const dark = isDarkMode();
	const dpr = this._canvasDpr || 1;
	const root = document.documentElement;
	let dnStr = '', upStr = '';
	if (typeof window.getComputedStyle === 'function') {
		try {
			const stageCs = (this.stage && this.stage.isConnected) ? window.getComputedStyle(this.stage) : null;
			const rootCs = root ? window.getComputedStyle(root) : null;
			const pick = (names) => {
				for (let i = 0; i < names.length; i++) {
					const v = ((stageCs && stageCs.getPropertyValue(names[i])) || (rootCs && rootCs.getPropertyValue(names[i])) || '').trim();
					if (v) return v;
				}
				return '';
			};
			dnStr = pick(['--nt-blue', '--chart-blue', '--primary-color-high', '--cb-blue', '--link']);
			upStr = pick(['--nt-green', '--chart-green', '--success-color-high', '--cb-green']);
		}
		catch (e) { /* fallback */ }
	}
	const key = (dark ? 'd' : 'l') + ':' + dpr + ':' + dnStr + ':' + upStr;
	if (this._paletteKey === key && this._palette) return this._palette;
	const fb = dark ? FALLBACK_RGB_DARK : FALLBACK_RGB_LIGHT;
	const downRgb = parseCssRgb(dnStr, fb.down);
	const upRgb = parseCssRgb(upStr, fb.up);
	this._paletteKey = key;
	this._palette = {
		dark,
		downRgb,
		upRgb,
		downSprite: makePhotonSprite(downRgb, dark, dpr),
		upSprite: makePhotonSprite(upRgb, dark, dpr)
	};
	return this._palette;
};

TopologyPanel.prototype.paintWireState = function (list) {
	if (this._destroyed) return;
	if (!this.nodes || !this.stage.isConnected || !this._laidOut) {
		this.stopFlows();
		return;
	}
	const still = isReducedMotion() || document.hidden;
	let anyFlow = false;
	(list || this.wireList()).forEach((w) => {
		const g = this.wireMap[w.key];
		if (!g) return;
		const dnRate = flowRate(w.down);
		const upRate = flowRate(w.up);
		const active = dnRate > 0 || upRate > 0;
		g.active = active;
		g.base.setAttribute('class', 'nt-topo-wire' + (w.main ? ' is-main' : '') + (active ? ' is-active' : ''));
		g.base.style.setProperty('--c', w.color);
		const updateDir = (ds, rate, bps) => {
			if (rate > 0 && !still && g.arc && g.len >= 12 && g.spec) {
				ds.targetRate = rate;
				ds.targetOp = flowOpacity(bps);
				if (ds.pos < 0) ds.pos = g.spec.period * ds.phaseFrac;
				if (!(ds.rate > 0)) ds.rate = rate;
				ds.active = true;
				anyFlow = true;
			}
			else {
				ds.targetRate = 0;
				ds.targetOp = 0;
				ds.active = false;
				if (still) {
					ds.rate = 0;
					ds.op = 0;
				}
				else if (ds.op > 0.005) anyFlow = true;
			}
		};
		updateDir(g.dirs.down, dnRate, w.down);
		updateDir(g.dirs.up, upRate, w.up);
		g.tier = (active && !still) ? speedTier(w.bps) : 0;
	});
	for (let i = 0; i < this.pinItems.length; i++) {
		const pi = this.pinItems[i];
		let pinOn = false;
		for (let j = 0; j < pi.wires.length; j++) {
			const wg = this.wireMap[pi.wires[j]];
			if (wg && wg.active) { pinOn = true; break; }
		}
		pi.el.classList.toggle('is-active', pinOn);
	}
	if (still || !anyFlow || !this.ctx) {
		this.stopLoop(true);
	}
	else {
		this.startLoop();
	}
};

TopologyPanel.prototype.clearCanvas = function () {
	if (!this.ctx) return;
	this.ctx.setTransform(1, 0, 0, 1, 0, 0);
	this.ctx.clearRect(0, 0, this.canvas.width || 0, this.canvas.height || 0);
};

TopologyPanel.prototype.startLoop = function () {
	if (this._destroyed || this.flowRaf || !this.ctx || typeof window.requestAnimationFrame !== 'function') return;
	this._lastFrame = 0;
	const tick = (now) => {
		this.flowRaf = 0;
		if (this._destroyed || !this._laidOut || !this.stage.isConnected || document.hidden || isReducedMotion()) {
			this.clearCanvas();
			return;
		}
		const tNow = finite(now) ? now : Date.now();
		const dt = this._lastFrame ? Math.min(0.05, Math.max(0, (tNow - this._lastFrame) / 1000)) : (1 / 60);
		this._lastFrame = tNow;
		const stillAlive = this.renderFlowFrame(dt);
		if (stillAlive && !this._destroyed)
			this.flowRaf = window.requestAnimationFrame(tick);
	};
	this.flowRaf = window.requestAnimationFrame(tick);
};

TopologyPanel.prototype.renderFlowFrame = function (dt) {
	const ctx = this.ctx;
	if (!ctx || !(this._canvasW > 0) || !(this._canvasH > 0)) return false;
	const pal = this.ensurePalette();
	const dpr = this._canvasDpr || 1;
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	ctx.globalCompositeOperation = pal.dark ? 'lighter' : 'source-over';

	const velLerp = Math.min(1, dt * 4.5);
	const opLerp = Math.min(1, dt * 8);
	let alive = false;
	const keys = Object.keys(this.wireMap);
	const devWireOp = this._deviceWireOpacity;
	for (let i = 0; i < keys.length; i++) {
		const wk = keys[i];
		const g = this.wireMap[wk];
		if (!g || !g.arc || !g.spec || !(g.len >= 12)) continue;
		const opScale = wk.startsWith('d:') ? devWireOp : 1;
		const sp = g.spec;
		const baseVel = sp.period / (sp.duration / 1000);
		for (let dIdx = 0; dIdx < 2; dIdx++) {
			const isUp = dIdx === 1;
			const ds = isUp ? g.dirs.up : g.dirs.down;
			if (ds.targetRate > 0) {
				ds.rate += (ds.targetRate - ds.rate) * velLerp;
			}
			ds.op += (ds.targetOp - ds.op) * opLerp;
			if (ds.targetOp === 0 && ds.op < 0.008) {
				ds.op = 0;
				ds.rate = 0;
				continue;
			}
			if (ds.op > 0.005 || ds.targetOp > 0) {
				alive = true;
				const stepRate = ds.rate > 0 ? ds.rate : ds.targetRate;
				if (stepRate > 0) {
					if (ds.pos < 0) ds.pos = sp.period * ds.phaseFrac;
					ds.pos = (ds.pos + baseVel * stepRate * dt) % sp.period;
				}
				const sHead = isUp ? (g.len + 4 - ds.pos) : (ds.pos - 4);
				drawComet(
					ctx, g.arc, sHead, sp.beamLen, isUp,
					isUp ? pal.upRgb : pal.downRgb,
					isUp ? pal.upSprite : pal.downSprite,
					ds.op * opScale, pal.dark
				);
			}
		}
	}
	ctx.globalAlpha = 1;
	ctx.globalCompositeOperation = 'source-over';
	return alive;
};

TopologyPanel.prototype.stopLoop = function (clear) {
	if (this.flowRaf && typeof window.cancelAnimationFrame === 'function')
		window.cancelAnimationFrame(this.flowRaf);
	this.flowRaf = 0;
	this._lastFrame = 0;
	if (clear !== false) this.clearCanvas();
};

TopologyPanel.prototype.stopFlows = function () {
	this.stopLoop(true);
	Object.keys(this.wireMap).forEach((k) => {
		const g = this.wireMap[k];
		if (g.dirs) {
			g.dirs.down.targetRate = 0;
			g.dirs.down.targetOp = 0;
			g.dirs.down.rate = 0;
			g.dirs.down.op = 0;
			g.dirs.down.active = false;
			g.dirs.up.targetRate = 0;
			g.dirs.up.targetOp = 0;
			g.dirs.up.rate = 0;
			g.dirs.up.op = 0;
			g.dirs.up.active = false;
		}
		g.tier = 0;
	});
};

TopologyPanel.prototype.destroy = function () {
	this._destroyed = true;
	this._laidOut = false;
	this._clearExpandAnim();
	if (this.wireRaf && typeof window.cancelAnimationFrame === 'function')
		window.cancelAnimationFrame(this.wireRaf);
	this.wireRaf = 0;
	if (this.ro) { this.ro.disconnect(); this.ro = null; }
	if (this._mo) { this._mo.disconnect(); this._mo = null; }
	if (this._onResize) { window.removeEventListener('resize', this._onResize); this._onResize = null; }
	if (this._onVis) { document.removeEventListener('visibilitychange', this._onVis); this._onVis = null; }
	if (this._onKeyDown && this.el) { this.el.removeEventListener('keydown', this._onKeyDown); this._onKeyDown = null; }
	if (this._rmMq && this._onMotion) {
		if (typeof this._rmMq.removeEventListener === 'function')
			this._rmMq.removeEventListener('change', this._onMotion);
		else if (typeof this._rmMq.removeListener === 'function')
			this._rmMq.removeListener(this._onMotion);
	}
	this._rmMq = null;
	this._onMotion = null;
	this.stopFlows();
};

return baseclass.extend({
	t,
	esc,
	h,
	fmt,
	icon,
	cleanHostname,
	normMac,
	assignSourceLabel,
	wirelessSummary,
	apInterfaces,
	parseArp,
	lanDevices,
	mergeDevices,
	DeviceRates,
	topologyModel,
	topologyWires,
	TopologyPanel
});
