'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const PKG = path.join(ROOT, 'packages', 'luci-app-adblock-fast-dashboard');
const RES = path.join(PKG, 'www', 'luci-static', 'resources');

function createMockDom() {
	class MockClassList {
		constructor(el) {
			this._el = el;
			this._set = new Set();
		}
		_sync(val) {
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
		constructor(tag) {
			this.tagName = String(tag || 'div').toUpperCase();
			this.attributes = Object.create(null);
			this.children = [];
			this.parentNode = null;
			this._className = '';
			this.classList = new MockClassList(this);
			this._text = '';
			this.value = '';
			this.disabled = false;
			this._isConnected = false;
			this._listeners = Object.create(null);
		}
		get className() { return this._className; }
		set className(v) {
			this._className = String(v || '');
			this.classList._sync(this._className);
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
		set isConnected(v) { this._isConnected = !!v; }
		get textContent() {
			if (this.children.length === 0) return this._text;
			return this.children.map((c) => c.textContent || '').join('');
		}
		set textContent(v) {
			this.children = [];
			this._text = v == null ? '' : String(v);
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
			if (k === 'class') this.className = '';
			if (k === 'hidden') this.hidden = false;
		}
		get firstChild() {
			return this.children[0] || null;
		}
		get nextSibling() {
			if (!this.parentNode) return null;
			const idx = this.parentNode.children.indexOf(this);
			return idx >= 0 ? (this.parentNode.children[idx + 1] || null) : null;
		}
		insertBefore(child, ref) {
			if (!child) return child;
			if (child.parentNode && child.parentNode !== this) child.parentNode.removeChild(child);
			const existingIdx = this.children.indexOf(child);
			if (existingIdx >= 0) this.children.splice(existingIdx, 1);
			child.parentNode = this;
			if (!ref) {
				this.children.push(child);
				return child;
			}
			const idx = this.children.indexOf(ref);
			if (idx < 0) this.children.push(child);
			else this.children.splice(idx, 0, child);
			return child;
		}
		appendChild(child) {
			if (!child) return child;
			if (child.parentNode && child.parentNode !== this) child.parentNode.removeChild(child);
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
		dispatchEvent(ev) {
			ev = ev || {};
			if (!ev.type) return;
			(this._listeners[ev.type] || []).slice().forEach((fn) => fn(ev));
		}
		click() {
			this.dispatchEvent({ type: 'click', target: this, preventDefault: () => {} });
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

	const docEl = new MockElement('html');
	docEl._isConnected = true;
	const head = new MockElement('head');
	const body = new MockElement('body');
	const maincontent = new MockElement('div');
	maincontent.setAttribute('id', 'maincontent');
	docEl.appendChild(head);
	docEl.appendChild(body);
	body.appendChild(maincontent);

	const storage = new Map();
	const rafQueue = [];

	const document = {
		hidden: false,
		documentElement: docEl,
		head,
		body,
		createElement: (tag) => new MockElement(tag),
		createTextNode: (text) => ({ nodeType: 3, textContent: String(text || ''), parentNode: null }),
		querySelector: (sel) => {
			if (sel === '#view > .cbi-page-actions') {
				const viewEl = body.querySelector('#view');
				return viewEl ? (viewEl.children.find((ch) => ch.classList && ch.classList.contains('cbi-page-actions')) || null) : null;
			}
			return body.querySelector(sel);
		}
	};

	const window = {
		fetchCalls: [],
		fetch: (url) => {
			window.fetchCalls.push(url);
			return Promise.resolve({ ok: true });
		},
		sessionStorage: {
			getItem: (k) => (storage.has(k) ? storage.get(k) : null),
			setItem: (k, v) => { storage.set(String(k), String(v)); },
			removeItem: (k) => { storage.delete(String(k)); }
		}
	};

	return {
		document,
		window,
		head,
		body,
		maincontent,
		rafQueue,
		flushRaf: () => {
			while (rafQueue.length > 0) rafQueue.shift()();
		}
	};
}

function loadLuciModule(filePath, env, extra = {}) {
	const code = fs.readFileSync(filePath, 'utf8');
	const requires = Object.assign({
		baseclass: { extend: (obj) => obj }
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
		L: extra.L || {
			env: { resource: '/luci-static/resources', resource_version: 'test1' },
			resource: (p) => '/luci-static/resources/' + p,
			url: (...parts) => '/cgi-bin/luci/' + parts.join('/'),
			require: extra.LRequire || (() => Promise.reject(new Error('not found')))
		},
		E: (tag, attrs, children) => {
			const el = env.document.createElement(tag);
			if (attrs && typeof attrs === 'object') {
				for (const [k, v] of Object.entries(attrs)) {
					if (v == null || v === false) continue;
					el.setAttribute(k, String(v));
				}
			}
			const list = children == null ? [] : (Array.isArray(children) ? children : [children]);
			for (const ch of list) {
				if (ch == null || ch === false) continue;
				if (typeof ch === 'string' || typeof ch === 'number') el.appendChild(env.document.createTextNode(String(ch)));
				else el.appendChild(ch);
			}
			return el;
		},
		__require: (name) => {
			if (!(name in requires)) throw new Error('Missing mock LuCI module: ' + name);
			return requires[name];
		},
		requestAnimationFrame: extra.requestAnimationFrame || ((fn) => { env.rafQueue.push(fn); return env.rafQueue.length; }),
		setTimeout: extra.setTimeout || ((fn) => { fn(); return 1; }),
		clearTimeout: extra.clearTimeout || (() => {}),
		console,
		Math,
		Date,
		Set,
		Map,
		Array,
		Object,
		Number,
		String,
		Boolean,
		RegExp,
		Error,
		JSON,
		Promise,
		encodeURIComponent
	};

	const fn = vm.runInNewContext('(function(){ "use strict";\n' + wrapped + '\n})', sandbox, { filename: filePath });
	return fn();
}

test('package layout, LF line endings, metadata, ACL isolation, and security contracts', () => {
	const menuPath = path.join(PKG, 'usr', 'share', 'luci', 'menu.d', 'zz-luci-app-adblock-fast-dashboard.json');
	const oldMenuPath = path.join(PKG, 'usr', 'share', 'luci', 'menu.d', 'luci-app-adblock-fast-dashboard.json');
	assert.equal(fs.existsSync(oldMenuPath), false, 'must not ship menu.d filename with "-" before "." that sorts before luci-app-adblock-fast.json');
	assert.ok(path.basename(menuPath) > 'luci-app-adblock-fast.json', 'menu.d filename must sort strictly after luci-app-adblock-fast.json in ASCII order (musl glob)');
	const aclPath = path.join(PKG, 'usr', 'share', 'rpcd', 'acl.d', 'luci-app-adblock-fast-dashboard.json');
	const ucodePath = path.join(PKG, 'usr', 'share', 'rpcd', 'ucode', 'luci.adblock_dashboard');
	const initPath = path.join(PKG, 'etc', 'init.d', 'adblock-dashboard');
	const collectorPath = path.join(PKG, 'usr', 'libexec', 'adblock-dashboard-collector');
	const ramWorkerPath = path.join(PKG, 'usr', 'libexec', 'adblock-dashboard-ram-search');
	const keepPath = path.join(PKG, 'lib', 'upgrade', 'keep.d', 'luci-app-adblock-fast-dashboard');
	const postInstallPath = path.join(ROOT, 'packages', 'luci-app-adblock-fast-dashboard.post-install');
	const modelPath = path.join(RES, 'adblock-dashboard', 'model.js');
	const dashPath = path.join(RES, 'adblock-dashboard', 'dashboard.js');
	const cssPath = path.join(RES, 'adblock-dashboard', 'dashboard.css');
	const viewPath = path.join(RES, 'view', 'services', 'adblock-fast-with-dashboard.js');
	const legacyViewPath = path.join(RES, 'view', 'services', 'adblock-dashboard.js');
	const contractScriptPath = path.join(ROOT, 'scripts', 'check-adblock-fast-contract.py');
	const widgetPath = path.join(RES, 'view', 'dashboard', 'include', '35_adblock.js');
	const iconAllowedPath = path.join(RES, 'view', 'dashboard', 'icons', 'adblock-allowed.svg');
	const iconBlockedPath = path.join(RES, 'view', 'dashboard', 'icons', 'adblock-blocked.svg');

	assert.equal(fs.existsSync(legacyViewPath), false, 'removes unused standalone view file');
	for (const f of [menuPath, aclPath, ucodePath, initPath, collectorPath, ramWorkerPath, keepPath, postInstallPath, modelPath, dashPath, cssPath, viewPath, contractScriptPath, widgetPath, iconAllowedPath, iconBlockedPath]) {
		const buf = fs.readFileSync(f);
		assert.equal(buf.includes(13), false, `${path.basename(f)} must use LF line endings`);
	}
	assert.match(fs.readFileSync(iconAllowedPath, 'utf8'), /^<svg /);
	assert.match(fs.readFileSync(iconBlockedPath, 'utf8'), /^<svg /);

	const menu = JSON.parse(fs.readFileSync(menuPath, 'utf8'));
	assert.equal(menu['admin/services/adblock-dashboard'], undefined, 'removes standalone menu entry');
	assert.equal(menu['admin/services/adblock-fast-dashboard'], undefined, 'removes duplicate Services menu entry');
	assert.ok(menu['admin/services/adblock-fast'], 'overrides admin/services/adblock-fast route cleanly');
	assert.equal(menu['admin/services/adblock-fast'].title, 'AdBlock Fast');
	assert.deepEqual(menu['admin/services/adblock-fast'].action, { type: 'view', path: 'services/adblock-fast-with-dashboard' });
	assert.deepEqual(menu['admin/services/adblock-fast'].depends, { acl: ['luci-app-adblock-fast'], uci: { 'adblock-fast': true } });

	const acl = JSON.parse(fs.readFileSync(aclPath, 'utf8'));
	const entry = acl['luci-app-adblock-fast-dashboard'];
	assert.ok(entry && entry.read && entry.write);
	assert.deepEqual(entry.read.ubus['luci.adblock_dashboard'], ['status', 'stats', 'query', 'tags', 'search_ram_log']);
	assert.deepEqual(entry.read.uci, ['adblock-fast', 'dhcp', 'system', 'adblock-dashboard']);
	assert.equal(entry.write.uci, undefined, 'no global UCI write ACL');
	assert.equal(entry.write.file, undefined, 'no file write ACL');
	assert.deepEqual(entry.write.ubus, { 'luci.adblock_dashboard': ['set_device_tags', 'delete_device_tags'] });

	const keep = fs.readFileSync(keepPath, 'utf8').trim();
	assert.equal(keep, '/etc/config/adblock-dashboard');
	assert.equal(fs.existsSync(path.join(PKG, 'etc', 'config', 'adblock-dashboard')), false, 'must not ship static config that overwrites user tags on upgrade');

	const postInstall = fs.readFileSync(postInstallPath, 'utf8');
	assert.match(postInstall, /\/etc\/init\.d\/rpcd restart/, 'restarts rpcd on install/upgrade so rpcd-mod-ucode reloads updated script');

	const ucode = fs.readFileSync(ucodePath, 'utf8');
	assert.match(ucode, /popen\(bin \+ ' -l ' \+ MAX_LOG_LINES \+ ' -e dnsmasq', 'r'\)/, 'bounds in-memory logread with fixed -l limit');
	assert.match(ucode, /let chunks = \[\];[\s\S]*join\('', chunks\)/, 'avoids per-chunk 2 MiB substr copies');
	assert.match(ucode, /function get_snapshot\(force\) \{[\s\S]{0,220}log_cache\.tag_rev == tag_rev[\s\S]*let raw = read_logread_tail\(\);/, 'short-circuits cache TTL before calling logread');
	assert.match(ucode, /status:\s*\{\s*call:\s*function\(\)\s*\{\s*let cfg = load_adblock_config\(\);/, 'status reads config without calling get_snapshot');
	assert.match(ucode, /call_collector\('stats'/, 'stats prefers live collector ubus object');
	assert.match(ucode, /call_collector\('query'/, 'query prefers live collector ubus object');
	assert.match(ucode, /search_ram_log:\s*\{/, 'exposes on-demand search_ram_log ubus method');
	assert.match(ucode, /RE_GREP_SAFE\s*=\s*\/\^\[a-z0-9_\.:\\\/-\]\+\$\//, 'strictly allow-lists grep literals for RAM search');
	assert.ok((ucode.match(/ram_cache = null;/g) || []).length >= 2, 'invalidates ram_cache when custom device tags are edited or deleted');
	assert.ok(ucode.indexOf('function resolve_device(') < ucode.indexOf('function merge_collector_response('), 'resolve_device must be declared before merge_collector_response (ucode does not hoist)');
	assert.ok(ucode.indexOf('function canon_ip(') < ucode.indexOf('function collect_device_filter_ips('), 'canon_ip must be declared before collect_device_filter_ips');
	assert.ok(ucode.indexOf('function compress_ip(') < ucode.indexOf('function build_ram_search_cmd('), 'compress_ip must be declared before build_ram_search_cmd');
	assert.ok(ucode.indexOf('function is_safe_grep_term(') < ucode.indexOf('function build_ram_search_cmd('), 'is_safe_grep_term must be declared before build_ram_search_cmd');
	assert.ok(ucode.indexOf('function matches_allowlist(') < ucode.indexOf('function merge_collector_response('), 'matches_allowlist must be declared before merge_collector_response');
	assert.match(ucode, /source:\s*'fallback'/, 'surfaces fallback source state when collector is unavailable');
	assert.match(ucode, /read_ipv6_neighbors\(\)/, 'maps IPv6 SLAAC/ULA addresses to MAC via neighbor table');
	assert.match(ucode, /function canon_ip\(v\)/, 'canonicalizes IPv6 addresses before map lookup');
	assert.match(ucode, /set_mac_name\(mac_name, mac, name, 'lease', 20\)/, 'populates MAC-to-hostname map from active DHCP leases for IPv6 matching');
	assert.match(ucode, /set_mac_name\(mac_name, entry\.mac, entry\.name, entry\.source, entry\.prio\)/, 'propagates odhcpd and hosts names across IPv4/IPv6 addresses sharing a MAC');
	assert.match(ucode, /function parse_log_prefix\(line\)/, 'uses fast string prefix slicing instead of backtracking outer regex');
	assert.match(ucode, /function parse_extra_prefix\(msg\)/, 'parses log-queries=extra lines with string slicing instead of musl regex');
	assert.match(ucode, /function parse_query_msg\(s\)/, 'parses query lines with string slicing instead of musl regex');
	assert.match(ucode, /function parse_answer_msg\(s\)/, 'parses answer lines with string slicing instead of musl regex');
	assert.match(ucode, /for \(let i = length\(created\) - 1; i >= 0; i--\)/, 'emits events newest-first directly without O(N log N) sort');
	assert.match(ucode, /dev_memo\[ev\.client_ip\]/, 'memoizes device resolution per client IP');
	assert.match(ucode, /allow_memo\[domain\]/, 'memoizes allow-list checks per domain');
	assert.equal(/system\s*\(|logfacility|\/var\/log/.test(ucode), false, 'must remain strictly in-memory with no shell execution');
	assert.equal(/\\x00/.test(ucode), false, 'avoids NUL byte in POSIX regex literals');
	assert.equal(/\(\?:/.test(ucode), false, 'avoids non-capturing groups (?:...) unsupported by musl POSIX ERE');
	assert.match(ucode, /return\s*\{\s*'luci\.adblock_dashboard'\s*:\s*methods\s*\}/);
	assert.match(ucode, /TAG_CONFIG\s*=\s*'adblock-dashboard'/);
	assert.equal(/allowlist_add|allowlist_remove/.test(ucode), false, 'adblock-fast allow list remains strictly read-only');
	assert.match(ucode, /is_local_host\(domain, ctx\)[\s\S]*ev\.status = 'allowed'/, 'local/.lan hostnames count as allowed');
	assert.match(ucode, /push\(created, qev\);[\s\S]*if \(length\(pending_std\) > MAX_PENDING\)/, 'retains std queries in created list even when evicted from pending_std');

	const initScript = fs.readFileSync(initPath, 'utf8');
	assert.match(initScript, /USE_PROCD=1/);
	assert.match(initScript, /procd_set_param respawn/);
	assert.match(initScript, /\/usr\/libexec\/adblock-dashboard-collector/);

	const collector = fs.readFileSync(collectorPath, 'utf8');
	assert.match(collector, /^#!\/usr\/bin\/env ucode\n/);
	assert.match(collector, /import \* as uloop from 'uloop';/);
	assert.match(collector, /conn\.publish\('adblock_dashboard\.collector', ubus_methods\)/);
	assert.match(collector, /MAX_ROWS\s*=\s*10000/);
	assert.match(collector, /CHECKPOINT_VER\s*=\s*3/, 'bumps checkpoint version to drop single-window v2 checkpoints');
	assert.match(collector, /function load_max_rows\(\)/, 'supports optional max_rows cap in /etc/config/adblock-dashboard');
	assert.match(collector, /MAX_DOMAINS_HIGH\s*=\s*6000[\s\S]*MAX_DOMAINS_LOW\s*=\s*4000/, 'uses hysteresis pruning on domain map');
	assert.match(collector, /MAX_CLIENTS_HIGH\s*=\s*1024[\s\S]*MAX_CLIENTS_LOW\s*=\s*512/, 'uses hysteresis pruning on client map');
	assert.match(collector, /function refresh_row_allowlisted\(\)/, 'updates buffered row allowlisted flags without overwriting full-session summary');
	assert.match(collector, /PENDING_TTL_S\s*=\s*10/, 'sweeps stale pending queries with TTL');
	assert.match(collector, /checkpoint\.json/, 'checkpoints only on shutdown/EOF in tmpfs');
	assert.match(collector, /kill_logread_child\(\)/, 'kills logread -f child on shutdown/EOF');
	assert.match(collector, /exit\(1\)/, 'exits non-zero on EOF for procd respawn');
	assert.equal(/\(\?:/.test(collector), false, 'collector avoids non-capturing groups (?:...) unsupported by musl POSIX ERE');
	assert.equal(/\\x00|logfacility|\/var\/log/.test(collector), false, 'collector stays strictly in-memory');
	assert.match(fs.readFileSync(postInstallPath, 'utf8'), /\/etc\/init\.d\/adblock-dashboard enable/);

	const feed = JSON.parse(fs.readFileSync(path.join(ROOT, 'feed.json'), 'utf8'));
	assert.equal(feed.openwrt_series, '25.12', 'feed pins openwrt_series for upstream series-tagged assets');
	assert.equal(feed.openwrt, undefined, 'arch-only feed omits per-release openwrt field');
	const pkg = feed.packages.find((p) => p.name === 'luci-app-adblock-fast-dashboard');
	assert.ok(pkg, 'feed.json contains luci-app-adblock-fast-dashboard');
	assert.match(ucode, /all\.config/, 'matches adblock-fast config section regardless of type alias');
	assert.match(collector, /all\.config/, 'collector matches adblock-fast config section regardless of type alias');
	assert.match(ucode, /function eui64_mac\(ip\)/, 'decodes EUI-64 IPv6 addresses to MAC');
	assert.match(ucode, /MAX_STICKY_HIGH\s*=\s*2048[\s\S]*MAX_STICKY_LOW\s*=\s*1024/, 'bounds sticky IP-to-MAC cache with hysteresis');
	assert.match(ucode, /Ensure IP-only devices remain filterable[\s\S]*if \(length\(d_canon\)\)/, 'includes raw IP filter target when absent from ip_map');
	assert.match(ucode, /max_rows:\s*col\.max_rows \?\? MAX_EVENTS/, 'propagates max_rows from collector to UI');
	assert.match(ucode, /function is_noise_row\(row\)/, 'supports hiding PTR/localhost noise rows');
	assert.match(collector, /function is_noise_row\(row\)/, 'collector filters PTR/localhost rows server-side');
	assert.match(ucode, /const MAX_PAGE_SIZE = 50;/, 'ucode enforces 50-row max page size');
	assert.match(ucode, /hide_noise:\s*true/, 'ucode defaults hide_noise to true');
	assert.match(collector, /const MAX_PAGE_SIZE = 50;/, 'collector enforces 50-row max page size');
	assert.match(collector, /hide_noise:\s*true/, 'collector exposes hide_noise query arg defaulted to true');
	assert.equal(pkg.local.arch, 'noarch');
	assert.equal(/^['"]require\s+view\.adblock-fast\.overview(?:\s+as\s+\S+)?['"]\s*;/m.test(fs.readFileSync(viewPath, 'utf8')), false, 'must not require view.adblock-fast.overview (LuCI loader calls new _class() triggering View.__init__)');
	assert.match(ucode, /connect\(null,\s*COLLECTOR_TIMEOUT_S\)/, 'uses short timeout on collector ubus connection so rpcd never stalls');
	assert.match(ucode, /LC_ALL=C /, 'uses C locale grep for fast ASCII/IP scanning');
	assert.match(ucode, /MAX_PENDING_EXTRA\s*=\s*256/, 'bounds pending_extra map in parse_dnsmasq_log');
	assert.match(ucode, /RAM_WORKER_PATH\s*=\s*'\/usr\/libexec\/adblock-dashboard-ram-search'/, 'dispatches RAM searches to detached worker');
	assert.match(ucode, /getenv\('ABFD_RAM_WORKER'\)\s*==\s*'1'/, 'gates synchronous full scan execution to worker env');
	const ramWorker = fs.readFileSync(ramWorkerPath, 'utf8');
	assert.match(ramWorker, /^#!\/usr\/bin\/env ucode\n/);
	assert.equal(/logfacility|\/var\/log|\(\?:|\\x00/.test(ramWorker), false, 'RAM search worker stays strictly in-memory and POSIX ERE safe');
	assert.match(collector, /let canon_ip_memo = \{\};/, 'memoizes canon_ip for fast backfill and query filtering');
	assert.equal(pkg.local.revision, 18);
	for (const dep of ['luci-base', 'luci-app-adblock-fast', 'rpcd-mod-ucode', 'ucode', 'ucode-mod-fs', 'ucode-mod-uci', 'ucode-mod-ubus', 'ucode-mod-uloop']) {
		assert.match(pkg.local.depends, new RegExp(`\\b${dep}\\b`));
	}

	assert.match(fs.readFileSync(path.join(ROOT, 'scripts', 'sync-releases.py'), 'utf8'), /output \/ target_arch/);
	assert.match(fs.readFileSync(path.join(ROOT, 'scripts', 'check-feed-sync.py'), 'utf8'), /feed_dir \/ arch/);
	assert.match(fs.readFileSync(path.join(ROOT, 'scripts', 'update-releases.py'), 'utf8'), /openwrt_series/);
	assert.match(fs.readFileSync(path.join(ROOT, 'scripts', 'sign-feed.sh'), 'utf8'), /cd "\$output\/\$arch"/);
	assert.match(fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'update-feed.yml'), 'utf8'), /"feed\/\$arch\/"/);

	const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
	assert.match(readme, /`luci-app-adblock-fast-dashboard`/);

	const css = fs.readFileSync(cssPath, 'utf8');
	assert.match(css, /\.abfd-root\s*\{[\s\S]*--background-color-high[\s\S]*--success-color-high[\s\S]*--error-color-high/);
	assert.match(css, /\.abfd-root button\.abfd-kpi[\s\S]*flex-direction:\s*column[\s\S]*height:\s*auto[\s\S]*min-height:\s*98px/);
	assert.match(css, /\.abfd-status-pill\.is-allowed/);
	assert.match(css, /\.abfd-status-pill\.is-blocked/);
	assert.match(css, /\.abfd-status-pill\.is-rewritten/);
});

test('model helpers validate tags, IPs, MACs, allow-list matching, and filter chips', () => {
	const env = createMockDom();
	const model = loadLuciModule(path.join(RES, 'adblock-dashboard', 'model.js'), env);

	assert.equal(model.PAGE_SIZE, 50);
	assert.equal(model.cleanHostname('---'), '');
	assert.equal(model.cleanHostname('*'), '');
	assert.equal(model.cleanHostname('Pixel-9'), 'Pixel-9');
	assert.equal(model.normMac('AA-BB-CC-DD-EE-FF'), 'aa:bb:cc:dd:ee:ff');
	assert.equal(model.normMac('00:00:00:00:00:00'), '');
	assert.equal(model.isValidIp('192.168.1.25'), true);
	assert.equal(model.isValidIp('999.1.1.1'), false);
	assert.equal(model.isValidIp('2001:db8::5'), true);

	assert.equal(model.matchesAllowlist('example.com', ['example.com']), true);
	assert.equal(model.matchesAllowlist('sub.example.com', ['example.com']), true);
	assert.equal(model.matchesAllowlist('badexample.com', ['example.com']), false);

	const parsed = model.parseTagInput('IoT, Kids, iot, Bad$Tag, Media');
	assert.deepEqual([...parsed.tags], ['IoT', 'Kids', 'Media']);
	assert.deepEqual([...parsed.invalid], ['Bad$Tag']);

	assert.equal(model.formatPct(25, 100), '25.0%');
	assert.equal(model.formatPct(5, 0), '0.0%');
	assert.equal(model.describeSource('static'), 'Static DHCP');

	const chips = model.buildActiveFilterChips(
		{ status: 'blocked', allowlist: 'only', hide_noise: true, device: 'aa:bb:cc:dd:ee:ff', tag: 'IoT', domain: 'ads.test', search: 'pixel' },
		[{ id: 'aa:bb:cc:dd:ee:ff', name: 'Pixel-9' }]
	);
	assert.equal(chips.length, 7);
	assert.equal(chips[2].label, 'Hiding PTR / localhost');
	assert.equal(chips[3].label, 'Device: Pixel-9');
});

test('dashboard view renders 4 status-only columns, scoped CSS, filters, pagination, tag modal, and poll teardown', async () => {
	const env = createMockDom();
	const model = loadLuciModule(path.join(RES, 'adblock-dashboard', 'model.js'), env);
	const polls = [];
	const queryCalls = [];
	const tagWrites = [];
	let savedDevices = [
		{ id: '11:22:33:44:55:66', mac: '11:22:33:44:55:66', ip: '192.168.1.20', label: 'Living TV', tags: ['IoT'] }
	];

	const sampleRows = [
		{
			ts: '10:52:14', device: 'Pixel-9', device_id: 'aa:bb:cc:dd:ee:01', auto_name: 'Pixel-9',
			ip: '192.168.1.10', mac: 'aa:bb:cc:dd:ee:01', source: 'static', tags: ['Mobile'],
			domain: 'ads.example.com', qtype: 'A', response: 'NXDOMAIN', origin: 'config', status: 'blocked', allowlisted: false
		},
		{
			ts: '10:52:12', device: 'Living TV', device_id: '11:22:33:44:55:66', auto_name: 'LG-TV',
			ip: '192.168.1.20', mac: '11:22:33:44:55:66', source: 'custom', tags: ['IoT'],
			domain: 'forcesafesearch.google.com', qtype: 'A', response: '216.239.38.120', origin: 'config', status: 'rewritten', allowlisted: false
		},
		{
			ts: '10:52:10', device: 'NAS', device_id: 'aa:bb:cc:dd:ee:03', auto_name: 'NAS',
			ip: '192.168.1.30', mac: 'aa:bb:cc:dd:ee:03', source: 'lease', tags: [],
			domain: 'nas.lan', qtype: 'A', response: '192.168.1.30', origin: 'local', status: 'allowed', allowlisted: true
		},
		{
			ts: '10:52:09', device: 'fd68:83c6:15ac:0:cd76:a10:a47c:4985', device_id: 'd2:4c:d4:69:2c:4f', auto_name: '',
			ip: 'fd68:83c6:15ac:0:cd76:a10:a47c:4985', mac: 'd2:4c:d4:69:2c:4f', source: 'ip', tags: [],
			domain: 'example.com', qtype: 'AAAA', response: '2606:2800:220:1:248:1893:25c8:1946', origin: 'upstream', status: 'allowed', allowlisted: false
		}
	];

	const makeResponse = (args) => ({
		summary: { total: 245, allowed: 180, blocked: 50, rewritten: 15, allowlisted: 12 },
		top: {
			queries: [{ domain: 'example.com', count: 60, allowlisted: false }],
			blocked: [{ domain: 'ads.example.com', count: 35, allowlisted: false }],
			rewritten: [{ domain: 'forcesafesearch.google.com', count: 15, allowlisted: false }],
			clients: [
				{ id: 'aa:bb:cc:dd:ee:01', name: 'Pixel-9', ip: '192.168.1.10', source: 'static', tags: ['Mobile'], total: 100, blocked: 35 },
				{ id: '11:22:33:44:55:66', name: 'Living TV', ip: '192.168.1.20', source: 'custom', tags: ['IoT'], total: 80, blocked: 0 }
			]
		},
		devices: [
			{ id: 'aa:bb:cc:dd:ee:01', name: 'Pixel-9', ip: '192.168.1.10', mac: 'aa:bb:cc:dd:ee:01', source: 'static', tags: ['Mobile'], total: 100, blocked: 35 },
			{ id: '11:22:33:44:55:66', name: 'Living TV', ip: '192.168.1.20', mac: '11:22:33:44:55:66', source: 'custom', tags: ['IoT'], total: 80, blocked: 10 }
		],
		tags: [{ tag: 'IoT', count: 80, devices: 1 }, { tag: 'Mobile', count: 100, devices: 1 }],
		allowlist: ['nas.lan', 'cdn.example.org'],
		meta: {
			installed: true, enabled: true, dns: 'dnsmasq.servers', logqueries: 'extra',
			log_size: 128, log_ok: true, truncated: false, updated_at: 1700000000,
			total_filtered: 245, page: (args && args[0]) || 1, page_size: 50, total_pages: 5
		},
		rows: sampleRows
	});

	const requires = {
		rpc: {
			declare: (spec) => (...args) => {
				if (spec.method === 'query') {
					queryCalls.push(args);
					return Promise.resolve(makeResponse(args));
				}
				if (spec.method === 'tags') return Promise.resolve({ devices: savedDevices });
				if (spec.method === 'set_device_tags') {
					tagWrites.push(args);
					savedDevices = [{ id: args[0], mac: args[1], ip: args[2], label: args[3], tags: args[4] }];
					return Promise.resolve({ ok: true, device: savedDevices[0] });
				}
				if (spec.method === 'delete_device_tags') {
					savedDevices = [];
					return Promise.resolve({ ok: true });
				}
				return Promise.resolve({});
			}
		},
		poll: {
			add: (fn, interval) => polls.push({ fn, interval, active: true }),
			remove: (fn) => polls.forEach((p) => { if (p.fn === fn) p.active = false; })
		},
		'adblock-dashboard.model': model
	};

	const dash = loadLuciModule(path.join(RES, 'adblock-dashboard', 'dashboard.js'), env, { requires });

	const initial = await dash.fetchInitial();
	assert.equal(env.window.fetchCalls.length, 1);
	assert.match(env.window.fetchCalls[0], /adblock-dashboard\/dashboard\.css/);

	const ctrl = dash.createController(initial, { usePoll: true });
	const root = ctrl.root;
	assert.ok(root.classList.contains('abfd-root'));
	assert.equal(env.head.querySelectorAll('link').length, 0, 'never injects stylesheet into <head>');
	assert.ok(root.querySelector('link'), 'embeds scoped stylesheet inside root');

	const headers = root.querySelectorAll('th').map((th) => th.textContent);
	assert.deepEqual(headers, ['Device', 'URL', 'Response', 'Status']);

	const statusPills = root.querySelector('tbody').querySelectorAll('.abfd-status-pill');
	assert.equal(statusPills.length, 4);
	assert.ok(statusPills[0].classList.contains('is-blocked'));
	assert.ok(statusPills[1].classList.contains('is-rewritten'));
	assert.ok(statusPills[2].classList.contains('is-allowed'));
	assert.ok(statusPills[3].classList.contains('is-allowed'));

	// Verify Top Devices uses green/red number-only pills instead of "(N blk)"
	const clientCounts = root.querySelectorAll('.abfd-rank-counts');
	assert.equal(clientCounts.length, 2);
	const firstClientPills = clientCounts[0].querySelectorAll('.abfd-status-pill');
	assert.equal(firstClientPills.length, 2);
	assert.ok(firstClientPills[0].classList.contains('is-allowed'));
	assert.equal(firstClientPills[0].textContent, '65');
	assert.ok(firstClientPills[1].classList.contains('is-blocked'));
	assert.equal(firstClientPills[1].textContent, '35');
	const secondClientPills = clientCounts[1].querySelectorAll('.abfd-status-pill');
	assert.equal(secondClientPills.length, 1);
	assert.ok(secondClientPills[0].classList.contains('is-allowed'));
	assert.equal(secondClientPills[0].textContent, '80');
	assert.equal(/\bblk\b/.test(root.textContent), false);

	// Verify IP-only row with neighbor-table MAC shows MAC subtitle
	const bodyRows = root.querySelector('tbody').querySelectorAll('tr');
	assert.match(bodyRows[3].children[0].textContent, /d2:4c:d4:69:2c:4f/, 'shows MAC subtitle when source is ip');

	// Verify status column has no action buttons
	for (const tr of bodyRows) {
		const statusCell = tr.children[3];
		assert.equal(statusCell.querySelectorAll('button').length, 0, 'status cell must stay status-only');
	}

	// Verify pagination range and page size 50
	assert.match(root.querySelector('.abfd-pagination').textContent, /Showing 1–50 of 245 queries/);
	assert.match(root.querySelector('.abfd-page-info').textContent, /Page 1 of 5/);
	assert.equal(queryCalls[0][1], 50);
	assert.equal(queryCalls[0][8], true, 'hide_noise defaults to true on initial load');

	// Navigate to page 2
	const nextBtn = root.querySelectorAll('.cbi-button').find((b) => b.textContent.includes('Next'));
	nextBtn.click();
	await Promise.resolve();
	assert.equal(queryCalls[queryCalls.length - 1][0], 2);

	// Search filters reset to page 1
	const search = root.querySelector('.abfd-search-input');
	search.value = 'tag:iot';
	search.dispatchEvent({ type: 'input', target: search });
	await Promise.resolve();
	const lastSearch = queryCalls[queryCalls.length - 1];
	assert.equal(lastSearch[0], 1);
	assert.equal(lastSearch[2], 'tag:iot');

	// Verify Hide PTR / localhost chip defaults active and toggles hide_noise
	const hideBtn = root.querySelectorAll('.abfd-chip').find((b) => b.textContent === 'Hide PTR / localhost');
	assert.ok(hideBtn, 'renders Hide PTR / localhost chip');
	assert.equal(hideBtn.classList.contains('is-active'), true, 'Hide PTR / localhost is enabled by default');
	hideBtn.click();
	await Promise.resolve();
	assert.equal(queryCalls[queryCalls.length - 1][0], 1);
	assert.equal(queryCalls[queryCalls.length - 1][8], false);
	assert.equal(hideBtn.classList.contains('is-active'), false);
	hideBtn.click();
	await Promise.resolve();
	assert.equal(queryCalls[queryCalls.length - 1][0], 1);
	assert.equal(queryCalls[queryCalls.length - 1][8], true);
	assert.equal(hideBtn.classList.contains('is-active'), true);

	// Verify Manage Tags modal saves custom tags via isolated RPCD method
	const manageBtn = root.querySelectorAll('.cbi-button').find((b) => b.textContent === 'Manage Tags');
	manageBtn.click();
	await Promise.resolve();
	const macInput = root.querySelector('.abfd-modal').querySelectorAll('.cbi-input-text')[0];
	const labelInput = root.querySelector('.abfd-modal').querySelectorAll('.cbi-input-text')[2];
	const tagsInput = root.querySelector('.abfd-modal').querySelectorAll('.cbi-input-text')[3];
	macInput.value = 'aa:bb:cc:dd:ee:99';
	labelInput.value = 'Kids Tablet';
	tagsInput.value = 'Kids, Mobile';
	const saveBtn = root.querySelector('.abfd-modal').querySelectorAll('.cbi-button').find((b) => b.textContent === 'Save Device Tags');
	saveBtn.click();
	await Promise.resolve();
	await Promise.resolve();
	assert.equal(tagWrites.length, 1);
	assert.equal(tagWrites[0][0], 'aa:bb:cc:dd:ee:99');
	assert.deepEqual([...tagWrites[0][4]], ['Kids', 'Mobile']);

	// Verify wasConnected poll lifecycle
	await polls[0].fn();
	assert.equal(polls[0].active, true, 'pre-mount tick preserves poll');
	env.maincontent.appendChild(root);
	await polls[0].fn();
	assert.equal(polls[0].active, true);
	env.maincontent.removeChild(root);
	await polls[0].fn();
	assert.equal(polls[0].active, false, 'detaching after mount tears down poll');
});

test('dashboard displays RAM-only guidance banner when logqueries is disabled', async () => {
	const env = createMockDom();
	const model = loadLuciModule(path.join(RES, 'adblock-dashboard', 'model.js'), env);
	const requires = {
		rpc: {
			declare: (spec) => () => Promise.resolve(spec.method === 'tags' ? { devices: [] } : {
				summary: { total: 0, allowed: 0, blocked: 0, rewritten: 0, allowlisted: 0 },
				top: { queries: [], blocked: [], rewritten: [], clients: [] },
				devices: [],
				tags: [],
				allowlist: [],
				meta: { installed: true, enabled: true, dns: 'dnsmasq.servers', logqueries: 'off', log_size: 64, log_ok: true, truncated: false, updated_at: 1700000000, total_filtered: 0, page: 1, page_size: 50, total_pages: 1 },
				rows: []
			})
		},
		poll: { add: () => {}, remove: () => {} },
		'adblock-dashboard.model': model
	};
	const dash = loadLuciModule(path.join(RES, 'adblock-dashboard', 'dashboard.js'), env, { requires });
	const ctrl = dash.createController(await dash.fetchInitial(), { usePoll: false });
	const banner = ctrl.root.querySelector('.abfd-banner');
	assert.equal(banner.classList.contains('hidden'), false);
	assert.match(banner.textContent, /DNS query logging is disabled/);
	assert.match(banner.textContent, /log_size/);
	assert.match(banner.textContent, /no flash writes/);

	// Verify collector fallback banner and pill are surfaced when source === 'fallback'
	const fbCtrl = dash.createController({
		tagData: { devices: [] },
		queryData: {
			summary: { total: 42, allowed: 30, blocked: 10, rewritten: 2, allowlisted: 0 },
			top: { queries: [], blocked: [], rewritten: [], clients: [] },
			devices: [],
			tags: [],
			allowlist: [],
			meta: { installed: true, enabled: true, dns: 'dnsmasq.servers', logqueries: 'extra', source: 'fallback', log_size: 131072, log_ok: true, truncated: true, updated_at: 1700000000, total_filtered: 42, page: 1, page_size: 50, total_pages: 1 },
			rows: []
		}
	}, { usePoll: false });
	assert.match(fbCtrl.root.querySelector('.abfd-banner').textContent, /Collector unavailable \(fallback mode\)/);
	assert.match(fbCtrl.root.querySelector('.abfd-header').textContent, /Fallback \(12k lines\)/);
});

test('35_adblock luci-mod-dashboard include renders two Status cards using charts.kpi and supports legacy fallback', async () => {
	// 1. OpenWrt 25.12+ (widgets.js + charts.js present -> cards slot)
	const env = createMockDom();
	const model = loadLuciModule(path.join(RES, 'adblock-dashboard', 'model.js'), env);
	const kpiCalls = [];
	const statsPayload = { total: 1250, allowed: 900, rewritten: 50, blocked: 300, logqueries: 'extra', enabled: true, installed: true };
	const requires = {
		fs: {
			list: () => Promise.resolve([{ name: 'widgets.js', type: 'file' }, { name: 'charts.js', type: 'file' }])
		},
		rpc: {
			declare: (spec) => () => Promise.resolve(spec.method === 'stats' ? statsPayload : {})
		},
		poll: { add: () => {}, remove: () => {} },
		'adblock-dashboard.model': model
	};
	const dash = loadLuciModule(path.join(RES, 'adblock-dashboard', 'dashboard.js'), env, { requires });
	const widget = loadLuciModule(path.join(RES, 'view', 'dashboard', 'include', '35_adblock.js'), env, {
		requires: Object.assign({ 'adblock-dashboard.dashboard': dash }, requires),
		LRequire: (name) => {
			assert.equal(name, 'view.dashboard.lib.charts');
			return Promise.resolve({
				kpi: (cfg) => {
					kpiCalls.push(cfg);
					const box = env.document.createElement('div');
					box.setAttribute('class', 'kpi-card');
					box.textContent = cfg.title + '|' + cfg.value.map((v) => v.textContent).join('') + '|' + cfg.sub.map((s) => (typeof s === 'string' ? s : s.textContent)).join(',');
					return box;
				}
			});
		}
	});

	assert.equal(widget.widgets.length, 2);
	assert.deepEqual(JSON.parse(JSON.stringify(widget.widgets.map((w) => ({ id: w.id, slot: w.slot, order: w.order })))), [
		{ id: 'adblock-allowed', slot: 'cards', order: 40 },
		{ id: 'adblock-blocked', slot: 'cards', order: 50 }
	]);

	const data = await widget.load();
	const out = widget.render(data);
	assert.ok(Array.isArray(out.cards) && out.cards.length === 2);
	assert.equal(out.cards[0].id, 'adblock-allowed');
	assert.equal(out.cards[1].id, 'adblock-blocked');

	const card0 = out.cards[0].node();
	const card1 = out.cards[1].node();
	assert.equal(card0.textContent, 'Allowed + Rewritten|950|Allowed: 900,Rewritten: 50');
	assert.equal(card1.textContent, 'Blocked|300|Total blocked DNS queries');
	assert.equal(kpiCalls.length, 2);
	assert.equal(kpiCalls[0].icon, 'adblock-allowed');
	assert.equal(kpiCalls[1].icon, 'adblock-blocked');

	// 2. Logging disabled state shows "-" and "Query logging off"
	const offOut = widget.render({
		caps: data.caps,
		stats: { total: 0, allowed: 0, rewritten: 0, blocked: 0, logqueries: 'off' }
	});
	assert.match(offOut.cards[0].node().textContent, /-\|Query logging off/);
	assert.match(offOut.cards[1].node().textContent, /-\|Query logging off/);

	// 3. Legacy fallback without widgets.js / charts.js returns retained DOM element
	const legacyEnv = createMockDom();
	const legacyModel = loadLuciModule(path.join(RES, 'adblock-dashboard', 'model.js'), legacyEnv);
	const legacyReq = {
		fs: { list: () => Promise.resolve([]) },
		rpc: { declare: () => () => Promise.resolve(statsPayload) },
		poll: { add: () => {}, remove: () => {} },
		'adblock-dashboard.model': legacyModel
	};
	const legacyDash = loadLuciModule(path.join(RES, 'adblock-dashboard', 'dashboard.js'), legacyEnv, { requires: legacyReq });
	const legacyWidget = loadLuciModule(path.join(RES, 'view', 'dashboard', 'include', '35_adblock.js'), legacyEnv, {
		requires: Object.assign({ 'adblock-dashboard.dashboard': legacyDash }, legacyReq)
	});
	const legData = await legacyWidget.load();
	const legEl0 = legacyWidget.render(legData);
	assert.ok(legEl0.classList.contains('abfd-root'));
	assert.equal(legacyEnv.head.querySelectorAll('link').length, 0);
	assert.equal(legEl0.querySelectorAll('.abfd-kpi').length, 2);
	const legEl1 = legacyWidget.render(legData);
	assert.equal(legEl1, legEl0, 'legacy fallback retains DOM element across polls');
});

test('adblock-fast-with-dashboard wrapper compiles upstream overview without View.__init__, handles [statusNode, mapNode] array, persists tab across reloads, and pauses polling when hidden', async () => {
	function makeLuciViewBase() {
		function BaseView() {}
		BaseView.prototype.handleSave = function() { return Promise.resolve('saved'); };
		BaseView.extend = function(props) {
			function Sub() {}
			Sub.prototype = Object.create(this.prototype);
			Sub.prototype.constructor = Sub;
			for (const [k, v] of Object.entries(props || {})) Sub.prototype[k] = v;
			Sub.extend = BaseView.extend;
			return Sub;
		};
		return BaseView;
	}

	function makeUpstreamSource(enabled) {
		return `// Upstream overview.js mock
"use strict";
"require view";
"require adblock-fast.status as adb";
/* globals adb */

var pkg = adb.pkg;

return view.extend({
	load: function() {
		return Promise.resolve([{ "adblock-fast": { enabled: ${enabled ? 'true' : 'false'} } }]);
	},
	render: function(data) {
		var status = document.createElement("div");
		status.setAttribute("class", "adbf-status");
		if (!data[0][pkg.Name].enabled) {
			var root = document.createElement("div");
			var disabledBox = document.createElement("div");
			disabledBox.setAttribute("class", "cbi-map");
			disabledBox.textContent = "Service is disabled.";
			root.appendChild(status);
			root.appendChild(disabledBox);
			return Promise.resolve(root);
		}

		var cbiMap = document.createElement("div");
		cbiMap.setAttribute("class", "cbi-map");
		this._map = cbiMap;
		var s1 = document.createElement("div");
		s1.setAttribute("class", "cbi-section");
		var node = document.createElement("div");
		node.setAttribute("class", "cbi-section-node");
		var tabmenu = document.createElement("ul");
		tabmenu.setAttribute("class", "cbi-tabmenu");
		var group = document.createElement("div");

		var defs = [
			["tab_basic", "Basic Configuration", true],
			["tab_advanced", "Advanced Configuration", false],
			["tab_log", "DNS Query Log", false]
		];
		defs.forEach(function(def) {
			var id = def[0], label = def[1], active = def[2];
			var li = document.createElement("li");
			li.setAttribute("class", active ? "cbi-tab" : "cbi-tab-disabled");
			li.setAttribute("data-tab", id);
			var a = document.createElement("a");
			a.setAttribute("href", "#");
			a.textContent = label;
			a.addEventListener("click", function(ev) {
				if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
				if (!li.classList.contains("cbi-tab-disabled")) return;
				adb.tabClicks.push(id);
				var all = tabmenu.querySelectorAll("li");
				for (var i = 0; i < all.length; i++) {
					all[i].classList.remove("cbi-tab");
					all[i].classList.add("cbi-tab-disabled");
				}
				li.classList.remove("cbi-tab-disabled");
				li.classList.add("cbi-tab");
				for (var j = 0; j < group.children.length; j++) {
					var p = group.children[j];
					p.setAttribute("data-tab-active", p.getAttribute("data-tab") === id ? "true" : "false");
				}
			});
			li.appendChild(a);
			tabmenu.appendChild(li);

			var pane = document.createElement("div");
			pane.setAttribute("data-tab", id);
			pane.setAttribute("data-tab-title", label);
			pane.setAttribute("data-tab-active", active ? "true" : "false");
			group.appendChild(pane);
		});

		node.appendChild(tabmenu);
		node.appendChild(group);
		s1.appendChild(node);
		cbiMap.appendChild(s1);
		var s2 = document.createElement("div");
		s2.setAttribute("class", "cbi-section");
		cbiMap.appendChild(s2);
		// Real upstream overview.js returns [statusNode, mapNode] array!
		return Promise.resolve([status, cbiMap]);
	},
	collectSchedule: function(map) {
		return map === this._map ? { ok: true } : { ok: false };
	},
	handleSaveApply: function(ev) {
		var self = this;
		return this.handleSave(ev).then(function(res) {
			return { saved: res, schedule: self.collectSchedule(self._map) };
		});
	}
});
`;
	}

	function makeDashMod(env, stats) {
		const dashPolls = [];
		const model = loadLuciModule(path.join(RES, 'adblock-dashboard', 'model.js'), env);
		const queryPayload = {
			summary: { total: 10, allowed: 7, blocked: 3, rewritten: 0, allowlisted: 0 },
			top: { queries: [], blocked: [], rewritten: [], clients: [] },
			devices: [],
			tags: [],
			allowlist: [],
			meta: { installed: true, enabled: true, dns: 'dnsmasq.servers', logqueries: 'extra', source: 'collector', log_size: 131072, log_ok: true, truncated: false, updated_at: 1700000000, total_filtered: 0, page: 1, page_size: 50, total_pages: 1 },
			rows: []
		};
		const requires = {
			rpc: {
				declare: (spec) => () => {
					if (spec.method === 'query') {
						stats.queryCalls++;
						return Promise.resolve(queryPayload);
					}
					if (spec.method === 'tags') return Promise.resolve({ devices: [] });
					return Promise.resolve({});
				}
			},
			poll: {
				add: (fn) => dashPolls.push({ fn, active: true }),
				remove: (fn) => dashPolls.forEach((p) => { if (p.fn === fn) p.active = false; })
			},
			'adblock-dashboard.model': model
		};
		return {
			dashMod: loadLuciModule(path.join(RES, 'adblock-dashboard', 'dashboard.js'), env, { requires }),
			dashPolls
		};
	}

	function instantiateWrapper(env, { enabled, dashMod, requireHook }) {
		const viewBase = makeLuciViewBase();
		const adb = { pkg: { Name: 'adblock-fast' }, tabClicks: [] };
		const source = makeUpstreamSource(enabled);
		const requestCalls = [];
		const Sub = loadLuciModule(path.join(RES, 'view', 'services', 'adblock-fast-with-dashboard.js'), env, {
			L: {
				env: { base_url: '/luci-static/resources', resource: '/luci-static/resources', resource_version: 'test1' },
				resource: (p) => '/luci-static/resources/' + p,
				url: (...parts) => '/cgi-bin/luci/' + parts.join('/'),
				require: (name) => {
					if (requireHook) requireHook(name);
					if (name === 'view.adblock-fast.overview') throw new Error('Must never L.require view.adblock-fast.overview');
					if (name === 'view') return Promise.resolve(viewBase);
					if (name === 'adblock-fast.status') return Promise.resolve(adb);
					if (name === 'adblock-dashboard.dashboard') {
						return dashMod ? Promise.resolve(dashMod) : Promise.reject(new Error('module unavailable'));
					}
					return Promise.reject(new Error('Unexpected require: ' + name));
				}
			},
			requires: {
				view: viewBase,
				request: {
					get: (url) => {
						requestCalls.push(url);
						return Promise.resolve({ ok: true, status: 200, url, text: () => source });
					}
				}
			}
		});
		return { instance: new Sub(), adb, requestCalls };
	}

	function mountArrayInto(parent, nodes) {
		const list = Array.isArray(nodes) ? nodes : [nodes];
		for (const n of list) parent.appendChild(n);
	}

	// 1. Disabled service: never calls L.require('adblock-dashboard.dashboard') or fetchInitial, leaves disabled DOM untouched.
	{
		const env = createMockDom();
		const required = [];
		const { instance } = instantiateWrapper(env, { enabled: false, dashMod: null, requireHook: (n) => required.push(n) });
		const loaded = await instance.load();
		assert.equal(required.includes('adblock-dashboard.dashboard'), false);
		assert.equal(loaded.dashAvailable, false);
		const out = await instance.render(loaded);
		assert.equal(Array.isArray(out), false);
		assert.equal(out.querySelector('.cbi-tabmenu'), null);
		assert.equal(out.querySelector('.abfd-embed-wrap'), null);
		assert.match(out.textContent, /Service is disabled\./);
	}

	// 2. Enabled service: handles [statusNode, mapNode] array, prepends active Dashboard tab, forwards handleSaveApply, pauses polling when hidden.
	{
		const env = createMockDom();
		const stats = { queryCalls: 0 };
		const { dashMod, dashPolls } = makeDashMod(env, stats);
		const { instance, requestCalls } = instantiateWrapper(env, { enabled: true, dashMod });

		const loaded = await instance.load();
		assert.deepEqual(requestCalls, ['/luci-static/resources/view/adblock-fast/overview.js?v=test1']);
		assert.equal(loaded.dashAvailable, true);
		assert.equal(stats.queryCalls, 0, 'never blocks AdBlock Fast View.load() on dashboard fetchInitial()');

		const viewEl = env.document.createElement('div');
		viewEl.setAttribute('id', 'view');
		const out = await instance.render(loaded);
		assert.ok(Array.isArray(out), 'upstream enabled render returns [statusNode, mapNode] array');
		assert.equal(out.length, 4, 'returns [statusNode, mapNode, embedWrap, styleEl]');
		mountArrayInto(viewEl, out);
		const pageActions = env.document.createElement('div');
		pageActions.setAttribute('class', 'cbi-page-actions');
		viewEl.appendChild(pageActions);
		env.maincontent.appendChild(viewEl);
		env.flushRaf();
		await new Promise((r) => setImmediate(r));
		assert.equal(stats.queryCalls, 1, 'fetches dashboard asynchronously after render()');

		// Verify handleSaveApply and collectSchedule from compiled upstream prototype work with this._map.
		const saveRes = await instance.handleSaveApply({});
		assert.deepEqual(JSON.parse(JSON.stringify(saveRes)), { saved: 'saved', schedule: { ok: true } });

		const cbiMap = out[1];
		const tabmenu = cbiMap.querySelector('.cbi-tabmenu');
		const tabLis = tabmenu.querySelectorAll('li');
		assert.deepEqual(tabLis.map((li) => li.textContent), ['Dashboard', 'Basic Configuration', 'Advanced Configuration', 'DNS Query Log']);
		assert.equal(tabLis[0].classList.contains('cbi-tab'), true);
		assert.equal(tabLis[1].classList.contains('cbi-tab-disabled'), true);
		assert.equal(cbiMap.classList.contains('abfd-dash-active'), true);
		assert.equal(pageActions.classList.contains('abfd-page-actions-hidden'), true);
		assert.equal(env.head.querySelectorAll('style').length, 0, 'keeps scoped embed style inside #view');
		assert.equal(cbiMap.querySelector('.abfd-embed-wrap'), null, 'mounts dashboard outside .cbi-map');
		const embedWrap = out[2];
		assert.ok(embedWrap.classList.contains('abfd-embed-wrap') && embedWrap.hidden === false);
		assert.ok(embedWrap.querySelector('.abfd-root'));

		// Poll runs while Dashboard is active.
		await dashPolls[0].fn();
		assert.equal(stats.queryCalls, 2);

		// Switch to DNS Query Log: hides dashboard, restores footer, skips polling, persists tab.
		tabLis[3].querySelector('a').click();
		assert.equal(cbiMap.classList.contains('abfd-dash-active'), false);
		assert.equal(pageActions.classList.contains('abfd-page-actions-hidden'), false);
		assert.equal(embedWrap.hidden, true);
		assert.equal(env.window.sessionStorage.getItem('abfd:adblock-fast:active-tab'), 'tab_log');
		await dashPolls[0].fn();
		assert.equal(stats.queryCalls, 2, 'skips background poll while another tab is active');

		// Switch back to Dashboard: restores active state, reloads once, resumes polling.
		tabLis[0].querySelector('a').click();
		await Promise.resolve();
		assert.equal(cbiMap.classList.contains('abfd-dash-active'), true);
		assert.equal(pageActions.classList.contains('abfd-page-actions-hidden'), true);
		assert.equal(embedWrap.hidden, false);
		assert.equal(env.window.sessionStorage.getItem('abfd:adblock-fast:active-tab'), 'tab_abfd_dashboard');
		assert.equal(stats.queryCalls, 3);
		await dashPolls[0].fn();
		assert.equal(stats.queryCalls, 4);

		// 3. Reload after Save & Apply with saved tab = tab_log: skips preload, restores tab_log, lazy-loads on click.
		env.window.sessionStorage.setItem('abfd:adblock-fast:active-tab', 'tab_log');
		const stats2 = { queryCalls: 0 };
		const dash2 = makeDashMod(env, stats2);
		const wrap2 = instantiateWrapper(env, { enabled: true, dashMod: dash2.dashMod });
		const loaded2 = await wrap2.instance.load();
		assert.equal(stats2.queryCalls, 0, 'skips fetchInitial when restoring an upstream tab');
		const out2 = await wrap2.instance.render(loaded2);
		assert.deepEqual(wrap2.adb.tabClicks, ['tab_log']);
		assert.equal(out2[1].classList.contains('abfd-dash-active'), false);
		assert.equal(out2[2].hidden, true);
		out2[1].querySelector('.cbi-tabmenu').querySelectorAll('li')[0].querySelector('a').click();
		await new Promise((r) => setImmediate(r));
		assert.equal(stats2.queryCalls, 1, 'lazy-loads dashboard on first click to Dashboard tab');
		assert.ok(out2[2].querySelector('.abfd-root'));
	}

	// 4. Graceful fallback when adblock-dashboard module cannot be loaded.
	{
		const env = createMockDom();
		const { instance } = instantiateWrapper(env, { enabled: true, dashMod: null });
		const loaded = await instance.load();
		assert.equal(loaded.dashAvailable, false);
		const out = await instance.render(loaded);
		assert.equal(out.length, 2, 'returns unmodified [statusNode, mapNode]');
		assert.deepEqual(out[1].querySelector('.cbi-tabmenu').querySelectorAll('li').map((li) => li.textContent), ['Basic Configuration', 'Advanced Configuration', 'DNS Query Log']);
	}
});

test('collector UI labels both windows explicitly and explains 0 buffered rows with session counts', async () => {
	const env = createMockDom();
	const model = loadLuciModule(path.join(RES, 'adblock-dashboard', 'model.js'), env);
	const deviceId = 'fd68:83c6:15ac:0:364a:38df:238f:cf9c';
	const makePayload = (totalFiltered = 0, rows = []) => ({
		summary: { total: 545727, allowed: 283810, blocked: 225474, rewritten: 36443, allowlisted: 25 },
		top: {
			queries: [{ domain: 'old.example.com', count: 12000, allowlisted: false }],
			blocked: [{ domain: 'old.example.com', count: 9000, allowlisted: false }],
			rewritten: [],
			clients: [{ id: deviceId, name: deviceId, ip: deviceId, source: 'ip', tags: [], total: 114297, blocked: 94405 }]
		},
		devices: [{ id: deviceId, name: deviceId, ip: deviceId, source: 'ip', tags: [], total: 114297, blocked: 94405 }],
		tags: [],
		allowlist: [],
		meta: {
			installed: true, enabled: true, dns: 'dnsmasq.servers', logqueries: 'extra',
			source: 'collector', rows_buffered: 10000, max_rows: 10000,
			log_size: 131072, log_ok: true, truncated: true, updated_at: 1700000000,
			total_filtered: totalFiltered, page: 1, page_size: 50, total_pages: Math.max(1, Math.ceil(totalFiltered / 50))
		},
		rows
	});

	const requires = {
		rpc: { declare: (spec) => () => Promise.resolve(spec.method === 'tags' ? { devices: [] } : makePayload(0, [])) },
		poll: { add: () => {}, remove: () => {} },
		'adblock-dashboard.model': model
	};
	const dash = loadLuciModule(path.join(RES, 'adblock-dashboard', 'dashboard.js'), env, { requires });
	const ctrl = dash.createController({
		tagData: { devices: [] },
		queryData: makePayload(10000, [{
			ts: '10:52:14', device: 'TV', device_id: 'aa:bb:cc:dd:ee:01', auto_name: 'TV',
			ip: '192.168.1.20', mac: 'aa:bb:cc:dd:ee:01', source: 'static', tags: [],
			domain: 'example.com', qtype: 'A', response: '1.2.3.4', origin: 'upstream', status: 'allowed', allowlisted: false
		}])
	}, { usePoll: false });

	assert.equal(ctrl.root.querySelector('.abfd-kpi-total').querySelector('.abfd-kpi-sub').textContent, 'Full session · table keeps latest 10,000 / 10,000');
	assert.equal(ctrl.root.querySelectorAll('.abfd-meta-pill').filter((p) => p.textContent === 'Full session').length, 2);
	assert.ok(ctrl.root.querySelectorAll('.abfd-meta-pill').some((p) => p.textContent === 'Latest 10,000 / 10,000 rows'));
	assert.match(ctrl.root.querySelector('.abfd-pagination').textContent, /Showing 1–50 of 10,000 queries \(in latest 10,000 buffered\)/);

	const flush = () => new Promise((r) => setImmediate(r));

	// Turn off Hide PTR / localhost and click the top device -> 0 rows with explicit session count explanation.
	const hideBtn = ctrl.root.querySelectorAll('.abfd-chip').find((b) => b.textContent === 'Hide PTR / localhost');
	hideBtn.click();
	await flush();
	let allRankRows = ctrl.root.querySelectorAll('.abfd-rank-row');
	assert.equal(allRankRows.length, 2);
	allRankRows[1].click();
	await flush();
	assert.equal(
		ctrl.root.querySelector('tbody').querySelector('span').textContent,
		`${deviceId} has 114,297 queries in session; 0 in the latest 10,000 buffered rows.`
	);
	assert.equal(ctrl.root.querySelector('tbody').querySelector('button').textContent, 'Search full RAM log');
	assert.match(ctrl.root.querySelector('.abfd-pagination').textContent, /Showing 0 queries \(in latest 10,000 buffered\)/);

	// With an extra filter active (Hide PTR / localhost), wording qualifies "matching current filters".
	hideBtn.click();
	await flush();
	assert.equal(
		ctrl.root.querySelector('tbody').querySelector('span').textContent,
		`${deviceId} has 114,297 queries in session; 0 matching current filters in the latest 10,000 buffered rows.`
	);

	// Domain filter empty message shows session count from Top Queries.
	ctrl.root.querySelectorAll('.abfd-chip').find((b) => b.textContent === 'Clear all').click();
	await flush();
	allRankRows = ctrl.root.querySelectorAll('.abfd-rank-row');
	allRankRows[0].click();
	await flush();
	assert.equal(
		ctrl.root.querySelector('tbody').querySelector('span').textContent,
		'old.example.com has 12,000 queries in session; 0 in the latest 10,000 buffered rows.'
	);

	// Status filter empty message shows session count from summary.
	ctrl.root.querySelectorAll('.abfd-chip').find((b) => b.textContent === 'Clear all').click();
	await flush();
	ctrl.root.querySelector('.abfd-kpi-blocked').click();
	await flush();
	assert.equal(
		ctrl.root.querySelector('tbody').querySelector('span').textContent,
		'225,474 blocked queries in session; 0 matching in the latest 10,000 buffered rows.'
	);
});

function extractUcodeFn(src, fnName) {
	const start = src.indexOf(`function ${fnName}(`);
	assert.ok(start >= 0, `expected function ${fnName}`);
	let i = src.indexOf('{', start);
	assert.ok(i >= 0, `expected body for ${fnName}`);
	let depth = 0;
	for (; i < src.length; i++) {
		if (src[i] === '{') depth++;
		else if (src[i] === '}') {
			depth--;
			if (depth === 0) return src.slice(start, i + 1);
		}
	}
	throw new Error(`Unclosed function ${fnName}`);
}

function ucodeToJs(code) {
	return code
		.replace(/\bfor\s*\(\s*let\s+([A-Za-z0-9_]+)\s*,\s*([A-Za-z0-9_]+)\s+in\s+([^)]+)\)/g, 'for (const [$1, $2] of Object.entries($3))')
		.replace(/\bfor\s*\(\s*let\s+([A-Za-z0-9_]+)\s+in\s+([^)]+)\)/g, 'for (const $1 of ($2))');
}

function makeUcodeRuntime(extra = {}) {
	return Object.assign({
		length: (v) => (Array.isArray(v) || typeof v === 'string') ? v.length : (v && typeof v === 'object' ? Object.keys(v).length : 0),
		lc: (s) => String(s || '').toLowerCase(),
		trim: (s) => String(s || '').trim(),
		index: (s, sub) => String(s || '').indexOf(sub),
		substr: (s, start, len) => len === undefined ? String(s || '').slice(start) : String(s || '').slice(start, start + len),
		split: (s, sep) => String(s || '').split(sep),
		join: (sep, arr) => arr.join(sep),
		replace: (s, re, rep) => String(s || '').replace(re, rep),
		match: (s, re) => String(s || '').match(re),
		push: (arr, v) => arr.push(v),
		slice: (arr, start, end) => arr.slice(start, end),
		sort: (arr, cmp) => arr.sort(cmp),
		hex: (s) => parseInt(s, 16),
		sprintf: (fmt, v) => fmt === '%x' ? Number(v).toString(16) : (fmt === '%J' ? JSON.stringify(v) : String(v)),
		exists: (obj, k) => Object.prototype.hasOwnProperty.call(obj, k),
		type: (v) => Array.isArray(v) ? 'array' : (v === null ? 'null' : (typeof v === 'number' ? 'int' : typeof v)),
		time: () => 1700000100,
		json: (s) => JSON.parse(s),
		unlink: () => {},
		mkdir: () => {},
		writefile: () => 1,
		rename: () => {},
		readfile: () => '',
		sweep_pending: () => {}
	}, extra);
}

test('collector retains full-session counters across ring eviction, refreshes row flags without clobbering summary, and uses checkpoint v3', () => {
	const collectorSrc = fs.readFileSync(path.join(PKG, 'usr', 'libexec', 'adblock-dashboard-collector'), 'utf8');
	const fnNames = [
		'norm_ip', 'canon_ip', 'matches_allowlist', 'is_allowlisted',
		'prune_counter_map', 'refresh_row_allowlisted', 'record_event',
		'collect_rows_ordered', 'save_checkpoint', 'load_checkpoint', 'build_top'
	];
	const body = fnNames.map((n) => ucodeToJs(extractUcodeFn(collectorSrc, n))).join('\n');

	const files = new Map();
	const sandbox = makeUcodeRuntime({
		CHECKPOINT_VER: 3,
		CHECKPOINT_PATH: '/tmp/run/adblock-dashboard/checkpoint.json',
		CHECKPOINT_TMP: '/tmp/run/adblock-dashboard/checkpoint.json.tmp',
		RUN_DIR: '/tmp/run/adblock-dashboard',
		MAX_TOP: 10,
		MAX_CLIENTS_OUT: 256,
		MAX_DOMAINS_HIGH: 6000,
		MAX_DOMAINS_LOW: 4000,
		MAX_CLIENTS_HIGH: 1024,
		MAX_CLIENTS_LOW: 512,
		MAX_ANSWERS: 3,
		RE_IPV4: /^[0-9]{1,3}(\.[0-9]{1,3}){3}$/,
		RE_IPV6: /^[0-9a-fA-F:]+$/,
		RE_ZONE: /%[^%]+$/,
		max_rows: 20,
		local_cfg: { allowlist: ['safe.example.com'] },
		allow_memo: {},
		canon_ip_memo: {},
		summary: { total: 0, allowed: 0, blocked: 0, rewritten: 0, allowlisted: 0 },
		dom_map: {}, blk_map: {}, rew_map: {}, cli_map: {},
		rows: [], row_head: 0, row_count: 0, seq: 0, updated_at: 0, detected_extra: true,
		mkdir: () => {},
		writefile: (p, data) => { files.set(p, data); return data.length; },
		rename: (a, b) => { files.set(b, files.get(a)); files.delete(a); },
		readfile: (p) => files.get(p) || '',
		unlink: (p) => { files.delete(p); }
	});

	const api = vm.runInNewContext(
		body + '\n;({ record_event, refresh_row_allowlisted, collect_rows_ordered, save_checkpoint, load_checkpoint, build_top, getState: () => ({ max_rows, summary, dom_map, blk_map, rew_map, cli_map, row_count, row_head, rows }), setAllowlist: (list) => { local_cfg = { allowlist: list }; allow_memo = {}; }, setMaxRows: (n) => { max_rows = n; } });',
		sandbox
	);

	// Burst an early IPv6 device (15 blocked queries), then push 120 newer queries to evict it from rows.
	for (let i = 0; i < 15; i++) {
		api.record_event({
			seq: i + 1, ts: '10:00:00',
			ip: i % 2 === 0 ? 'fd68:83c6:15ac:0:364a:38df:238f:cf9c' : 'FD68:83C6:15AC::364A:38DF:238F:CF9C',
			domain: 'old-ads.example.com', qtype: 'A', answers: ['0.0.0.0'], origin: 'addnhosts',
			status: 'blocked'
		});
	}
	const statuses = ['allowed', 'blocked', 'rewritten'];
	for (let i = 0; i < 120; i++) {
		const domain = i % 5 === 0 ? 'safe.example.com' : `d${i % 7}.example.com`;
		api.record_event({
			seq: 16 + i, ts: '10:05:00',
			ip: i % 3 === 0 ? '192.168.1.10' : (i % 3 === 1 ? 'fd68::1' : 'FD68:0::0001'),
			domain, qtype: 'A', answers: ['1.2.3.4'], origin: 'upstream',
			status: statuses[i % 3]
		});
	}

	const st = api.getState();
	assert.equal(st.summary.total, 135);
	assert.equal(st.summary.blocked, 55);
	assert.equal(st.summary.allowlisted, 24);
	assert.equal(st.row_count, 20);
	assert.equal(api.collect_rows_ordered().some((r) => r.client_ip.toLowerCase().includes('cf9c')), false);
	const top = api.build_top();
	assert.equal(top.clients.some((c) => c.ip.toLowerCase().includes('cf9c') && c.total === 15), true);
	assert.equal(top.blocked.some((d) => d.domain === 'old-ads.example.com' && d.count === 15), true);

	// Allowlist change updates buffered row flags while preserving full-session summary.allowlisted.
	api.setAllowlist(['d0.example.com']);
	api.refresh_row_allowlisted();
	assert.equal(api.getState().summary.allowlisted, 24);
	assert.equal(api.collect_rows_ordered().some((r) => r.domain === 'd0.example.com' && r.allowlisted === true), true);
	assert.equal(api.collect_rows_ordered().some((r) => r.domain === 'safe.example.com' && r.allowlisted === true), false);

	// Checkpoint v3 saves full-session maps and trims rows when max_rows shrinks.
	api.save_checkpoint();
	const cp = JSON.parse(files.get('/tmp/run/adblock-dashboard/checkpoint.json'));
	assert.equal(cp.version, 3);
	assert.equal(cp.summary.total, 135);
	assert.equal(cp.rows.length, 20);

	api.setMaxRows(10);
	assert.equal(api.load_checkpoint(), true);
	assert.equal(api.getState().summary.total, 135);
	assert.equal(api.getState().row_count, 10);

	// Stale v2 single-window checkpoint is rejected and discarded so collector backfills full session.
	files.set('/tmp/run/adblock-dashboard/checkpoint.json', JSON.stringify({ version: 2, rows: [] }));
	assert.equal(api.load_checkpoint(), false);
	assert.equal(files.has('/tmp/run/adblock-dashboard/checkpoint.json'), false);
});

test('collect_device_filter_ips resolves unmapped IPv6 addresses and avoids empty-IP MAC collisions', () => {
	const ucodeSrc = fs.readFileSync(path.join(PKG, 'usr', 'share', 'rpcd', 'ucode', 'luci.adblock_dashboard'), 'utf8');
	const fnNames = ['norm_ip', 'canon_ip', 'norm_mac', 'eui64_mac', 'resolve_device', 'collect_device_filter_ips'];
	const body = fnNames.map((n) => ucodeToJs(extractUcodeFn(ucodeSrc, n))).join('\n');

	const sandbox = makeUcodeRuntime({
		RE_IPV4: /^[0-9]{1,3}(\.[0-9]{1,3}){3}$/,
		RE_IPV6: /^[0-9a-fA-F:]+$/,
		RE_ZONE: /%[^%]+$/,
		RE_MAC_COLON: /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/,
		RE_MAC_DASH: /^[0-9a-f]{2}(-[0-9a-f]{2}){5}$/,
		RE_MAC_DOTS: /^[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}$/,
		RE_MAC_BARE: /^[0-9a-f]{12}$/,
		RE_DASHES: /-/g,
		RE_DOTS: /\./g,
		RE_PAIRS: /../g,
		sticky_ip_mac: {}
	});

	const { collect_device_filter_ips } = vm.runInNewContext(
		body + '\n;({ collect_device_filter_ips });',
		sandbox
	);

	const ctx = {
		ip_map: {
			'192.168.1.20': { ip: '192.168.1.20', name: 'TV', mac: 'aa:bb:cc:dd:ee:01', source: 'static', prio: 10 }
		},
		mac_name: {},
		custom: {
			by_mac: {},
			by_ip: {},
			list: [
				{ id: 'aa:bb:cc:dd:ee:99', mac: 'aa:bb:cc:dd:ee:99', ip: '', label: 'MAC Only A', tags: ['IoT'] },
				{ id: 'aa:bb:cc:dd:ee:88', mac: 'aa:bb:cc:dd:ee:88', ip: '192.168.1.50', label: 'Tagged B', tags: ['Kids'] }
			]
		}
	};

	// Unmapped IPv6 address (absent from ip_map and custom.list) must still return its canonical IP.
	assert.deepEqual(
		Array.from(collect_device_filter_ips(ctx, 'fd68:83c6:15ac:0:364a:38df:238f:cf9c', '')),
		['fd68:83c6:15ac:0:364a:38df:238f:cf9c']
	);
	assert.deepEqual(
		Array.from(collect_device_filter_ips(ctx, 'FD68:83C6:15AC::364A:38DF:238F:CF9C', '')),
		['fd68:83c6:15ac:0:364a:38df:238f:cf9c']
	);
	// Tag filter still excludes an untagged unmapped IP.
	assert.deepEqual(
		Array.from(collect_device_filter_ips(ctx, 'fd68:83c6:15ac:0:364a:38df:238f:cf9c', 'Kids')),
		[]
	);
	// MAC-keyed device with empty rec.ip must not falsely match another MAC lookup or leak as an IP.
	assert.deepEqual(
		Array.from(collect_device_filter_ips(ctx, 'aa:bb:cc:dd:ee:01', '')),
		['192.168.1.20']
	);
	assert.deepEqual(
		Array.from(collect_device_filter_ips(ctx, 'aa:bb:cc:dd:ee:99', '')),
		[]
	);
});

test('on-demand full RAM log search pauses polling, paginates, exits cleanly, and discards stale responses', async () => {
	const env = createMockDom();
	const model = loadLuciModule(path.join(RES, 'adblock-dashboard', 'model.js'), env);
	const flush = () => new Promise((r) => setImmediate(r));
	const deviceId = 'fd68:83c6:15ac:0:fd29:6e55:f498:251b';
	const liveRow = {
		ts: '20:11:13', device: 'Phone', device_id: 'aa:bb:cc:dd:ee:01', auto_name: 'Phone',
		ip: '192.168.1.147', mac: 'aa:bb:cc:dd:ee:01', source: 'static', tags: [],
		domain: 'live.example.com', qtype: 'A', response: '1.2.3.4', origin: 'upstream', status: 'allowed', allowlisted: false
	};
	const makeLivePayload = (totalFiltered, rows) => ({
		summary: { total: 50000, allowed: 30000, blocked: 15000, rewritten: 5000, allowlisted: 0 },
		top: {
			queries: [{ domain: 'old.example.com', count: 1200, allowlisted: false }],
			blocked: [],
			rewritten: [],
			clients: [{ id: deviceId, name: deviceId, ip: deviceId, source: 'ip', tags: [], total: 5000, blocked: 2000 }]
		},
		devices: [{ id: deviceId, name: deviceId, ip: deviceId, source: 'ip', tags: [], total: 5000, blocked: 2000 }],
		tags: [],
		allowlist: [],
		meta: {
			installed: true, enabled: true, dns: 'dnsmasq.servers', logqueries: 'extra',
			source: 'collector', rows_buffered: 10000, max_rows: 10000,
			log_size: 131072, log_ok: true, truncated: true, updated_at: 1700000000,
			total_filtered: totalFiltered, page: 1, page_size: 50, total_pages: Math.max(1, Math.ceil(totalFiltered / 50))
		},
		rows
	});

	let pollCallback = null;
	let queryCalls = 0;
	const ramCalls = [];
	const deferredRam = [];
	let holdRam = false;

	const requires = {
		rpc: {
			declare: (spec) => (...args) => {
				if (spec.method === 'tags') return Promise.resolve({ devices: [] });
				if (spec.method === 'query') {
					queryCalls++;
					return Promise.resolve(makeLivePayload(0, []));
				}
				if (spec.method === 'search_ram_log') {
					ramCalls.push(args);
					if (holdRam) {
						return new Promise((resolve) => deferredRam.push(resolve));
					}
					const page = args[0] || 1;
					const force = Boolean(args[9]);
					const rowDomain = page === 2 ? 'older-p2.example.com' : (force ? 'rescanned.example.com' : 'older-p1.example.com');
					return Promise.resolve({
						meta: {
							log_ok: true, logqueries: 'extra', log_size: 131072,
							scope: 'full_ram', capped: true, max_results: 1000,
							updated_at: 1700000100, total_filtered: 100, page, page_size: 50, total_pages: 2
						},
						rows: [{
							ts: '18:00:00', device: deviceId, device_id: deviceId, auto_name: '',
							ip: deviceId, mac: '', source: 'ip', tags: [],
							domain: rowDomain, qtype: 'A', response: '0.0.0.0', origin: 'addnhosts', status: 'blocked', allowlisted: false
						}]
					});
				}
				return Promise.resolve({});
			}
		},
		poll: { add: (fn) => { pollCallback = fn; }, remove: () => {} },
		'adblock-dashboard.model': model
	};

	const dash = loadLuciModule(path.join(RES, 'adblock-dashboard', 'dashboard.js'), env, { requires });
	const ctrl = dash.createController({
		tagData: { devices: [] },
		queryData: makeLivePayload(10000, [liveRow])
	}, { usePoll: true });

	const buttons = () => ctrl.root.querySelectorAll('button');
	const headerRamBtn = () => buttons().find((b) => b.textContent === 'Search full RAM log' || b.textContent === 'Re-scan RAM log' || b.textContent === 'Searching…');
	const backBtn = () => buttons().find((b) => b.textContent === 'Back to live');

	// Header button stays hidden until a filter is active.
	assert.ok(headerRamBtn().classList.contains('hidden'));
	assert.ok(backBtn().classList.contains('hidden'));
	assert.equal(ramCalls.length, 0);

	// Activate device filter -> 0 buffered rows, both inline and header RAM search buttons appear.
	ctrl.root.querySelectorAll('.abfd-rank-row')[1].click();
	await flush();
	assert.equal(queryCalls, 1);
	assert.equal(headerRamBtn().classList.contains('hidden'), false);
	assert.equal(ctrl.root.querySelector('tbody').querySelector('button').textContent, 'Search full RAM log');
	assert.equal(ramCalls.length, 0, 'never scans full RAM log automatically');

	// Start RAM search while holding the response to verify loading state and paused polling.
	holdRam = true;
	ctrl.root.querySelector('tbody').querySelector('button').click();
	assert.ok(ctrl.root.querySelectorAll('.abfd-meta-pill').some((p) => p.textContent === 'Searching full RAM log…'));
	await pollCallback();
	assert.equal(queryCalls, 1, 'pollFn must skip polling while ramLoading is true');

	// Resolve page 1.
	holdRam = false;
	deferredRam.shift()({
		meta: {
			log_ok: true, logqueries: 'extra', log_size: 131072,
			scope: 'full_ram', capped: true, max_results: 1000,
			updated_at: 1700000100, total_filtered: 100, page: 1, page_size: 50, total_pages: 2
		},
		rows: [{
			ts: '18:00:00', device: deviceId, device_id: deviceId, auto_name: '',
			ip: deviceId, mac: '', source: 'ip', tags: [],
			domain: 'older-p1.example.com', qtype: 'A', response: '0.0.0.0', origin: 'addnhosts', status: 'blocked', allowlisted: false
		}]
	});
	await flush();
	assert.equal(ramCalls.length, 1);
	assert.equal(ramCalls[0][0], 1);
	assert.equal(ramCalls[0][4], deviceId);
	assert.equal(ramCalls[0][9], false);
	assert.ok(ctrl.root.querySelectorAll('.abfd-meta-pill').some((p) => p.textContent === 'Full RAM log (paused)'));
	assert.equal(backBtn().classList.contains('hidden'), false);
	assert.match(ctrl.root.querySelector('tbody').textContent, /older-p1\.example\.com/);
	assert.match(ctrl.root.querySelector('.abfd-pagination').textContent, /Showing 1–50 of 100 queries \(full RAM log · newest 1,000 max · live refresh paused\)/);

	// Polling stays paused while viewing RAM results.
	await pollCallback();
	assert.equal(queryCalls, 1, 'pollFn must skip polling while ramMode is true');

	// Paginate within RAM mode -> calls search_ram_log page 2, force=false.
	buttons().find((b) => b.textContent === 'Next ›').click();
	await flush();
	assert.equal(ramCalls.length, 2);
	assert.equal(ramCalls[1][0], 2);
	assert.equal(ramCalls[1][9], false);
	assert.match(ctrl.root.querySelector('tbody').textContent, /older-p2\.example\.com/);

	// Re-scan RAM log -> calls search_ram_log page 1, force=true.
	headerRamBtn().click();
	await flush();
	assert.equal(ramCalls.length, 3);
	assert.equal(ramCalls[2][0], 1);
	assert.equal(ramCalls[2][9], true);
	assert.match(ctrl.root.querySelector('tbody').textContent, /rescanned\.example\.com/);

	// Stale in-flight RAM response is discarded after Back to live.
	holdRam = true;
	headerRamBtn().click();
	await flush();
	assert.equal(deferredRam.length, 1);
	backBtn().click();
	assert.equal(queryCalls, 1, 'Back to live restores live view without an extra RPC');
	assert.equal(ctrl.getState().ramMode, false);
	assert.equal(backBtn().classList.contains('hidden'), true);
	deferredRam.shift()({
		meta: { log_ok: true, scope: 'full_ram', capped: false, max_results: 1000, updated_at: 1700000200, total_filtered: 1, page: 1, page_size: 50, total_pages: 1 },
		rows: [{ ts: '17:00:00', device: deviceId, device_id: deviceId, ip: deviceId, source: 'ip', tags: [], domain: 'stale.example.com', qtype: 'A', response: '1.1.1.1', origin: 'upstream', status: 'allowed', allowlisted: false }]
	});
	await flush();
	assert.equal(ctrl.getState().ramMode, false);
	assert.equal(/stale\.example\.com/.test(ctrl.root.querySelector('tbody').textContent), false);

	// Stale in-flight RAM response is also discarded when reload() runs for a filter change.
	headerRamBtn().click();
	await flush();
	assert.equal(deferredRam.length, 1);
	assert.equal(ctrl.getState().ramMode, true);
	ctrl.reload();
	await flush();
	assert.equal(queryCalls, 2);
	assert.equal(ctrl.getState().ramMode, false);
	deferredRam.shift()({
		meta: { log_ok: true, scope: 'recent_40k', capped: false, max_results: 1000, updated_at: 1700000300, total_filtered: 0, page: 1, page_size: 50, total_pages: 1 },
		rows: []
	});
	await flush();
	assert.equal(ctrl.getState().ramMode, false);

	// recent_40k empty response shows clear guidance.
	holdRam = false;
	const dash2 = loadLuciModule(path.join(RES, 'adblock-dashboard', 'dashboard.js'), env, {
		requires: {
			rpc: {
				declare: (spec) => () => {
					if (spec.method === 'tags') return Promise.resolve({ devices: [] });
					if (spec.method === 'search_ram_log') {
						return Promise.resolve({
							meta: { log_ok: true, scope: 'recent_40k', capped: false, max_results: 1000, updated_at: 1700000400, total_filtered: 0, page: 1, page_size: 50, total_pages: 1 },
							rows: []
						});
					}
					return Promise.resolve(makeLivePayload(0, []));
				}
			},
			poll: { add: () => {}, remove: () => {} },
			'adblock-dashboard.model': model
		}
	});
	const ctrl2 = dash2.createController({ tagData: { devices: [] }, queryData: makeLivePayload(0, []) }, { usePoll: false });
	ctrl2.root.querySelector('tbody').querySelector('button').click();
	await flush();
	assert.ok(ctrl2.root.querySelectorAll('.abfd-meta-pill').some((p) => p.textContent === 'Latest 40k log lines (paused)'));
	assert.match(ctrl2.root.querySelector('tbody').textContent, /latest 40,000 log lines/);
});

test('async RAM search polls running job, displays phase/elapsed, cancels on Back to live, and surfaces worker errors', async () => {
	const env = createMockDom();
	const model = loadLuciModule(path.join(RES, 'adblock-dashboard', 'model.js'), env);
	const flush = () => new Promise((r) => setImmediate(r));
	const makeLivePayload = () => ({
		summary: { total: 50000, allowed: 30000, blocked: 20000, rewritten: 0, allowlisted: 0 },
		top: { queries: [], blocked: [], rewritten: [], clients: [] },
		devices: [],
		tags: [],
		allowlist: [],
		meta: {
			installed: true, enabled: true, dns: 'dnsmasq.servers', logqueries: 'extra',
			source: 'collector', rows_buffered: 10000, max_rows: 10000,
			log_size: 131072, log_ok: true, truncated: true, updated_at: 1700000000,
			total_filtered: 0, page: 1, page_size: 50, total_pages: 1
		},
		rows: []
	});

	const calls = [];
	let step = 0;
	const requires = {
		rpc: {
			declare: (spec) => (...args) => {
				if (spec.method === 'tags') return Promise.resolve({ devices: [] });
				if (spec.method === 'query') return Promise.resolve(makeLivePayload());
				if (spec.method === 'search_ram_log') {
					calls.push(args);
					const cancel = Boolean(args[11]);
					if (cancel) return Promise.resolve({ meta: { state: 'cancelled' }, rows: [] });
					step++;
					if (step === 1) {
						return Promise.resolve({
							meta: { state: 'running', job_id: '1700000001_1', phase: 'scanning', elapsed_s: 0, log_ok: true, log_size: 131072, max_results: 1000, total_filtered: 0, page: 1, page_size: 50, total_pages: 1 },
							rows: []
						});
					}
					if (step === 2) {
						return Promise.resolve({
							meta: { state: 'running', job_id: '1700000001_1', phase: 'parsing', elapsed_s: 2, log_ok: true, log_size: 131072, max_results: 1000, total_filtered: 0, page: 1, page_size: 50, total_pages: 1 },
							rows: []
						});
					}
					if (step === 3) {
						return Promise.resolve({
							meta: { state: 'done', log_ok: true, scope: 'full_ram', capped: false, max_results: 1000, updated_at: 1700000003, total_filtered: 1, page: 1, page_size: 50, total_pages: 1 },
							rows: [{ ts: '18:01:00', device: 'TV', device_id: '192.168.1.20', ip: '192.168.1.20', source: 'ip', tags: [], domain: 'async.example.com', qtype: 'A', response: '0.0.0.0', origin: 'addnhosts', status: 'blocked', allowlisted: false }]
						});
					}
					if (step === 4) {
						return Promise.resolve({
							meta: { state: 'running', job_id: '1700000002_2', phase: 'scanning', elapsed_s: 1, log_ok: true, log_size: 131072, max_results: 1000, total_filtered: 0, page: 1, page_size: 50, total_pages: 1 },
							rows: []
						});
					}
					return Promise.resolve({
						meta: { state: 'error', error: 'RAM search worker exited unexpectedly.', log_ok: false, scope: 'unavailable', capped: false, max_results: 1000, total_filtered: 0, page: 1, page_size: 50, total_pages: 1 },
						rows: []
					});
				}
				return Promise.resolve({});
			}
		},
		poll: { add: () => {}, remove: () => {} },
		'adblock-dashboard.model': model
	};

	const timers = new Map();
	let nextTimerId = 1;
	let clearedTimers = 0;
	const dash = loadLuciModule(path.join(RES, 'adblock-dashboard', 'dashboard.js'), env, {
		requires,
		setTimeout: (fn) => { const id = nextTimerId++; timers.set(id, fn); return id; },
		clearTimeout: (id) => { if (timers.delete(id)) clearedTimers++; }
	});
	const runNextTimer = async () => {
		const first = timers.entries().next();
		assert.equal(first.done, false, 'expected a scheduled RAM poll timer');
		const [id, fn] = first.value;
		timers.delete(id);
		fn();
		await flush();
	};
	const ctrl = dash.createController({ tagData: { devices: [] }, queryData: makeLivePayload() }, { usePoll: false });

	// Start async job -> running (scanning).
	ctrl.root.querySelector('tbody').querySelector('button').click();
	await flush();
	assert.equal(calls.length, 1);
	assert.equal(ctrl.getState().ramJobId, '1700000001_1');
	assert.ok(ctrl.root.querySelectorAll('.abfd-meta-pill').some((p) => p.textContent === 'Searching full RAM log…'));

	// First poll tick -> running (parsing, 2s).
	await runNextTimer();
	assert.equal(calls.length, 2);
	assert.equal(calls[1][10], '1700000001_1');
	assert.equal(calls[1][11], false);
	assert.ok(ctrl.root.querySelectorAll('.abfd-meta-pill').some((p) => p.textContent === 'Parsing matches… (2s)'));

	// Second poll tick -> done.
	await runNextTimer();
	assert.equal(calls.length, 3);
	assert.equal(ctrl.getState().ramJobId, '');
	assert.equal(ctrl.getState().ramLoading, false);
	assert.match(ctrl.root.querySelector('tbody').textContent, /async\.example\.com/);

	// Start a second job, then click Back to live -> clears poll timer and sends cancel=true with job_id.
	const rescanBtn = ctrl.root.querySelectorAll('button').find((b) => b.textContent === 'Re-scan RAM log');
	rescanBtn.click();
	await flush();
	assert.equal(ctrl.getState().ramJobId, '1700000002_2');
	assert.equal(timers.size, 1);
	ctrl.root.querySelectorAll('button').find((b) => b.textContent === 'Back to live').click();
	await flush();
	assert.equal(clearedTimers, 1);
	assert.equal(timers.size, 0);
	assert.equal(ctrl.getState().ramMode, false);
	assert.equal(calls[calls.length - 1][10], '1700000002_2');
	assert.equal(calls[calls.length - 1][11], true);

	// Worker error state surfaces cleanly.
	ctrl.root.querySelector('tbody').querySelector('button').click();
	await flush();
	assert.match(ctrl.root.querySelector('tbody').textContent, /RAM search worker exited unexpectedly\./);
	ctrl.destroy();
});
