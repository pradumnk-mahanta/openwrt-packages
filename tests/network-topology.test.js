'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const PKG = path.join(ROOT, 'packages', 'luci-app-network-topology');
const RES = path.join(PKG, 'www', 'luci-static', 'resources');

function createMockDom() {
	class MockClassList {
		constructor(el) {
			this._el = el;
			this._set = new Set();
		}
		_syncFromAttr(val) {
			this._set = new Set(String(val || '').trim().split(/\s+/).filter(Boolean));
		}
		add(...tokens) {
			tokens.forEach((t) => t && this._set.add(t));
			this._el._className = Array.from(this._set).join(' ');
		}
		remove(...tokens) {
			tokens.forEach((t) => this._set.delete(t));
			this._el._className = Array.from(this._set).join(' ');
		}
		toggle(token, force) {
			if (force === undefined) force = !this._set.has(token);
			if (force) this._set.add(token);
			else this._set.delete(token);
			this._el._className = Array.from(this._set).join(' ');
			return force;
		}
		contains(token) {
			return this._set.has(token);
		}
	}

	class MockElement {
		constructor(tag, ns) {
			this.tagName = String(tag || 'div').toUpperCase();
			this.namespaceURI = ns || null;
			this.attributes = Object.create(null);
			this.children = [];
			this.parentNode = null;
			this._className = '';
			this.classList = new MockClassList(this);
			this._text = '';
			this._html = '';
			this.value = '';
			this._isConnected = false;
			this._listeners = Object.create(null);
			this.style = {
				_props: Object.create(null),
				setProperty: (k, v) => { this.style._props[k] = String(v); },
				getPropertyValue: (k) => this.style._props[k] || ''
			};
			this.width = 0;
			this.height = 0;
			this._rect = { left: 0, top: 0, width: 800, height: 320, right: 800, bottom: 320 };
		}
		get className() { return this._className; }
		set className(v) {
			this._className = String(v || '');
			this.classList._syncFromAttr(this._className);
		}
		get isConnected() {
			if (this._isConnected) return true;
			let cur = this.parentNode;
			while (cur) {
				if (cur._isConnected) return true;
				cur = cur.parentNode;
			}
			return false;
		}
		set isConnected(v) {
			this._isConnected = !!v;
		}
		get firstChild() { return this.children[0] || null; }
		get textContent() {
			if (this.children.length === 0) return this._text;
			return this.children.map((c) => c.textContent || '').join('');
		}
		set textContent(v) {
			this.children = [];
			this._text = v == null ? '' : String(v);
		}
		get innerHTML() { return this._html; }
		set innerHTML(v) {
			this.children = [];
			this._html = String(v || '');
		}
		setAttribute(k, v) {
			const val = String(v);
			this.attributes[k] = val;
			if (k === 'class') this.className = val;
		}
		getAttribute(k) {
			if (k === 'class') return this.className;
			return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
		}
		removeAttribute(k) {
			delete this.attributes[k];
		}
		appendChild(child) {
			if (!child) return child;
			if (child.parentNode && child.parentNode !== this) {
				child.parentNode.removeChild(child);
			}
			child.parentNode = this;
			this.children.push(child);
			return child;
		}
		removeChild(child) {
			const idx = this.children.indexOf(child);
			if (idx >= 0) {
				this.children.splice(idx, 1);
				child.parentNode = null;
			}
			return child;
		}
		replaceChildren(...nodes) {
			this.children.forEach((c) => { c.parentNode = null; });
			this.children = [];
			nodes.forEach((n) => this.appendChild(n));
		}
		addEventListener(type, fn) {
			if (!this._listeners[type]) this._listeners[type] = [];
			this._listeners[type].push(fn);
		}
		removeEventListener(type, fn) {
			if (!this._listeners[type]) return;
			this._listeners[type] = this._listeners[type].filter((f) => f !== fn);
		}
		dispatchEvent(ev) {
			ev = ev || {};
			if (!ev.type) return;
			(this._listeners[ev.type] || []).slice().forEach((fn) => fn(ev));
		}
		click() {
			this.dispatchEvent({ type: 'click', target: this });
		}
		getBoundingClientRect() {
			return this._rect;
		}
		getContext(kind) {
			if (kind !== '2d') return null;
			return {
				setTransform() {},
				scale() {},
				clearRect() {},
				fillRect() {},
				beginPath() {},
				moveTo() {},
				lineTo() {},
				arc() {},
				fill() {},
				stroke() {},
				drawImage() {},
				createLinearGradient() { return { addColorStop() {} }; },
				createRadialGradient() { return { addColorStop() {} }; },
				getImageData() { return { data: new Uint8ClampedArray([58, 131, 247, 255]) }; }
			};
		}
		querySelector(selector) {
			return this.querySelectorAll(selector)[0] || null;
		}
		querySelectorAll(selector) {
			const out = [];
			const matchOne = (el, sel) => {
				if (sel.startsWith('.')) return el.classList.contains(sel.slice(1));
				if (sel.startsWith('#')) return el.attributes.id === sel.slice(1);
				return el.tagName.toLowerCase() === sel.toLowerCase();
			};
			const parts = selector.split(',').map((s) => s.trim()).filter(Boolean);
			const visit = (node) => {
				for (const ch of node.children || []) {
					if (ch.tagName && parts.some((p) => matchOne(ch, p))) out.push(ch);
					visit(ch);
				}
			};
			visit(this);
			return out;
		}
	}

	const listeners = Object.create(null);
	const docEl = new MockElement('html');
	docEl._isConnected = true;
	const head = new MockElement('head');
	const body = new MockElement('body');
	const maincontent = new MockElement('div');
	maincontent.setAttribute('id', 'maincontent');
	docEl.appendChild(head);
	docEl.appendChild(body);
	body.appendChild(maincontent);

	const document = {
		hidden: false,
		documentElement: docEl,
		head,
		body,
		createElement: (tag) => new MockElement(tag),
		createElementNS: (ns, tag) => new MockElement(tag, ns),
		createTextNode: (text) => ({ nodeType: 3, textContent: String(text || ''), parentNode: null }),
		getElementById: (id) => {
			if (id === 'maincontent') return maincontent;
			return body.querySelector('#' + id) || head.querySelector('#' + id);
		},
		querySelector: (sel) => docEl.querySelector(sel),
		querySelectorAll: (sel) => docEl.querySelectorAll(sel),
		addEventListener: (type, fn) => {
			if (!listeners[type]) listeners[type] = [];
			listeners[type].push(fn);
		},
		removeEventListener: (type, fn) => {
			if (!listeners[type]) return;
			listeners[type] = listeners[type].filter((f) => f !== fn);
		},
		_listeners: listeners
	};

	const rafCallbacks = new Map();
	let nextRafId = 1;
	const observers = [];
	const resizeObservers = [];

	class MockMutationObserver {
		constructor(cb) {
			this.cb = cb;
			this.disconnected = false;
			this.targets = [];
			observers.push(this);
		}
		observe(target) { this.targets.push(target); }
		disconnect() { this.disconnected = true; }
		trigger(records = []) {
			if (!this.disconnected) this.cb(records, this);
		}
	}

	class MockResizeObserver {
		constructor(cb) {
			this.cb = cb;
			this.disconnected = false;
			resizeObservers.push(this);
		}
		observe() {}
		disconnect() { this.disconnected = true; }
	}

	const winListeners = Object.create(null);
	const window = {
		devicePixelRatio: 1,
		atob: (s) => globalThis.atob(s),
		fetchCalls: [],
		fetch: (url) => {
			window.fetchCalls.push(url);
			return Promise.resolve({ ok: true });
		},
		matchMedia: (q) => ({
			matches: false,
			media: q,
			addEventListener() {},
			removeEventListener() {}
		}),
		getComputedStyle: () => ({
			getPropertyValue: (name) => {
				if (name === '--chart-blue') return '#3a83f7';
				if (name === '--chart-green') return '#00a240';
				return '';
			}
		}),
		requestAnimationFrame: (fn) => {
			const id = nextRafId++;
			rafCallbacks.set(id, fn);
			return id;
		},
		cancelAnimationFrame: (id) => {
			rafCallbacks.delete(id);
		},
		addEventListener: (type, fn) => {
			if (!winListeners[type]) winListeners[type] = [];
			winListeners[type].push(fn);
		},
		removeEventListener: (type, fn) => {
			if (!winListeners[type]) return;
			winListeners[type] = winListeners[type].filter((f) => f !== fn);
		}
	};

	return {
		document,
		window,
		maincontent,
		head,
		body,
		observers,
		resizeObservers,
		rafCallbacks,
		MockMutationObserver,
		MockResizeObserver
	};
}

function loadLuciModule(filePath, env, extra = {}) {
	const code = fs.readFileSync(filePath, 'utf8');
	const requires = Object.assign({
		baseclass: {
			extend: (obj) => obj
		}
	}, extra.requires || {});

	const wrapped = code
		.replace(/^'require\s+([^']+?)\s+as\s+([A-Za-z0-9_$]+)';/gm, (_, mod, alias) => `const ${alias} = __require(${JSON.stringify(mod)});`)
		.replace(/^'require\s+([^']+)';/gm, (_, mod) => {
			const base = mod.split('.').pop();
			return `const ${base} = __require(${JSON.stringify(mod)});`;
		});

	const sandbox = {
		window: env.window,
		document: env.document,
		MutationObserver: env.MockMutationObserver,
		ResizeObserver: env.MockResizeObserver,
		L: extra.L || {
			env: { resource: '/luci-static/resources', resource_version: 'test1', requestpath: ['admin', 'status', 'network-topology'] },
			resource: (p) => '/luci-static/resources/' + p,
			url: (...parts) => '/cgi-bin/luci/' + parts.join('/')
		},
		__require: (name) => {
			if (!(name in requires)) throw new Error('Missing mock LuCI module: ' + name);
			return requires[name];
		},
		console,
		Buffer,
		Math,
		Date,
		Map,
		Set,
		Array,
		Object,
		Number,
		String,
		Boolean,
		RegExp,
		Error,
		JSON,
		Promise,
		parseInt,
		isNaN
	};

	const fn = vm.runInNewContext('(function(){ "use strict";\n' + wrapped + '\n})', sandbox, { filename: filePath });
	return fn();
}

test('package layout, line endings, metadata, and security contracts', () => {
	const menuPath = path.join(PKG, 'usr', 'share', 'luci', 'menu.d', 'luci-app-network-topology.json');
	const aclPath = path.join(PKG, 'usr', 'share', 'rpcd', 'acl.d', 'luci-app-network-topology.json');
	const ucodePath = path.join(PKG, 'usr', 'share', 'rpcd', 'ucode', 'luci.network_topology');
	const keepPath = path.join(PKG, 'lib', 'upgrade', 'keep.d', 'luci-app-network-topology');
	const postInstallPath = path.join(ROOT, 'packages', 'luci-app-network-topology.post-install');
	const cssPath = path.join(RES, 'network-topology', 'topology.css');
	const dashCtrlPath = path.join(RES, 'network-topology', 'dashboard.js');
	const widgetPath = path.join(RES, 'view', 'dashboard', 'include', '25_topology.js');

	for (const f of [menuPath, aclPath, ucodePath, keepPath, postInstallPath, cssPath, dashCtrlPath, widgetPath]) {
		const buf = fs.readFileSync(f);
		assert.equal(buf.includes(13), false, `${path.basename(f)} must use LF line endings`);
	}

	assert.equal(fs.readFileSync(keepPath, 'utf8').trim(), '/etc/config/network-topology', 'preserves config across sysupgrade');
	assert.equal(fs.existsSync(path.join(PKG, 'etc', 'config', 'network-topology')), false, 'must not ship static config file that overwrites user data');

	const menu = JSON.parse(fs.readFileSync(menuPath, 'utf8'));
	assert.ok(menu['admin/status/network-topology'], 'registers admin/status/network-topology under Status');
	assert.equal(menu['admin/status/network-topology'].order, 2);
	assert.deepEqual(menu['admin/status/network-topology'].action, { type: 'view', path: 'status/network-topology' });
	assert.deepEqual(menu['admin/status/network-topology'].depends, { acl: ['luci-app-network-topology'] });
	assert.equal(menu['admin/status/overview'], undefined, 'does not overwrite Status -> Overview');

	const acl = JSON.parse(fs.readFileSync(aclPath, 'utf8'));
	const entry = acl['luci-app-network-topology'];
	assert.ok(entry && entry.read && entry.write, 'defines read and isolated write ACLs');
	assert.equal(entry.write.uci, undefined, 'no global UCI write ACL');
	assert.equal(entry.write.file, undefined, 'no global file write ACL');
	assert.deepEqual(entry.read.ubus['luci.network_topology'], ['wired', 'routes', 'config']);
	assert.deepEqual(entry.write.ubus, {
		'luci.network_topology': ['set_settings', 'set_node', 'delete_node', 'set_port', 'delete_port']
	});
	assert.deepEqual(entry.read.ubus.file, ['list']);
	assert.deepEqual(entry.read.uci, ['nlbwmon']);
	assert.deepEqual(entry.read.file['/www/luci-static/resources/view/dashboard/lib'], ['list']);
	assert.ok(entry.read.file['/proc/net/arp']);
	assert.ok(entry.read.file['/usr/sbin/nlbw -c json -g mac -n']);

	const ucode = fs.readFileSync(ucodePath, 'utf8');
	const rtnlPos = ucode.indexOf("import * as rtnl from 'rtnl';");
	const uciPos = ucode.indexOf("from 'uci';");
	const fsPos = ucode.indexOf("from 'fs';");
	assert.ok(rtnlPos >= 0 && uciPos > rtnlPos && fsPos > rtnlPos, 'imports rtnl before uci and fs');
	assert.match(ucode, /FDB_LIMIT\s*=\s*4096/);
	assert.match(ucode, /MAX_HOSTS\s*=\s*512/);
	assert.match(ucode, /MAX_PER_PORT\s*=\s*128/);
	assert.match(ucode, /PROBE4\s*=\s*'198\.51\.100\.1'/);
	assert.match(ucode, /PROBE6\s*=\s*'2001:db8::1'/);
	assert.match(ucode, /TOPO_CONFIG\s*=\s*'network-topology'/);
	assert.match(ucode, /TOPO_CONFIG_PATH\s*=\s*'\/etc\/config\/network-topology'/);
	assert.match(ucode, /return\s*\{\s*'luci\.network_topology'\s*:\s*methods\s*\}/);
	assert.equal(/system\s*\(|popen/.test(ucode), false, 'backend must not spawn shell commands');
	assert.equal(/commit\s*\(\s*NETWORK\s*\)/.test(ucode), false, 'backend must never commit /etc/config/network');
	assert.equal(/writefile\s*\(\s*(?!TOPO_CONFIG_PATH)/.test(ucode), false, 'backend may only write TOPO_CONFIG_PATH');

	const postInstall = fs.readFileSync(postInstallPath, 'utf8');
	assert.match(postInstall, /^#!\/bin\/sh\n/);
	assert.match(postInstall, /luci-indexcache/);
	assert.match(postInstall, /\/etc\/init\.d\/rpcd reload/);

	const css = fs.readFileSync(cssPath, 'utf8');
	assert.match(css, /\.nt-topo-root\s*\{[\s\S]*--background-color-high[\s\S]*--text-color-high[\s\S]*--primary-color-high[\s\S]*--success-color-high/);
	assert.match(css, /--nt-font:\s*inherit/);
	assert.match(css, /@container\s*\(max-width:/);
	assert.match(css, /\.nt-topo-root\s+button\.nt-link-btn/);
	assert.match(css, /\.nt-topo-root\s+\.nt-topo-node/);
	assert.match(css, /\.nt-topo-root\.nt-topo-embedded/);
});

test('feed metadata and build script support for local packages', () => {
	const feed = JSON.parse(fs.readFileSync(path.join(ROOT, 'feed.json'), 'utf8'));
	const pkg = feed.packages.find((p) => p.name === 'luci-app-network-topology');
	assert.ok(pkg, 'feed.json contains luci-app-network-topology');
	assert.equal(pkg.version, '1.0.0');
	assert.equal(pkg.local.arch, 'noarch');
	assert.ok(Number.isInteger(pkg.local.revision) && pkg.local.revision >= 1, 'local.revision must be a positive integer');
	for (const dep of ['luci-base', 'rpcd-mod-ucode', 'ucode-mod-fs', 'ucode-mod-uci', 'ucode-mod-rtnl']) {
		assert.match(pkg.local.depends, new RegExp(`\\b${dep}\\b`));
	}

	const syncPy = fs.readFileSync(path.join(ROOT, 'scripts', 'sync-releases.py'), 'utf8');
	assert.match(syncPy, /def build_package_from_tree\(/);
	assert.match(syncPy, /def build_local_package\(/);
	assert.match(syncPy, /if "local" in package:/);
	assert.equal((syncPy.match(/^\s*run_mkpkg\(/gm) || []).length, 1, 'shared helper avoids duplicating mkpkg invocation');

	const updatePy = fs.readFileSync(path.join(ROOT, 'scripts', 'update-releases.py'), 'utf8');
	assert.match(updatePy, /if "local" in package/);

	const checkPy = fs.readFileSync(path.join(ROOT, 'scripts', 'check-feed-sync.py'), 'utf8');
	assert.match(checkPy, /if "binary" in package or "local" in package:/);

	const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
	assert.match(readme, /`luci-app-network-topology`/);
	assert.match(readme, /## Upstream projects[\s\S]*\| Package\(s\) \| Author \| Description \| Upstream \|/);
	assert.match(readme, /\|\s*`pangolin-cli`\s*\|/);
});

test('brands.identify recognizes OUIs, random MACs, and hostname hints', () => {
	const env = createMockDom();
	const brands = loadLuciModule(path.join(RES, 'network-topology', 'brands.js'), env);

	const apple = brands.identify('workstation', '00:17:f2:11:22:33');
	assert.equal(apple.priv, false);
	assert.ok(apple.brand && /apple/i.test(apple.brand.n));

	const randomMacHint = brands.identify('Pradumn-iPhone', '02:aa:bb:cc:dd:ee');
	assert.equal(randomMacHint.priv, true);
	assert.equal(randomMacHint.type, 'phone');
	assert.ok(randomMacHint.brand && /apple/i.test(randomMacHint.brand.n));

	const consoleHint = brands.identify('PS5-LivingRoom', '02:aa:bb:cc:dd:ee');
	assert.equal(consoleHint.type, 'game');
	assert.ok(consoleHint.brand && /playstation|sony/i.test(consoleHint.brand.n));
});

test('topology model, mergeDevices, DeviceRates, and wires calculation', () => {
	const env = createMockDom();
	const topo = loadLuciModule(path.join(RES, 'network-topology', 'topology.js'), env);

	assert.equal(topo.cleanHostname('---'), '');
	assert.equal(topo.cleanHostname('?'), '');
	assert.equal(topo.cleanHostname('nas-box'), 'nas-box');

	const ifs = [
		{
			interface: 'wan',
			up: true,
			proto: 'pppoe',
			device: 'eth1',
			l3_device: 'pppoe-wan',
			'ipv4-address': [{ address: '203.0.113.42', mask: 32 }],
			'ipv6-address': [],
			'dns-server': ['1.1.1.1'],
			route: [{ target: '0.0.0.0', mask: 0, nexthop: '203.0.113.1', metric: 0 }]
		},
		{
			interface: 'wg0',
			up: true,
			proto: 'wireguard',
			device: 'wg0',
			l3_device: 'wg0',
			'ipv4-address': [{ address: '10.8.0.2', mask: 24 }],
			'ipv6-address': [],
			'dns-server': [],
			route: [{ target: '0.0.0.0', mask: 0, nexthop: '0.0.0.0', metric: 0 }]
		},
		{
			interface: 'lan',
			up: true,
			proto: 'static',
			device: 'br-lan',
			l3_device: 'br-lan',
			'ipv4-address': [{ address: '192.168.1.1', mask: 24 }],
			'ipv6-address': [],
			'dns-server': [],
			route: []
		}
	];

	const devs = {
		'eth1': { devtype: 'ethernet', up: true, carrier: true, speed: '2500F', statistics: { rx_bytes: 100000, tx_bytes: 50000 } },
		'pppoe-wan': { devtype: 'ppp', conduit: 'eth1', up: true, carrier: true, macaddr: 'aa:bb:cc:00:00:01', statistics: { rx_bytes: 100000, tx_bytes: 50000 } },
		'wg0': { devtype: 'wireguard', up: true, carrier: true, statistics: { rx_bytes: 20000, tx_bytes: 10000 } },
		'br-lan': { type: 'bridge', bridge: true, 'bridge-members': ['lan1', 'lan2', 'phy1-ap0'], macaddr: 'aa:bb:cc:00:00:02' },
		'lan1': { devtype: 'dsa', carrier: true, speed: '1000F', statistics: { rx_bytes: 10000, tx_bytes: 20000 } },
		'lan2': { devtype: 'dsa', carrier: true, speed: '2500F', statistics: { rx_bytes: 0, tx_bytes: 0 } },
		'phy1-ap0': { devtype: 'wlan', wireless: true, carrier: true, statistics: { rx_bytes: 30000, tx_bytes: 90000 } }
	};

	const wireless = {
		radio1: {
			up: true,
			config: { band: '5g', channel: '36', htmode: 'HE80' },
			interfaces: [
				{
					ifname: 'phy1-ap0',
					config: { mode: 'ap', ssid: 'Home-5G', encryption: 'sae-mixed' },
					iwinfo: { ifname: 'phy1-ap0', mode: 'Master', ssid: 'Home-5G', channel: 36, frequency: 5180 }
				},
				{
					ifname: 'phy1-ap1',
					config: { mode: 'ap', ssid: 'Guest', encryption: 'none' },
					iwinfo: { ifname: 'phy1-ap1', mode: 'Master', ssid: 'Guest', channel: 36, frequency: 5180 }
				}
			]
		}
	};

	const stations = [
		{ ifname: 'phy1-ap0', mac: '11:22:33:44:55:66', signal: -54 }
	];

	const fdb = [
		{ mac: 'de:ad:be:ef:00:01', port: 'lan1', bridge: 'br-lan', vlan: 1, seen: 2 },
		{ mac: 'de:ad:be:ef:00:02', port: 'lan2', bridge: 'br-lan', vlan: 1, seen: 1 }
	];

	const aps = topo.apInterfaces(wireless);
	assert.deepEqual([...aps.ifnames], ['phy1-ap0', 'phy1-ap1']);
	assert.equal(aps.bands['phy1-ap0'], '5 GHz');

	const arpText = [
		'IP address       HW type     Flags       HW address            Mask     Device',
		'192.168.1.50     0x1         0x2         de:ad:be:ef:00:01     *        br-lan',
		'192.168.1.99     0x1         0x0         de:ad:be:ef:00:99     *        br-lan'
	].join('\n');
	const lanDevs = topo.lanDevices(ifs);
	assert.deepEqual([...lanDevs], ['br-lan']);
	const arp = topo.parseArp(arpText, lanDevs, ifs);
	assert.equal(arp.length, 1);
	assert.equal(arp[0].mac, 'de:ad:be:ef:00:01');

	const devices = topo.mergeDevices({
		leases: [{ macaddr: '11:22:33:44:55:66', ipaddr: '192.168.1.20', hostname: 'Pixel-9', expires: 3600 }],
		arp,
		stations,
		bands: aps.bands,
		fdbPorts: topo.topologyModel.resolveFdbPorts({ fdb, devs, ifs, wireless, devices: [] }),
		hints: { 'DE:AD:BE:EF:00:02': { name: 'Server-NAS', ipaddrs: ['192.168.1.80'] } }
	});
	assert.equal(devices.length, 3);
	const wifiClient = devices.find((d) => d.macaddr === '11:22:33:44:55:66');
	assert.equal(wifiClient.wifi.band, '5 GHz');
	assert.equal(wifiClient.wifiIfname, 'phy1-ap0');
	const lanClient = devices.find((d) => d.macaddr === 'de:ad:be:ef:00:02');
	assert.equal(lanClient.hostname, 'Server-NAS');
	assert.equal(lanClient.port, 'lan2');

	const prev = topo.topologyModel.updateRates(null, devs, 1000).next;
	const { rates: devRates } = topo.topologyModel.updateRates(prev, {
		...devs,
		'pppoe-wan': { ...devs['pppoe-wan'], statistics: { rx_bytes: 1100000, tx_bytes: 550000 } },
		'lan1': { ...devs.lan1, statistics: { rx_bytes: 110000, tx_bytes: 220000 } }
	}, 3000);

	const model = topo.topologyModel.build({
		board: { hostname: 'OutlineBox', model: 'FriendlyARM NanoPi R6S' },
		info: { uptime: 7320 },
		ifs,
		devs,
		wireless,
		stations,
		devices,
		fdb,
		routes: [{ family: 4, dev: 'wg0', metric: 0 }, { family: 4, dev: 'pppoe-wan', metric: 0 }],
		devRates
	});

	assert.equal(model.mode, 'router');
	assert.equal(model.router.hostname, 'OutlineBox');
	assert.equal(model.router.ip, '192.168.1.1');
	assert.equal(model.router.online, true);
	assert.equal(model.uplinks.length, 1);
	assert.equal(model.uplinks[0].iface, 'wan');
	assert.ok(model.uplinks[0].tunnel && model.uplinks[0].tunnel.iface === 'wg0', 'WireGuard tunnel absorbs onto physical WAN uplink');
	assert.equal(model.radios.length, 1);
	assert.equal(model.radios[0].gen, 'Wi-Fi 6');
	assert.equal(model.radios[0].ssids[1].open, true);
	assert.equal(model.wired.mode, 'ports');
	assert.equal(model.wired.ports.length, 2);
	assert.equal(model.totalDevices, 3);

	const dr = new topo.DeviceRates();
	assert.equal(dr.update({ source: 'nlbwmon', interval: 10, columns: ['mac', 'rx_bytes', 'tx_bytes'], data: [['11:22:33:44:55:66', 1000, 500]] }, 10000).rates.size, 0);
	const dr2 = dr.update({ source: 'nlbwmon', interval: 10, columns: ['mac', 'rx_bytes', 'tx_bytes'], data: [['11:22:33:44:55:66', 11000, 5500]] }, 20000);
	assert.equal(dr2.rates.get('11:22:33:44:55:66').down, 1000);
	assert.equal(dr2.rates.get('11:22:33:44:55:66').up, 500);

	assert.equal(topo.topologyWires.speedTier(0), 0);
	assert.equal(topo.topologyWires.speedTier(50e3), 1);
	assert.equal(topo.topologyWires.speedTier(2e6), 2);
	assert.equal(topo.topologyWires.speedTier(20e6), 3);
	const geom = topo.topologyWires.curve({ l: 0, r: 100, t: 20, b: 80, cy: 50 }, { l: 250, r: 350, t: 20, b: 80, cy: 50 });
	const resampled = topo.topologyWires.resample(geom.pts);
	const arc = topo.topologyWires.buildArc(resampled.pts);
	assert.ok(arc.len >= 149);
});

test('TopologyPanel renders interactive filter buttons and tears down observers safely', () => {
	const env = createMockDom();
	const topo = loadLuciModule(path.join(RES, 'network-topology', 'topology.js'), env);

	const filters = [];
	const navs = [];
	const panel = new topo.TopologyPanel({
		onFilter: (f) => filters.push(f),
		onNavigate: (t) => navs.push(t)
	});

	const model = topo.topologyModel.build({
		board: { hostname: 'CoreRouter', model: 'TestRouter' },
		info: { uptime: 3600 },
		ifs: [
			{ interface: 'wan', up: true, proto: 'dhcp', device: 'eth0', l3_device: 'eth0', 'ipv4-address': [{ address: '198.51.100.2', mask: 24 }], 'ipv6-address': [], 'dns-server': ['9.9.9.9'], route: [{ target: '0.0.0.0', mask: 0, nexthop: '198.51.100.1', metric: 0 }] },
			{ interface: 'lan', up: true, proto: 'static', device: 'br-lan', l3_device: 'br-lan', 'ipv4-address': [{ address: '192.168.10.1', mask: 24 }], 'ipv6-address': [], 'dns-server': [], route: [] }
		],
		devs: {
			eth0: { devtype: 'ethernet', up: true, carrier: true, speed: '1000F' },
			'br-lan': { type: 'bridge', bridge: true, 'bridge-members': ['lan1', 'wlan0'] },
			lan1: { devtype: 'dsa', up: true, carrier: true, speed: '1000F' },
			wlan0: { devtype: 'wlan', wireless: true, carrier: true }
		},
		wireless: {
			radio0: {
				up: true,
				config: { band: '2g', channel: '6', htmode: 'HT40' },
				interfaces: [{ ifname: 'wlan0', config: { mode: 'ap', ssid: 'IoT-Net', encryption: 'psk2' }, iwinfo: { ifname: 'wlan0', mode: 'Master', ssid: 'IoT-Net', channel: 6 } }]
			}
		},
		stations: [{ ifname: 'wlan0', mac: 'aa:bb:cc:dd:ee:01', signal: -60 }],
		devices: [
			{ macaddr: 'aa:bb:cc:dd:ee:01', ipaddr: '192.168.10.10', wifi: { band: '2.4 GHz', signal: -60 }, wifiIfname: 'wlan0' },
			{ macaddr: 'aa:bb:cc:dd:ee:02', ipaddr: '192.168.10.11', port: 'lan1' }
		],
		fdb: [{ mac: 'aa:bb:cc:dd:ee:02', port: 'lan1', bridge: 'br-lan', seen: 1 }]
	});

	panel.render(model);
	assert.equal(panel.countEl.textContent, '2');
	assert.equal(panel.statusEl.textContent, 'Online');
	assert.ok(panel.nodes.radios.length === 1);
	assert.ok(panel.nodes.wiredPorts.length === 1);

	panel.nodes.radios[0].ssids[0].el.click();
	panel.nodes.wiredPorts[0].el.click();
	panel.viewAllBtn.click();
	panel.nodes.router.click();

	assert.deepEqual(JSON.parse(JSON.stringify(filters)), [
		{ type: 'ssid', ifname: 'wlan0', label: 'IoT-Net · 2.4 GHz' },
		{ type: 'port', port: 'lan1', label: 'lan1' },
		null
	]);
	assert.deepEqual([...navs], ['network']);

	panel.destroy();
	assert.equal(panel._destroyed, true);
	assert.ok(env.observers.every((o) => o.disconnected));
});

test('brands.identify separates POCO/Redmi from Xiaomi, detects Proxmox/AP/service/projector brands, and infers generic device types', () => {
	const env = createMockDom();
	const brands = loadLuciModule(path.join(RES, 'network-topology', 'brands.js'), env);

	const poco = brands.identify("Parbati's poco", '02:aa:bb:cc:dd:ee');
	assert.equal(poco.brand && poco.brand.n, 'POCO');
	assert.equal(poco.type, 'phone');

	const redmi = brands.identify('Redmi-Note-13', '02:aa:bb:cc:dd:ee');
	assert.equal(redmi.brand && redmi.brand.n, 'Redmi');
	assert.equal(redmi.type, 'phone');

	const jmgo = brands.identify('JMGO-N1S-Ultra', '02:aa:bb:cc:dd:ee');
	assert.equal(jmgo.brand && jmgo.brand.n, 'JMGO');
	assert.equal(jmgo.type, 'projector');

	assert.equal(brands.identify('NPMPlus-LXC-A.lan', 'BC:24:11:C9:BE:48').brand.n, 'Nginx');
	assert.equal(brands.identify('Xander-LXC-A.lan', 'BC:24:11:C1:D2:F2').brand.n, 'Proxmox');
	assert.equal(brands.identify('Immich-LXC-A.lan', 'BC:24:11:FE:AD:B0').brand.n, 'Immich');
	assert.equal(brands.identify('Docker-LXC-A.lan', 'BC:24:11:FE:AD:A0').brand.n, 'Docker');
	assert.equal(brands.identify('HAOS-Aurora.lan', '02:0B:14:4D:7A:A4').brand.n, 'Home Assistant');
	assert.equal(brands.identify('PVE-Aurora.lan', '00:E2:69:7E:7C:37').brand.n, 'Proxmox');
	assert.equal(brands.identify('Cloudflared.lan', '1E:DC:B2:65:06:40').brand.n, 'Cloudflare');
	assert.equal(brands.identify('NKVM-PVE-A.lan', '48:DA:35:6F:B0:0B').brand.n, 'NanoKVM');
	assert.equal(brands.identify('guest-node', 'BC:24:11:01:02:03').brand.n, 'Proxmox');

	assert.equal(brands.identify('EAP650-Office', '02:aa:bb:cc:dd:ee').brand.n, 'TP-Link');
	assert.equal(brands.identify('EAP650-Office', '02:aa:bb:cc:dd:ee').type, 'ap');
	assert.equal(brands.identify('UniFi-U6-Pro', '02:aa:bb:cc:dd:ee').brand.n, 'Ubiquiti');
	assert.equal(brands.identify('UniFi-U6-Pro', '02:aa:bb:cc:dd:ee').type, 'ap');

	const samsungPhone = brands.identify('Samsung-Phone', '02:aa:bb:cc:dd:ee');
	assert.equal(samsungPhone.brand && samsungPhone.brand.n, 'Samsung');
	assert.equal(samsungPhone.type, 'phone');

	const laptop = brands.identify('Office-Laptop', '02:aa:bb:cc:dd:ee');
	assert.equal(laptop.brand, null);
	assert.equal(laptop.type, 'laptop');

	const tv = brands.identify('Living-Room-TV', '02:aa:bb:cc:dd:ee');
	assert.equal(tv.brand, null);
	assert.equal(tv.type, 'tv');
});

test('TopologyPanel expands 5th scrollable device column with curved wires for multi-device switch ports, SSIDs, and unassigned devices', () => {
	const env = createMockDom();
	const brands = loadLuciModule(path.join(RES, 'network-topology', 'brands.js'), env);
	const topo = loadLuciModule(path.join(RES, 'network-topology', 'topology.js'), env);

	const filters = [];
	const panel = new topo.TopologyPanel({
		identify: (d) => brands.identify(d.hostname, d.macaddr),
		onFilter: (f) => filters.push(f)
	});

	const model = topo.topologyModel.build({
		board: { hostname: 'OpenWrt-Aurora', model: 'GL.iNet GL-MT6000' },
		info: { uptime: 1080 },
		ifs: [
			{ interface: 'wan', up: true, proto: 'pppoe', device: 'lan5', l3_device: 'pppoe-wan', 'ipv4-address': [{ address: '10.247.165.224', mask: 32 }], 'ipv6-address': [], 'dns-server': [], route: [{ target: '0.0.0.0', mask: 0, nexthop: '10.247.165.1', metric: 0 }] },
			{ interface: 'lan', up: true, proto: 'static', device: 'br-lan', l3_device: 'br-lan', 'ipv4-address': [{ address: '192.168.1.1', mask: 24 }], 'ipv6-address': [], 'dns-server': [], route: [] },
			{ interface: 'mgmt', up: true, proto: 'static', device: 'eth2', l3_device: 'eth2', 'ipv4-address': [{ address: '192.168.2.1', mask: 24 }], 'ipv6-address': [], 'dns-server': [], route: [] }
		],
		devs: {
			lan5: { devtype: 'dsa', carrier: true, speed: '1000F' },
			'pppoe-wan': { devtype: 'ppp', conduit: 'lan5', carrier: true },
			'br-lan': { type: 'bridge', bridge: true, 'bridge-members': ['lan1', 'lan2', 'phy0-ap0'] },
			lan1: { devtype: 'dsa', carrier: true, speed: '2500F' },
			lan2: { devtype: 'dsa', carrier: true, speed: '100F' },
			'phy0-ap0': { devtype: 'wlan', wireless: true, carrier: true }
		},
		wireless: {
			radio0: {
				up: true,
				config: { band: '2g', channel: '1', htmode: 'HE20' },
				interfaces: [{ ifname: 'phy0-ap0', config: { mode: 'ap', ssid: 'Aurora IOT', encryption: 'psk2' }, iwinfo: { ifname: 'phy0-ap0', mode: 'Master', ssid: 'Aurora IOT', channel: 1 } }]
			}
		},
		stations: [{ ifname: 'phy0-ap0', mac: '02:aa:bb:cc:dd:01', signal: -58 }],
		devices: [
			{ macaddr: '02:aa:bb:cc:dd:01', hostname: "Parbati's poco", ipaddr: '192.168.1.50', wifi: { band: '2.4 GHz', signal: -58 }, wifiIfname: 'phy0-ap0' },
			{ macaddr: 'bc:24:11:c9:be:48', hostname: 'NPMPlus-LXC-A.lan', ipaddr: '192.168.1.2', port: 'lan1' },
			{ macaddr: 'bc:24:11:fe:ad:b0', hostname: 'Immich-LXC-A.lan', ipaddr: '192.168.1.4', port: 'lan1' },
			{ macaddr: '00:e2:69:7e:7c:37', hostname: 'PVE-Aurora.lan', ipaddr: '192.168.1.11', port: 'lan1' },
			{ macaddr: '48:da:35:6f:b0:0b', hostname: 'NKVM-PVE-A.lan', ipaddr: '192.168.1.111', port: 'lan2' },
			{ macaddr: '24:6a:0e:0b:34:43', hostname: 'bdc10-l-4282zrb', ip6addr: '2406:7400:63:11ff::2bc', lease: true }
		],
		fdb: [
			{ mac: 'bc:24:11:c9:be:48', port: 'lan1', bridge: 'br-lan', seen: 1 },
			{ mac: 'bc:24:11:fe:ad:b0', port: 'lan1', bridge: 'br-lan', seen: 1 },
			{ mac: '00:e2:69:7e:7c:37', port: 'lan1', bridge: 'br-lan', seen: 1 },
			{ mac: '48:da:35:6f:b0:0b', port: 'lan2', bridge: 'br-lan', seen: 1 }
		],
		deviceRates: new Map([['bc:24:11:c9:be:48', { down: 20480, up: 4096 }]])
	});

	const lan1 = model.wired.ports.find((p) => p.port === 'lan1');
	const lan2 = model.wired.ports.find((p) => p.port === 'lan2');
	assert.equal(lan1.isSwitch, true, 'port with 2+ devices is marked as implicit switch');
	assert.equal(lan1.devices.length, 3);
	assert.equal(lan2.isSwitch, false, 'single-device port is not marked as switch');
	assert.equal(model.wired.unassignedCount, 1);
	assert.equal(model.wired.unassignedDevices[0].hostname, 'bdc10-l-4282zrb');

	panel.render(model);
	assert.equal(panel.stage.classList.contains('is-expanded'), false, '5th column stays hidden until clicked');
	assert.equal(panel.colDevices.classList.contains('hidden'), true);
	assert.ok(panel.nodes.unassignedRow, 'renders Unassigned row when wired devices lack live FDB port');

	// Expand lan1 switch port
	const lan1Node = panel.nodes.wiredPorts.find((p) => p.port === 'lan1');
	assert.equal(lan1Node.swIco.classList.contains('hidden'), false, 'switch icon shown on multi-device port row');
	lan1Node.el.click();
	assert.equal(panel.stage.classList.contains('is-expanded'), true);
	assert.equal(panel.colDevices.classList.contains('hidden'), false);
	assert.equal(panel.colDevices.querySelectorAll('.nt-topo-client').length, 3);
	assert.ok(panel.colDevices.querySelector('.nt-topo-switch-pill'), 'shows Switch / Bridge badge in expanded column');
	const lan1Wires = panel.wireList().filter((w) => w.key.startsWith('d:'));
	assert.equal(lan1Wires.length, 3, 'creates curved wire entry per device behind lan1');
	assert.equal(lan1Wires[0].fromBranch, panel.nodes.wired, 'anchors device wire on outer branch edge');
	assert.equal(lan1Wires[0].down, 20480, 'carries per-device nlbwmon rate onto device wire');

	// Click lan1 again to toggle collapse
	lan1Node.el.click();
	assert.equal(panel.stage.classList.contains('is-expanded'), false);
	assert.equal(panel.colDevices.classList.contains('hidden'), true);
	assert.equal(filters[filters.length - 1], null);

	// Expand SSID and close via close button
	panel.nodes.radios[0].ssids[0].el.click();
	assert.equal(panel.colDevices.querySelectorAll('.nt-topo-client').length, 1);
	const closeBtn = panel.colDevices.querySelector('.nt-topo-devices-close');
	assert.ok(closeBtn);
	closeBtn.click();
	assert.equal(panel.stage.classList.contains('is-expanded'), false);

	// Expand Unassigned row and dismiss with Escape
	panel.nodes.unassignedRow.el.click();
	assert.equal(panel.colDevices.querySelectorAll('.nt-topo-client').length, 1);
	panel.el.dispatchEvent({ type: 'keydown', key: 'Escape' });
	assert.equal(panel.stage.classList.contains('is-expanded'), false);

	panel.destroy();
});

function createMockEnvAndDash(opts = {}) {
	const env = createMockDom();
	const brands = loadLuciModule(path.join(RES, 'network-topology', 'brands.js'), env);
	const topo = loadLuciModule(path.join(RES, 'network-topology', 'topology.js'), env);

	const polls = [];
	const rpcCalls = [];
	const libEntries = opts.libEntries !== undefined
		? opts.libEntries
		: [{ name: 'widgets.js', type: 'file' }];

	const rpcResponses = {
		'system.board': { hostname: 'HomeGW', model: 'TestBoard' },
		'system.info': { uptime: 4200 },
		'network.interface.dump': {
			interface: [
				{ interface: 'wan', up: true, proto: 'dhcp', device: 'eth0', l3_device: 'eth0', 'ipv4-address': [{ address: '203.0.113.5', mask: 24 }], 'ipv6-address': [], 'dns-server': ['1.1.1.1'], route: [{ target: '0.0.0.0', mask: 0, nexthop: '203.0.113.1', metric: 0 }] },
				{ interface: 'lan', up: true, proto: 'static', device: 'br-lan', l3_device: 'br-lan', 'ipv4-address': [{ address: '192.168.1.1', mask: 24 }], 'ipv6-address': [], 'dns-server': [], route: [] }
			]
		},
		'network.device.status': {
			eth0: { devtype: 'ethernet', carrier: true, speed: '1000F' },
			'br-lan': { type: 'bridge', bridge: true, 'bridge-members': ['lan1', 'wlan0'] },
			lan1: { devtype: 'dsa', carrier: true, speed: '1000F' },
			wlan0: { devtype: 'wlan', wireless: true, carrier: true }
		},
		'luci-rpc.getWirelessDevices': {
			radio0: { up: true, config: { band: '5g', channel: '36', htmode: 'HE80' }, interfaces: [{ ifname: 'wlan0', config: { mode: 'ap', ssid: 'OutlineWiFi', encryption: 'sae' } }] }
		},
		'iwinfo.assoclist': {
			results: [{ mac: '00:17:f2:11:22:33', signal: -52 }]
		},
		'luci-rpc.getDHCPLeases': {
			dhcp_leases: [
				{ macaddr: '00:17:f2:11:22:33', ipaddr: '192.168.1.10', hostname: 'MacBook-Pro', expires: 3600 },
				{ macaddr: 'aa:bb:cc:11:22:33', ipaddr: '192.168.1.20', hostname: 'Workstation', expires: 3600 }
			]
		},
		'luci-rpc.getHostHints': {},
		'luci.network_topology.wired': {
			hosts: [{ mac: 'aa:bb:cc:11:22:33', port: 'lan1', bridge: 'br-lan', seen: 1 }],
			crowded: false
		},
		'luci.network_topology.routes': { routes: [{ family: 4, dev: 'eth0', metric: 0 }] }
	};

	const requires = {
		rpc: {
			declare: (rpcOpts) => () => {
				const key = `${rpcOpts.object}.${rpcOpts.method}`;
				rpcCalls.push(key);
				const val = rpcResponses[key];
				if (rpcOpts.expect && typeof rpcOpts.expect === 'object' && !('' in rpcOpts.expect)) {
					const expectKeys = Object.keys(rpcOpts.expect);
					if (expectKeys.length === 1 && val && typeof val === 'object') {
						return Promise.resolve(val[expectKeys[0]] !== undefined ? val[expectKeys[0]] : rpcOpts.expect[expectKeys[0]]);
					}
				}
				return Promise.resolve(val);
			}
		},
		fs: {
			read: (p) => Promise.resolve(p === '/proc/net/arp' ? 'IP address HW type Flags HW address Mask Device\n192.168.1.20 0x1 0x2 aa:bb:cc:11:22:33 * br-lan\n' : ''),
			list: () => Promise.resolve(libEntries),
			exec_direct: () => Promise.resolve(null)
		},
		poll: {
			add: (fn, interval) => polls.push({ fn, interval, active: true }),
			remove: (fn) => polls.forEach((p) => { if (p.fn === fn) p.active = false; })
		},
		'network-topology.topology': topo,
		'network-topology.brands': brands
	};

	const dash = loadLuciModule(path.join(RES, 'network-topology', 'dashboard.js'), env, { requires });
	return { env, topo, brands, polls, rpcCalls, rpcResponses, requires: Object.assign({ 'network-topology.dashboard': dash, view: { extend: (o) => o } }, requires) };
}

test('network-topology view keeps stylesheet scoped inside #view, filters clients, and enforces wasConnected lifecycle', async () => {
	const { env, polls, requires } = createMockEnvAndDash();
	const viewSpec = loadLuciModule(path.join(RES, 'view', 'status', 'network-topology.js'), env, { requires });

	const loaded = await viewSpec.load();
	assert.equal(env.window.fetchCalls.length, 1, 'pre-warms topology.css via fetch in load()');
	assert.match(env.window.fetchCalls[0], /network-topology\/topology\.css/);

	const root = viewSpec.render(loaded);
	assert.ok(root.classList.contains('nt-topo-root'));
	assert.ok(root.querySelector('.cbi-section'), 'uses standard LuCI .cbi-section container');
	assert.ok(root.querySelector('.cbi-section-node'), 'uses standard LuCI .cbi-section-node card container');
	assert.ok(root.querySelector('.cbi-input-text'), 'uses standard LuCI .cbi-input-text on search input');
	assert.ok(root.querySelector('.cbi-button'), 'uses standard LuCI .cbi-button on show-more toggle');
	assert.equal(env.head.querySelectorAll('link').length, 0, 'never injects stylesheet into <head>');
	const scopedCss = root.querySelector('link');
	assert.ok(scopedCss && scopedCss.getAttribute('rel') === 'stylesheet', 'embeds stylesheet inside #view root');

	// Verify connected lifecycle latch: ticking before mount must NOT tear down poll
	assert.equal(polls.length, 1);
	await polls[0].fn();
	assert.equal(polls[0].active, true, 'pre-mount poll tick preserves lifecycle until mounted');

	// Simulate LuCI mounting root into #maincontent
	env.maincontent.appendChild(root);
	assert.equal(root.isConnected, true);

	// Test client filtering by tab and search
	const rowsInitial = root.querySelectorAll('.nt-list-item');
	assert.equal(rowsInitial.length, 2);

	const segBtns = root.querySelectorAll('.nt-seg-btn');
	const wifiBtn = segBtns.find((b) => b.textContent.includes('Wi-Fi'));
	const wiredBtn = segBtns.find((b) => b.textContent.includes('Wired'));
	const allBtn = segBtns.find((b) => b.textContent.includes('All'));
	assert.ok(wifiBtn && wiredBtn && allBtn);

	wifiBtn.click();
	assert.equal(root.querySelectorAll('.nt-list-item').length, 1);
	assert.match(root.querySelector('.nt-list-title').textContent, /MacBook-Pro/);

	wiredBtn.click();
	assert.equal(root.querySelectorAll('.nt-list-item').length, 1);
	assert.match(root.querySelector('.nt-list-title').textContent, /Workstation/);

	allBtn.click();
	const search = root.querySelector('.nt-search-input');
	search.value = 'macbook';
	search.dispatchEvent({ type: 'input', target: search });
	assert.equal(root.querySelectorAll('.nt-list-item').length, 1);

	// Reset search and verify topology SSID click filters client list with chip
	search.value = '';
	search.dispatchEvent({ type: 'input', target: search });
	const ssidBtn = root.querySelector('.nt-topo-row');
	assert.ok(ssidBtn);
	ssidBtn.click();
	const chip = root.querySelector('.nt-filter-chip');
	assert.ok(chip, 'clicking SSID node displays active filter chip');
	assert.equal(root.querySelectorAll('.nt-list-item').length, 1);
	chip.click();
	assert.equal(root.querySelectorAll('.nt-list-item').length, 2, 'clicking filter chip clears filter');

	// Tick once while connected so wasConnected latches, then detach & verify teardown
	await polls[0].fn();
	assert.equal(polls[0].active, true);
	env.maincontent.removeChild(root);
	assert.equal(root.isConnected, false);
	await polls[0].fn();
	assert.equal(polls[0].active, false, 'detaching after mount tears down polling and observers');
});

test('25_topology luci-mod-dashboard include renders tabs slot on 25.12+, reuses DOM, throttles slow RPCs, and supports 24.10 fallback', async () => {
	// 1. OpenWrt 25.12+ (view/dashboard/lib/widgets.js present -> tabs slot)
	const { env, polls, rpcCalls, requires } = createMockEnvAndDash({
		libEntries: [{ name: 'widgets.js', type: 'file' }]
	});
	const include2512 = loadLuciModule(path.join(RES, 'view', 'dashboard', 'include', '25_topology.js'), env, { requires });

	assert.equal(include2512.widgets.length, 1);
	assert.equal(include2512.widgets[0].id, 'topology');
	assert.equal(include2512.widgets[0].slot, 'tabs');
	assert.equal(include2512.widgets[0].title, 'Network Topology');

	const initData = await include2512.load();
	assert.equal(polls.length, 0, 'dashboard include relies on luci-mod-dashboard polling without adding a second poller');
	const out0 = include2512.render(initData);
	assert.ok(Array.isArray(out0.tabs) && out0.tabs.length === 1);
	const tab0 = out0.tabs[0];
	assert.equal(tab0.id, 'topology');
	assert.equal(tab0.title, 'Network Topology');
	assert.equal(tab0.count, 2);

	const rootEl = tab0.content();
	assert.ok(rootEl.classList.contains('nt-topo-root'));
	assert.ok(rootEl.classList.contains('nt-topo-embedded'));
	assert.equal(rootEl.querySelectorAll('h2').length, 0, 'embedded tab suppresses duplicate standalone h2 heading');
	const h3Texts = rootEl.querySelectorAll('h3').map((h) => h.textContent);
	assert.ok(h3Texts.some((s) => s.startsWith('Network Topology')));
	assert.ok(h3Texts.some((s) => s.startsWith('Discovered Devices')));
	assert.equal(rootEl.querySelectorAll('.nt-list-item').length, 2);

	// Mount inside simulated luci-mod-dashboard tab pane
	const tabPane = env.document.createElement('div');
	tabPane.setAttribute('data-tab', 'topology');
	tabPane.appendChild(rootEl);
	env.maincontent.appendChild(tabPane);
	env.observers.forEach((o) => o.trigger());

	// Drain initial scheduled animation frame, then verify cbi-tab-active schedules wire layout
	for (const [id, cb] of Array.from(env.rafCallbacks.entries())) {
		env.rafCallbacks.delete(id);
		cb(16);
	}
	tabPane.dispatchEvent({ type: 'cbi-tab-active' });
	assert.ok(env.rafCallbacks.size >= 1, 'activating dashboard tab schedules SVG wire layout');

	// Odd poll tick: throttles slow RPCs (wired/routes) while refreshing fast devs
	rpcCalls.length = 0;
	const data1 = await include2512.load();
	assert.equal(rpcCalls.includes('luci.network_topology.wired'), false, 'odd dashboard poll tick throttles slow wired RPCD call');
	const out1 = include2512.render(data1);
	assert.equal(out1.tabs[0].content(), rootEl, 'retains exact root element across poll ticks so updateTabs preserves focus/canvas');

	// Even poll tick: runs slow refresh again
	rpcCalls.length = 0;
	const data2 = await include2512.load();
	assert.equal(rpcCalls.includes('luci.network_topology.wired'), true, 'even dashboard poll tick runs slow RPCD refresh');
	include2512.render(data2);

	// Removing dashboard view tears down controller cleanly
	env.maincontent.removeChild(tabPane);
	env.observers.forEach((o) => o.trigger());
	assert.equal(include2512._ctrl.isDestroyed(), true);

	// 2. OpenWrt 23.05 / 24.10 fallback (no widgets.js -> returns Element directly)
	const legacy = createMockEnvAndDash({ libEntries: [] });
	const includeLegacy = loadLuciModule(path.join(RES, 'view', 'dashboard', 'include', '25_topology.js'), legacy.env, { requires: legacy.requires });
	const legacyData0 = await includeLegacy.load();
	const legacyEl0 = includeLegacy.render(legacyData0);
	assert.ok(legacyEl0.classList && legacyEl0.classList.contains('nt-topo-embedded'));
	const legacyData1 = await includeLegacy.load();
	const legacyEl1 = includeLegacy.render(legacyData1);
	assert.equal(legacyEl1, legacyEl0, 'legacy dashboard include retains one DOM element across poll ticks');
});

test('TopologyPanel inherits theme palette variables and background luminance across LuCI themes', () => {
	const bootstrapVars = { '--primary-color-high': '#1976d2', '--success-color-high': '#00ac59' };
	const env = createMockDom();
	env.window.getComputedStyle = (el) => ({
		backgroundColor: el === env.body ? 'rgb(18, 20, 28)' : 'rgba(0, 0, 0, 0)',
		getPropertyValue: (name) => bootstrapVars[name] || ''
	});
	const topo = loadLuciModule(path.join(RES, 'network-topology', 'topology.js'), env);
	const panel = new topo.TopologyPanel();
	const pal = panel.ensurePalette();
	assert.equal(pal.dark, true, 'detects dark theme from opaque dark body background color');
	assert.deepEqual([...pal.downRgb], [25, 118, 210]);
	assert.deepEqual([...pal.upRgb], [0, 172, 89]);
	panel.destroy();
});

test('topologyModel supports dedicated-port APs, single-AP fallback with pinned exceptions, and switch/AP hierarchy', () => {
	const env = createMockDom();
	const topo = loadLuciModule(path.join(RES, 'network-topology', 'topology.js'), env);

	const ifs = [
		{ interface: 'wan', up: true, proto: 'dhcp', device: 'eth0', l3_device: 'eth0', 'ipv4-address': [{ address: '203.0.113.10', mask: 24 }], 'ipv6-address': [], 'dns-server': [], route: [{ target: '0.0.0.0', mask: 0, nexthop: '203.0.113.1', metric: 0 }] },
		{ interface: 'lan', up: true, proto: 'static', device: 'br-lan', l3_device: 'br-lan', 'ipv4-address': [{ address: '192.168.1.1', mask: 24 }], 'ipv6-address': [], 'dns-server': [], route: [] },
		{ interface: 'mgmt', up: true, proto: 'static', device: 'eth2', l3_device: 'eth2', 'ipv4-address': [{ address: '192.168.2.1', mask: 24 }], 'ipv6-address': [], 'dns-server': [], route: [] }
	];
	const devs = {
		eth0: { devtype: 'ethernet', carrier: true, speed: '1000F' },
		'br-lan': { type: 'bridge', bridge: true, 'bridge-members': ['lan1', 'lan2', 'lan3', 'wlan0'] },
		lan1: { devtype: 'dsa', carrier: true, speed: '2500F' },
		lan2: { devtype: 'dsa', carrier: true, speed: '1000F' },
		lan3: { devtype: 'dsa', carrier: true, speed: '1000F' },
		wlan0: { devtype: 'wlan', wireless: true, carrier: true }
	};
	const wireless = {
		radio0: {
			up: true,
			config: { band: '2g', channel: '6', htmode: 'HT20' },
			interfaces: [{ ifname: 'wlan0', config: { mode: 'ap', ssid: 'Router-WiFi', encryption: 'psk2' }, iwinfo: { ifname: 'wlan0', mode: 'Master', ssid: 'Router-WiFi', channel: 6 } }]
		}
	};
	const stations = [{ ifname: 'wlan0', mac: 'aa:00:00:00:00:10', signal: -50 }];
	const devices = [
		{ macaddr: 'aa:00:00:00:00:10', hostname: 'RouterPhone', ipaddr: '192.168.1.10', wifi: { band: '2.4 GHz', signal: -50 }, wifiIfname: 'wlan0', active: true },
		{ macaddr: 'aa:00:00:00:00:01', hostname: 'EAP650', ipaddr: '192.168.1.2', port: 'lan1', active: true },
		{ macaddr: 'aa:00:00:00:00:02', hostname: 'PhoneBehindAP', ipaddr: '192.168.1.20', port: 'lan1', active: true },
		{ macaddr: 'aa:00:00:00:00:03', hostname: 'OfficeNAS', ipaddr: '192.168.1.30', port: 'lan1', active: true },
		{ macaddr: 'aa:00:00:00:00:04', hostname: 'DirectPC', ipaddr: '192.168.1.40', port: 'lan2', active: true },
		{ macaddr: 'aa:00:00:00:00:05', hostname: 'LeaseOnlyTablet', ipaddr: '192.168.1.50', lease: true }
	];
	const fdb = [
		{ mac: 'aa:00:00:00:00:01', port: 'lan1', bridge: 'br-lan', seen: 1 },
		{ mac: 'aa:00:00:00:00:02', port: 'lan1', bridge: 'br-lan', seen: 1 },
		{ mac: 'aa:00:00:00:00:03', port: 'lan1', bridge: 'br-lan', seen: 1 },
		{ mac: 'aa:00:00:00:00:04', port: 'lan2', bridge: 'br-lan', seen: 1 }
	];

	// 1. Dedicated-port AP groups lan1 clients under Living Room AP while router Wi-Fi and lan2 stay separate
	const mDedicated = topo.topologyModel.build({
		board: { hostname: 'Core' },
		ifs, devs, wireless, stations, devices, fdb,
		config: {
			settings: { single_ap_fallback: false, show_offline: true },
			nodes: [{ mac: 'aa:00:00:00:00:01', role: 'ap', label: 'Living Room AP', parent: '' }],
			ports: []
		}
	});
	assert.equal(mDedicated.infra.length, 1);
	assert.equal(mDedicated.infra[0].label, 'Living Room AP');
	assert.deepEqual([...mDedicated.infra[0].allDevices.map((d) => d.hostname)].sort(), ['OfficeNAS', 'PhoneBehindAP']);
	assert.equal(mDedicated.infra[0].allDevices[0].assignSource, 'inferred-port');
	assert.equal(mDedicated.radios[0].ssids[0].devices.length, 1, 'router Wi-Fi client remains on router radio');
	assert.equal(mDedicated.wired.ports.length, 1);
	assert.equal(mDedicated.wired.ports[0].port, 'lan2');
	assert.equal(mDedicated.wired.unassignedCount, 1);
	assert.equal(mDedicated.totalDevices, 5, 'counts all non-infra client devices without double counting');

	// 2. Unmanaged switch on lan1 + sole AP attached to switch + single_ap_fallback + pinned NAS exception
	const mFallback = topo.topologyModel.build({
		board: { hostname: 'Core' },
		ifs, devs, wireless, stations, devices, fdb,
		config: {
			settings: { single_ap_fallback: true, show_offline: true },
			nodes: [
				{ mac: 'aa:00:00:00:00:01', role: 'ap', label: 'Main AP', parent: 'port:lan1' },
				{ mac: 'aa:00:00:00:00:03', role: 'client', label: 'NAS', parent: 'port:lan1' }
			],
			ports: [{ port: 'lan1', role: 'switch', label: 'Core Switch' }]
		}
	});
	assert.equal(mFallback.infra.length, 1);
	const coreSw = mFallback.infra[0];
	assert.equal(coreSw.label, 'Core Switch');
	assert.equal(coreSw.children.length, 1);
	assert.equal(coreSw.children[0].label, 'Main AP');
	assert.deepEqual([...coreSw.directDevices.map((d) => d.hostname)], ['OfficeNAS'], 'pinned client stays on switch');
	assert.equal(coreSw.directDevices[0].assignSource, 'manual');
	assert.deepEqual([...coreSw.children[0].allDevices.map((d) => d.hostname)].sort(), ['LeaseOnlyTablet', 'PhoneBehindAP'], 'sole AP absorbs shared-port and unassigned devices');
	assert.equal(coreSw.children[0].allDevices.every((d) => d.assignSource === 'inferred-single-ap'), true);
	assert.equal(mFallback.wired.ports.length, 1);
	assert.equal(mFallback.wired.ports[0].port, 'lan2', 'wired PC on separate port lan2 stays on lan2');
	assert.equal(mFallback.wired.unassignedCount, 0);

	// 3. Offline node visibility and cycle guard
	const mOfflineHidden = topo.topologyModel.build({
		board: { hostname: 'Core' },
		ifs, devs, wireless, stations, devices, fdb,
		config: {
			settings: { single_ap_fallback: false, show_offline: false },
			nodes: [
				{ mac: 'bb:00:00:00:00:01', role: 'switch', label: 'Offline Sw', parent: 'bb:00:00:00:00:02' },
				{ mac: 'bb:00:00:00:00:02', role: 'ap', label: 'Offline AP', parent: 'bb:00:00:00:00:01' }
			],
			ports: []
		}
	});
	assert.equal(mOfflineHidden.infra.length, 0, 'hides empty offline nodes when show_offline is false and survives cycles');

	const mOfflineShown = topo.topologyModel.build({
		board: { hostname: 'Core' },
		ifs, devs, wireless, stations, devices, fdb,
		config: {
			settings: { single_ap_fallback: false, show_offline: true },
			nodes: [
				{ mac: 'bb:00:00:00:00:01', role: 'switch', label: 'Offline Sw', parent: 'bb:00:00:00:00:02' },
				{ mac: 'bb:00:00:00:00:02', role: 'ap', label: 'Offline AP', parent: 'bb:00:00:00:00:01' }
			],
			ports: []
		}
	});
	assert.ok(mOfflineShown.infra.length >= 1, 'shows offline configured nodes without looping on cycles');

	// Verify TopologyPanel renders infra cards, expands child AP, and shows Wired hidden when claimed
	const panel = new topo.TopologyPanel();
	panel.render(mFallback);
	assert.equal(panel.nodes.infra.length, 1);
	const swNode = panel.nodes.infra[0];
	assert.equal(swNode.title.textContent, 'Core Switch');
	const apChildRec = panel.nodes.infraRows.get('node:aa:00:00:00:00:01');
	assert.ok(apChildRec);
	apChildRec.el.click();
	assert.equal(panel.stage.classList.contains('is-expanded'), true);
	assert.equal(panel.colDevices.querySelectorAll('.nt-topo-client').length, 2);
	assert.ok(panel.colDevices.textContent.includes('Sole AP'));
	panel.destroy();
});

test('Configuration tab edits saved topology via RPC, updates visual tab immediately, and stays hidden in embedded widget', async () => {
	const store = {
		settings: { single_ap_fallback: false, show_offline: true },
		nodes: [],
		ports: []
	};
	const env = createMockDom();
	const brands = loadLuciModule(path.join(RES, 'network-topology', 'brands.js'), env);
	const topo = loadLuciModule(path.join(RES, 'network-topology', 'topology.js'), env);
	const clone = () => JSON.parse(JSON.stringify(store));
	const writeCalls = [];

	const rpcResponses = {
		'system.board': { hostname: 'HomeGW', model: 'TestBoard' },
		'system.info': { uptime: 4200 },
		'network.interface.dump': {
			interface: [
				{ interface: 'wan', up: true, proto: 'dhcp', device: 'eth0', l3_device: 'eth0', 'ipv4-address': [{ address: '203.0.113.5', mask: 24 }], 'ipv6-address': [], 'dns-server': [], route: [{ target: '0.0.0.0', mask: 0, nexthop: '203.0.113.1', metric: 0 }] },
				{ interface: 'lan', up: true, proto: 'static', device: 'br-lan', l3_device: 'br-lan', 'ipv4-address': [{ address: '192.168.1.1', mask: 24 }], 'ipv6-address': [], 'dns-server': [], route: [] }
			]
		},
		'network.device.status': {
			eth0: { devtype: 'ethernet', carrier: true, speed: '1000F' },
			'br-lan': { type: 'bridge', bridge: true, 'bridge-members': ['lan1', 'lan2'] },
			lan1: { devtype: 'dsa', carrier: true, speed: '1000F' },
			lan2: { devtype: 'dsa', carrier: true, speed: '1000F' }
		},
		'luci-rpc.getWirelessDevices': {},
		'luci-rpc.getDHCPLeases': {
			dhcp_leases: [
				{ macaddr: 'aa:bb:cc:11:22:01', ipaddr: '192.168.1.2', hostname: 'EAP650-Living', expires: 3600 },
				{ macaddr: 'aa:bb:cc:11:22:02', ipaddr: '192.168.1.20', hostname: 'Phone-WiFi', expires: 3600 }
			]
		},
		'luci-rpc.getHostHints': {},
		'luci.network_topology.wired': {
			hosts: [
				{ mac: 'aa:bb:cc:11:22:01', port: 'lan1', bridge: 'br-lan', seen: 1 },
				{ mac: 'aa:bb:cc:11:22:02', port: 'lan1', bridge: 'br-lan', seen: 1 }
			],
			crowded: false
		},
		'luci.network_topology.routes': { routes: [{ family: 4, dev: 'eth0', metric: 0 }] },
		'luci.network_topology.config': () => clone(),
		'luci.network_topology.set_settings': (singleAp, showOff) => {
			writeCalls.push(['set_settings', singleAp, showOff]);
			store.settings = { single_ap_fallback: !!singleAp, show_offline: !!showOff };
			return { ok: true, config: clone() };
		},
		'luci.network_topology.set_node': (mac, role, label, parent) => {
			writeCalls.push(['set_node', mac, role, label, parent]);
			store.nodes = store.nodes.filter((n) => n.mac !== mac);
			store.nodes.push({ mac: String(mac).toLowerCase(), role, label: label || '', parent: parent || '' });
			return { ok: true, config: clone() };
		},
		'luci.network_topology.delete_node': (mac) => {
			writeCalls.push(['delete_node', mac]);
			store.nodes = store.nodes.filter((n) => n.mac !== mac);
			return { ok: true, config: clone() };
		},
		'luci.network_topology.set_port': (port, role, label) => {
			writeCalls.push(['set_port', port, role, label]);
			store.ports = store.ports.filter((p) => p.port !== port);
			store.ports.push({ port, role, label: label || '' });
			return { ok: true, config: clone() };
		},
		'luci.network_topology.delete_port': (port) => {
			writeCalls.push(['delete_port', port]);
			store.ports = store.ports.filter((p) => p.port !== port);
			return { ok: true, config: clone() };
		}
	};

	const requires = {
		rpc: {
			declare: (rpcOpts) => (...args) => {
				const key = `${rpcOpts.object}.${rpcOpts.method}`;
				const val = rpcResponses[key];
				const res = typeof val === 'function' ? val(...args) : val;
				if (rpcOpts.expect && typeof rpcOpts.expect === 'object' && !('' in rpcOpts.expect)) {
					const ek = Object.keys(rpcOpts.expect);
					if (ek.length === 1 && res && typeof res === 'object')
						return Promise.resolve(res[ek[0]] !== undefined ? res[ek[0]] : rpcOpts.expect[ek[0]]);
				}
				return Promise.resolve(res);
			}
		},
		fs: {
			read: () => Promise.resolve(''),
			list: () => Promise.resolve([{ name: 'widgets.js', type: 'file' }]),
			exec_direct: () => Promise.resolve(null)
		},
		poll: { add() {}, remove() {} },
		'network-topology.topology': topo,
		'network-topology.brands': brands
	};
	const dash = loadLuciModule(path.join(RES, 'network-topology', 'dashboard.js'), env, { requires });
	const fullRequires = Object.assign({ 'network-topology.dashboard': dash, view: { extend: (o) => o } }, requires);
	const viewSpec = loadLuciModule(path.join(RES, 'view', 'status', 'network-topology.js'), env, { requires: fullRequires });
	const loaded = await viewSpec.load();
	const root = viewSpec.render(loaded);
	env.maincontent.appendChild(root);

	const tabBtns = root.querySelectorAll('.nt-view-tab-btn');
	assert.equal(tabBtns.length, 2, 'standalone view renders Topology and Configuration tabs');
	tabBtns[1].click();
	assert.equal(root.querySelector('.nt-view-topology').classList.contains('hidden'), true);
	assert.equal(root.querySelector('.nt-view-config').classList.contains('hidden'), false);

	// Toggle single-AP fallback checkbox
	const chks = root.querySelectorAll('.nt-cfg-checkbox');
	assert.equal(chks.length, 2);
	chks[0].checked = true;
	chks[0].dispatchEvent({ type: 'change', target: chks[0] });
	await new Promise((r) => setImmediate(r));
	assert.deepEqual(writeCalls[0], ['set_settings', true, true]);

	// Open Add AP form and add EAP650-Living
	const addApBtn = root.querySelectorAll('.nt-cfg-btn-sm').find((b) => b.innerHTML.includes('Add AP'));
	assert.ok(addApBtn);
	addApBtn.click();
	const addForm = root.querySelector('.nt-cfg-add-form');
	assert.ok(addForm);
	const labelInput = addForm.querySelectorAll('.nt-cfg-input').find((el) => el.getAttribute('placeholder') === 'e.g. Living Room AP');
	labelInput.value = 'Living Room AP';
	const submitBtn = addForm.querySelector('.cbi-button-apply');
	submitBtn.click();
	await new Promise((r) => setImmediate(r));
	assert.deepEqual(writeCalls[1], ['set_node', 'aa:bb:cc:11:22:01', 'ap', 'Living Room AP', '']);

	// Switch back to Topology tab and verify AP node rendered with Phone-WiFi grouped under it
	tabBtns[0].click();
	assert.equal(root.querySelector('.nt-view-topology').classList.contains('hidden'), false);
	const infraHead = root.querySelector('.nt-topo-infra-head');
	assert.ok(infraHead && infraHead.textContent.includes('Living Room AP'));
	assert.ok(root.textContent.includes('→ Living Room AP'), 'Discovered Devices tags device routed through AP');

	// Verify inline quick-edit on a device row works cleanly
	const editBtns = root.querySelectorAll('.nt-row-edit-btn');
	assert.equal(editBtns.length, 2);
	editBtns[1].click();
	const rowEditor = root.querySelector('.nt-row-editor');
	assert.ok(rowEditor, 'clicking edit button opens inline device editor');
	rowEditor.querySelector('.cbi-button').click(); // Cancel

	// Verify embedded dashboard widget hides Configuration tab & edit buttons while rendering saved AP
	const embedEnv = createMockDom();
	const embedDash = loadLuciModule(path.join(RES, 'network-topology', 'dashboard.js'), embedEnv, { requires });
	const embedInit = await embedDash.fetchInitial();
	const embedCtrl = embedDash.createController(embedInit, { embedded: true, usePoll: false });
	assert.equal(embedCtrl.root.querySelectorAll('.nt-view-tabs').length, 0);
	assert.equal(embedCtrl.root.querySelectorAll('.nt-row-edit-btn').length, 0);
	assert.ok(embedCtrl.root.querySelector('.nt-topo-infra-head'), 'embedded widget reflects saved AP configuration');
	embedCtrl.destroy();
});

test('TopologyPanel animates 5th column open, switch, and close with FLIP transforms and wire opacity sync', () => {
	const env = createMockDom();
	const topo = loadLuciModule(path.join(RES, 'network-topology', 'topology.js'), env);
	const panel = new topo.TopologyPanel();
	env.maincontent.appendChild(panel.el);

	const model = topo.topologyModel.build({
		board: { hostname: 'Core' },
		ifs: [
			{ interface: 'wan', up: true, proto: 'dhcp', device: 'eth0', l3_device: 'eth0', 'ipv4-address': [{ address: '203.0.113.2', mask: 24 }], 'ipv6-address': [], 'dns-server': [], route: [{ target: '0.0.0.0', mask: 0, nexthop: '203.0.113.1', metric: 0 }] },
			{ interface: 'lan', up: true, proto: 'static', device: 'br-lan', l3_device: 'br-lan', 'ipv4-address': [{ address: '192.168.1.1', mask: 24 }], 'ipv6-address': [], 'dns-server': [], route: [] }
		],
		devs: {
			eth0: { devtype: 'ethernet', carrier: true, speed: '1000F' },
			'br-lan': { type: 'bridge', bridge: true, 'bridge-members': ['lan1', 'lan2'] },
			lan1: { devtype: 'dsa', carrier: true, speed: '1000F' },
			lan2: { devtype: 'dsa', carrier: true, speed: '1000F' }
		},
		devices: [
			{ macaddr: 'aa:00:00:00:00:01', hostname: 'PC-1', ipaddr: '192.168.1.10', port: 'lan1', active: true },
			{ macaddr: 'aa:00:00:00:00:02', hostname: 'PC-2', ipaddr: '192.168.1.20', port: 'lan2', active: true }
		],
		fdb: [
			{ mac: 'aa:00:00:00:00:01', port: 'lan1', bridge: 'br-lan', seen: 1 },
			{ mac: 'aa:00:00:00:00:02', port: 'lan2', bridge: 'br-lan', seen: 1 }
		]
	});

	panel.render(model);
	// Simulate 4-column resting rects (cols shift left by 80px when 5th column opens)
	const setColLefts = (offset) => {
		panel._baseCols.forEach((col, i) => {
			const left = 100 + i * 160 - offset;
			col._rect = { left, top: 0, width: 140, height: 100, right: left + 140, bottom: 100 };
		});
	};
	setColLefts(0);
	const drainRaf = (ts) => {
		const entries = Array.from(env.rafCallbacks.entries());
		entries.forEach(([id, fn]) => { env.rafCallbacks.delete(id); fn(ts); });
	};
	drainRaf(0);
	assert.equal(panel._laidOut, true);

	// Intercept classList.add('is-expanded') to simulate CSS reflow shifting base columns left
	const origAdd = panel.stage.classList.add.bind(panel.stage.classList);
	const origRemove = panel.stage.classList.remove.bind(panel.stage.classList);
	panel.stage.classList.add = (...tokens) => {
		origAdd(...tokens);
		if (tokens.includes('is-expanded')) setColLefts(80);
	};
	panel.stage.classList.remove = (...tokens) => {
		origRemove(...tokens);
		if (tokens.includes('is-expanded')) setColLefts(0);
	};

	// 1. Open lan1: starts inverted at +80px on base cols, +28px & opacity 0 on colDevices
	panel.nodes.wiredPorts[0].el.click();
	assert.equal(panel.stage.classList.contains('is-animating'), true);
	assert.equal(panel._baseCols[0].style.getPropertyValue('transform'), 'translateX(80.00px)');
	assert.equal(panel.colDevices.style.getPropertyValue('transform'), 'translateX(28.00px)');
	assert.equal(panel._deviceWireOpacity, 0);

	// Mid-frame moves smoothly inward
	drainRaf(100);
	drainRaf(250);
	assert.ok(panel._deviceWireOpacity > 0 && panel._deviceWireOpacity < 1);

	// End frame clears inline styles and settles wire opacity to 1
	drainRaf(450);
	assert.equal(panel.stage.classList.contains('is-animating'), false);
	assert.equal(panel._baseCols[0].style.getPropertyValue('transform'), '');
	assert.equal(panel.colDevices.style.getPropertyValue('opacity'), '');
	assert.equal(panel._deviceWireOpacity, 1);

	// 2. Switch to lan2: runs 14px micro-slide
	panel.nodes.wiredPorts[1].el.click();
	assert.equal(panel.stage.classList.contains('is-animating'), true);
	assert.equal(panel.colDevices.style.getPropertyValue('transform'), 'translateX(14.00px)');
	drainRaf(500);
	drainRaf(800);
	assert.equal(panel.stage.classList.contains('is-animating'), false);

	// 3. Close lan2: fades out first while keeping .is-expanded, then collapses & FLIPs base cols back
	panel.nodes.wiredPorts[1].el.click();
	assert.equal(panel.stage.classList.contains('is-expanded'), true, 'keeps column visible during exit slide');
	assert.equal(panel._closing, true);
	drainRaf(900);
	drainRaf(1150); // finishes exit fade, starts FLIP-back (-80px -> 0)
	assert.equal(panel.stage.classList.contains('is-expanded'), false);
	assert.equal(panel.colDevices.classList.contains('hidden'), true);
	assert.equal(panel._baseCols[0].style.getPropertyValue('transform'), 'translateX(-80.00px)');
	drainRaf(1200);
	drainRaf(1550); // finishes FLIP-back
	assert.equal(panel.stage.classList.contains('is-animating'), false);
	assert.equal(panel._baseCols[0].style.getPropertyValue('transform'), '');

	// 4. Destroy mid-animation cancels rAF and cleans up styles
	panel.nodes.wiredPorts[0].el.click();
	assert.ok(panel._expandAnimRaf !== 0);
	panel.destroy();
	assert.equal(panel._expandAnimRaf, 0);
	assert.equal(panel.stage.classList.contains('is-animating'), false);
});


