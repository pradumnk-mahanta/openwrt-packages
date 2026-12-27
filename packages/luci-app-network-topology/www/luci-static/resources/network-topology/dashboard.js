/*
 * Shared controller, RPC data layer, and UI bindings for LuCI Network Topology
 * (used by Status -> Network Topology and the LuCI Dashboard widget).
 */
'use strict';
'require baseclass';
'require rpc';
'require fs';
'require poll';
'require network-topology.topology as topo';
'require network-topology.brands as brands';

const callBoard = rpc.declare({ object: 'system', method: 'board', expect: { '': {} } });
const callInfo = rpc.declare({ object: 'system', method: 'info', expect: { '': {} } });
const callIfaces = rpc.declare({ object: 'network.interface', method: 'dump', expect: { 'interface': [] } });
const callAllDevices = rpc.declare({ object: 'network.device', method: 'status', expect: { '': {} } });
const callTopoWired = rpc.declare({ object: 'luci.network_topology', method: 'wired', expect: { '': {} }, reject: true, nobatch: true });
const callTopoRoutes = rpc.declare({ object: 'luci.network_topology', method: 'routes', expect: { '': {} }, reject: true, nobatch: true });
const callTopoConfig = rpc.declare({ object: 'luci.network_topology', method: 'config', expect: { '': {} }, reject: true, nobatch: true });
const callTopoSetSettings = rpc.declare({ object: 'luci.network_topology', method: 'set_settings', params: ['single_ap_fallback', 'show_offline'], expect: { '': {} }, reject: true, nobatch: true });
const callTopoSetNode = rpc.declare({ object: 'luci.network_topology', method: 'set_node', params: ['mac', 'role', 'label', 'parent'], expect: { '': {} }, reject: true, nobatch: true });
const callTopoDeleteNode = rpc.declare({ object: 'luci.network_topology', method: 'delete_node', params: ['mac'], expect: { '': {} }, reject: true, nobatch: true });
const callTopoSetPort = rpc.declare({ object: 'luci.network_topology', method: 'set_port', params: ['port', 'role', 'label'], expect: { '': {} }, reject: true, nobatch: true });
const callTopoDeletePort = rpc.declare({ object: 'luci.network_topology', method: 'delete_port', params: ['port'], expect: { '': {} }, reject: true, nobatch: true });
const callLeases = rpc.declare({ object: 'luci-rpc', method: 'getDHCPLeases', expect: { '': {} } });
const callLuciWireless = rpc.declare({ object: 'luci-rpc', method: 'getWirelessDevices', reject: true });
const callWireless = rpc.declare({ object: 'network.wireless', method: 'status', reject: true });
const callHostHints = rpc.declare({ object: 'luci-rpc', method: 'getHostHints', expect: { '': {} } });
const callAssoc = rpc.declare({ object: 'iwinfo', method: 'assoclist', params: ['device'], expect: { results: [] }, reject: true });
const callUciGet = rpc.declare({ object: 'uci', method: 'get', params: ['config'], expect: { values: {} } });

const TYPE_LABEL = {
	phone: 'Phone',
	tablet: 'Tablet',
	laptop: 'Laptop',
	pc: 'Computer',
	tv: 'TV',
	projector: 'Projector',
	speaker: 'Speaker',
	game: 'Game console',
	printer: 'Printer',
	camera: 'Camera',
	nas: 'Storage',
	server: 'Server',
	router: 'Router',
	ap: 'Access point',
	switch: 'Switch',
	iot: 'Smart device'
};
const TYPE_GLYPH = { game: 'gamepad' };
const AVATAR_COLORS = ['blue', 'green', 'orange', 'purple', 'teal', 'indigo', 'pink'];
const PALETTE_VARS = {
	blue: 'var(--nt-blue)',
	green: 'var(--nt-green)',
	orange: 'var(--nt-orange)',
	purple: 'var(--nt-purple)',
	teal: 'var(--nt-teal)',
	indigo: 'var(--nt-accent)',
	pink: 'var(--nt-red)'
};
const TOPO_UNAVAIL_CODES = [3, 4, 6, -32000, -32002];
const TOPO_UNAVAIL_RE = /ubus code [346]\b|error -3200[02]\b|denied|not found/i;

function hashStr(s) {
	let x = 0;
	for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) | 0;
	return Math.abs(x);
}

function safe(fn) {
	if (typeof fn !== 'function') return Promise.resolve(null);
	try { return Promise.resolve(fn()).catch(() => null); }
	catch (e) { return Promise.resolve(null); }
}

function isTopoUnavailable(err) {
	if (!err) return false;
	if (typeof err.code === 'number' && TOPO_UNAVAIL_CODES.indexOf(err.code) >= 0) return true;
	return TOPO_UNAVAIL_RE.test(String(err.message || err.code || err));
}

function callTopo(fn) {
	if (typeof fn !== 'function') return Promise.resolve({ skipped: true });
	try {
		return Promise.resolve(fn()).then(
			(val) => ({ ok: true, val }),
			(err) => ({ ok: false, unavail: isTopoUnavailable(err) })
		);
	}
	catch (err) {
		return Promise.resolve({ ok: false, unavail: isTopoUnavailable(err) });
	}
}

function parseWireless(r) {
	if (r === 0) return {};
	if (r && typeof r === 'object' && !Array.isArray(r)) return r;
	return Promise.reject(new Error('Invalid wireless response'));
}

function parseNlbwInterval(values) {
	const sections = Object.values(values || {}).filter((s) => s && s['.type'] === 'nlbwmon');
	if (sections.length !== 1) return null;
	const m = /^(\d+)([smhdw]?)$/.exec(String(sections[0].refresh_interval == null ? '30s' : sections[0].refresh_interval));
	if (!m) return null;
	const seconds = Number(m[1]) * ({ '': 1, s: 1, m: 60, h: 3600, d: 86400, w: 604800 })[m[2]];
	return seconds > 0 && seconds <= 2147483 ? Math.max(5, seconds) : null;
}

function makeNlbwReader() {
	let cfg = null;
	let cfgAt = 0;
	return async function readDeviceTraffic() {
		try {
			const now = Date.now();
			if (!cfg || now - cfgAt >= 300000) {
				cfg = await callUciGet('nlbwmon');
				cfgAt = now;
			}
			const seconds = parseNlbwInterval(cfg);
			if (seconds == null) return null;
			const result = await fs.exec_direct('/usr/sbin/nlbw', ['-c', 'json', '-g', 'mac', '-n'], 'json');
			if (!result || !Array.isArray(result.columns) || !Array.isArray(result.data)) return null;
			const fields = ['mac', 'rx_bytes', 'tx_bytes'].map((key) => result.columns.indexOf(key));
			if (fields.some((i) => i < 0)) return null;
			for (const row of result.data) {
				if (!Array.isArray(row)) return null;
				const mac = String(row[fields[0]] || '').toLowerCase();
				if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(mac) || mac === '00:00:00:00:00:00') continue;
				if (fields.slice(1).some((i) => !Number.isSafeInteger(row[i]) || row[i] < 0)) return null;
			}
			return { source: 'nlbwmon', interval: seconds, columns: result.columns, data: result.data };
		}
		catch (e) {
			cfg = null;
			return null;
		}
	};
}

function cssAssetUrl() {
	const base = (typeof L !== 'undefined' && typeof L.resource === 'function')
		? L.resource('network-topology/topology.css')
		: (((typeof L !== 'undefined' && L.env && L.env.resource) || '/luci-static/resources') + '/network-topology/topology.css');
	const ver = (typeof L !== 'undefined' && L.env && L.env.resource_version) ? ('?v=' + encodeURIComponent(L.env.resource_version)) : '';
	return base + ver;
}

function warmCss(url) {
	if (typeof window !== 'undefined' && typeof window.fetch === 'function')
		return window.fetch(url, { credentials: 'same-origin' }).catch(() => null);
	return Promise.resolve(null);
}

function resolveMenuLinks() {
	const root = (typeof L !== 'undefined' && L.env && L.env.requestpath && L.env.requestpath[0]) || 'admin';
	return {
		network: L.url(root, 'network', 'network'),
		wireless: L.url(root, 'network', 'wireless'),
		devices: L.url(root, 'network', 'dhcp')
	};
}

function deviceAvatar(d, id, compact) {
	const h = topo.h, t = topo.t, esc = topo.esc, icon = topo.icon;
	const sz = compact ? ' sm' : '';
	const b = id.brand;
	if (b) {
		const cls = 'nt-avatar' + sz + ' nt-avatar-brand' + (b.inv ? ' inv' : '');
		const style = b.bg ? '--c:' + b.bg + (b.fg ? ';--f:' + b.fg : '') : (b.fg ? '--f:' + b.fg : null);
		let inner;
		if (b.p) inner = '<svg class="nt-logo" viewBox="0 0 24 24" aria-hidden="true"><path d="' + esc(b.p) + '"/></svg>';
		else if (b.m) inner = '<b' + (Array.from(String(b.m)).length > 1 ? ' class="is-multi"' : '') + '>' + esc(b.m) + '</b>';
		else inner = icon(TYPE_GLYPH[b.g] || b.g);
		return h('span', { class: cls, style, title: b.n, html: inner });
	}
	if (id.type)
		return h('span', { class: 'nt-avatar' + sz + ' nt-type', title: t(TYPE_LABEL[id.type] || id.type), html: icon(TYPE_GLYPH[id.type] || id.type) });

	const host = topo.cleanHostname(d.hostname);
	const key = (d.macaddr || host || '').toLowerCase();
	const color = PALETTE_VARS[AVATAR_COLORS[hashStr(key) % AVATAR_COLORS.length]];
	const ch = host ? Array.from(host)[0] : null;
	return h('span', { class: 'nt-avatar' + sz, style: '--c:' + color, html: ch ? esc(ch) : icon('laptop') });
}

const fetchWireless = () => callLuciWireless().then(parseWireless).catch(() => callWireless().then(parseWireless));

function fetchStations(ifnames) {
	if (!ifnames || !ifnames.length) return Promise.resolve([]);
	return Promise.all(ifnames.map((dev) =>
		callAssoc(dev)
			.then((res) => {
				const list = Array.isArray(res) ? res : (res && Array.isArray(res.results) ? res.results : null);
				return Array.isArray(list) ? list.map((s) => Object.assign({ ifname: dev }, s)) : null;
			})
			.catch(() => null)
	)).then((lists) => {
		if (lists.length && lists.every((l) => l === null)) return null;
		return [].concat.apply([], lists.filter(Boolean));
	});
}

function fetchFastDevs() {
	return safe(() => callAllDevices()).then((allDevs) => ({
		allDevs: (allDevs && typeof allDevs === 'object' && !Array.isArray(allDevs)) ? allDevs : null,
		allDevsAt: Date.now()
	}));
}

async function fetchSlowState(opts) {
	opts = opts || {};
	const now = Date.now();
	const includeBoard = !!opts.includeBoard;
	const hintsFresh = opts.hintsAt != null && now - opts.hintsAt <= 30000;
	const skipTopo = opts.topoBackendRetryAt != null && now < opts.topoBackendRetryAt;

	const sr = await Promise.all([
		includeBoard ? safe(() => callBoard()) : Promise.resolve(null),
		safe(() => callInfo()),
		safe(() => callIfaces()),
		safe(fetchWireless),
		safe(() => callLeases()),
		safe(() => fs.read('/proc/net/arp')),
		hintsFresh ? Promise.resolve(undefined) : safe(() => callHostHints()),
		skipTopo ? Promise.resolve({ skipped: true }) : callTopo(() => callTopoWired()),
		skipTopo ? Promise.resolve({ skipped: true }) : callTopo(() => callTopoRoutes()),
		skipTopo ? Promise.resolve({ skipped: true }) : callTopo(() => callTopoConfig())
	]);

	const wireless = sr[3] && typeof sr[3] === 'object' ? sr[3] : null;
	const aps = wireless ? topo.apInterfaces(wireless) : null;
	const stations = aps ? (aps.ifnames.length ? await fetchStations(aps.ifnames) : []) : null;

	return {
		board: sr[0] && sr[0].hostname ? sr[0] : null,
		info: sr[1],
		ifs: Array.isArray(sr[2]) ? sr[2] : null,
		wireless,
		aps,
		stations,
		rawLeases: sr[4],
		rawNeighbors: sr[5],
		hints: sr[6] && typeof sr[6] === 'object' ? sr[6] : undefined,
		hintsAt: (sr[6] && typeof sr[6] === 'object') ? Date.now() : null,
		wiredOut: sr[7],
		routesOut: sr[8],
		configOut: sr[9]
	};
}

/** Fetch the initial full snapshot needed to construct a topology controller. */
function fetchInitial() {
	const cssUrl = cssAssetUrl();
	return Promise.all([
		warmCss(cssUrl),
		fetchFastDevs(),
		fetchSlowState({ includeBoard: true })
	]).then(([, fast, slow]) => Object.assign({ cssUrl }, fast, slow));
}

/** Create an interactive topology + discovered devices controller. */
function createController(initial, opts) {
	opts = opts || {};
	const h = topo.h, t = topo.t, fmt = topo.fmt, icon = topo.icon;
	const urls = resolveMenuLinks();
	const readDeviceTraffic = opts.readDeviceTraffic || makeNlbwReader();
	const deviceRates = new topo.DeviceRates();
	const reducedMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
	const embedded = !!opts.embedded;
	const usePoll = opts.usePoll !== false;

	const st = {
		board: initial.board,
		info: initial.info,
		ifs: initial.ifs,
		allDevs: initial.allDevs,
		wireless: initial.wireless,
		aps: initial.aps ? initial.aps.ifnames : [],
		apsBands: initial.aps ? initial.aps.bands : {},
		stations: initial.stations,
		rawLeases: initial.rawLeases,
		rawNeighbors: initial.rawNeighbors,
		hints: initial.hints,
		hintsAt: initial.hintsAt || (initial.hints ? Date.now() : 0),
		devices: null,
		fdb: null,
		fdbCrowded: false,
		fdbSwitches: null,
		routes: null,
		gateways: null,
		config: topo.topologyModel.normalizeConfig(null),
		configAvailable: true,
		configSig: '',
		configLoaded: false,
		deviceAssignments: Object.create(null),
		lanPorts: [],
		activeTab: 'topology',
		editingMac: null,
		wiredMacs: null,
		wiredMacKey: '',
		topoRates: new Map(),
		topoPrevDevs: null,
		topoBackendRetryAt: 0,
		rateData: null,
		rateSeen: false,
		rateSource: '',
		rateNext: 0,
		clientFilter: null,
		scopeFilter: 'all',
		searchQuery: '',
		showAll: false,
		slowTick: 1
	};

	if (initial.allDevs) {
		const initUpd = topo.topologyModel.updateRates(null, initial.allDevs, initial.allDevsAt || Date.now());
		st.topoPrevDevs = initUpd.next;
	}

	function applyConfig(raw) {
		const next = topo.topologyModel.normalizeConfig(raw);
		const sig = JSON.stringify(next);
		const changed = sig !== st.configSig;
		st.config = next;
		st.configSig = sig;
		st.configLoaded = true;
		return changed;
	}

	function applySlowFields(s) {
		if (!s) return;
		if (s.board) st.board = s.board;
		if (s.info) st.info = s.info;
		if (Array.isArray(s.ifs)) st.ifs = s.ifs;
		if (s.wireless && typeof s.wireless === 'object') {
			st.wireless = s.wireless;
			const aps = s.aps || topo.apInterfaces(s.wireless);
			st.aps = aps.ifnames;
			st.apsBands = aps.bands;
			if (s.stations !== undefined) st.stations = s.stations;
		}
		if (s.rawLeases) st.rawLeases = s.rawLeases;
		if (s.rawNeighbors != null) st.rawNeighbors = s.rawNeighbors;
		if (s.hints !== undefined && s.hints && typeof s.hints === 'object') {
			st.hints = s.hints;
			st.hintsAt = s.hintsAt || Date.now();
		}

		let anyUnavail = false;
		if (s.wiredOut && s.wiredOut.unavail) {
			anyUnavail = true;
			st.fdb = null;
			st.fdbCrowded = false;
			st.fdbSwitches = null;
		}
		else if (s.wiredOut && !s.wiredOut.skipped) {
			const val = s.wiredOut.ok ? s.wiredOut.val : null;
			if (val && typeof val === 'object') {
				st.fdb = Array.isArray(val.hosts) ? val.hosts : null;
				st.fdbCrowded = !!val.crowded;
				const sw = val.switches;
				st.fdbSwitches = sw && typeof sw === 'object' && !Array.isArray(sw) ? sw : null;
			}
		}
		if (s.routesOut && s.routesOut.unavail) {
			anyUnavail = true;
			st.routes = null;
		}
		else if (s.routesOut && !s.routesOut.skipped) {
			const val = s.routesOut.ok ? s.routesOut.val : null;
			st.routes = val && Array.isArray(val.routes) ? val.routes : null;
		}
		if (s.configOut && s.configOut.unavail) {
			st.configAvailable = false;
			if (!st.configLoaded) applyConfig(null);
		}
		else if (s.configOut && !s.configOut.skipped && s.configOut.ok) {
			st.configAvailable = true;
			if (s.configOut.val && typeof s.configOut.val === 'object') applyConfig(s.configOut.val);
			else if (!st.configLoaded) applyConfig(null);
		}
		if (anyUnavail) st.topoBackendRetryAt = Date.now() + 60000;
		else if ((s.wiredOut && s.wiredOut.ok) || (s.routesOut && s.routesOut.ok)) st.topoBackendRetryAt = 0;
	}

	function recomputeDevices() {
		const leases = st.rawLeases && Array.isArray(st.rawLeases.dhcp_leases) ? st.rawLeases.dhcp_leases : null;
		const arp = st.rawNeighbors != null ? topo.parseArp(st.rawNeighbors, topo.lanDevices(st.ifs), st.ifs) : null;
		const allArp = st.rawNeighbors != null ? topo.parseArp(st.rawNeighbors, null, st.ifs) : null;
		const gateways = allArp ? allArp.filter((n) => n.gateway).map((n) => ({ ip: n.ip, mac: n.mac, dev: n.dev })) : null;
		st.gateways = gateways;
		const fdbPorts = (Array.isArray(st.fdb) && !st.fdbCrowded)
			? topo.topologyModel.resolveFdbPorts({
				fdb: st.fdb, crowded: st.fdbCrowded, devs: st.allDevs, ifs: st.ifs,
				wireless: st.wireless, switches: st.fdbSwitches, routes: st.routes, gateways
			})
			: [];
		st.devices = (leases || arp || st.stations || fdbPorts.length) ? topo.mergeDevices({
			leases,
			leases6: st.rawLeases && st.rawLeases.dhcp6_leases,
			stations: st.stations,
			arp,
			fdbPorts,
			hints: st.hints,
			bands: st.apsBands
		}) : null;
	}

	applySlowFields(initial);
	recomputeDevices();

	/* ---- Root DOM ---- */
	const cssHref = initial.cssUrl || cssAssetUrl();
	const root = h('div', { class: 'nt-topo-root' + (embedded ? ' nt-topo-embedded' : '') }, [
		h('link', { rel: 'stylesheet', href: cssHref }),
		embedded ? null : h('h2', { name: 'content', text: t('Network Topology') }),
		embedded ? null : h('p', { class: 'cbi-map-descr', text: t('Live gateway path, wireless radios, wired ports, and connected clients.') })
	]);

	let tabBtnTopo = null;
	let tabBtnCfg = null;
	let tabCfgCount = null;
	const topologyViewWrap = h('div', { class: 'nt-view-pane nt-view-topology' });
	const configViewEl = h('div', { class: 'nt-view-pane nt-view-config hidden' });

	if (!embedded) {
		tabCfgCount = h('span', { class: 'nt-view-tab-count hidden' });
		tabBtnTopo = h('button', {
			type: 'button',
			class: 'nt-view-tab-btn is-active',
			role: 'tab',
			'aria-selected': 'true',
			text: t('Topology')
		});
		tabBtnCfg = h('button', {
			type: 'button',
			class: 'nt-view-tab-btn',
			role: 'tab',
			'aria-selected': 'false'
		}, [
			h('span', { class: 'nt-view-tab-ico', html: icon('sliders') }),
			h('span', { text: t('Configuration') }),
			tabCfgCount
		]);
		const tabBar = h('div', { class: 'nt-view-tabs', role: 'tablist', 'aria-label': t('Network topology views') }, [tabBtnTopo, tabBtnCfg]);
		root.appendChild(tabBar);
	}
	root.appendChild(topologyViewWrap);
	if (!embedded) root.appendChild(configViewEl);

	/* ---- Topology Panel ---- */
	const topoPanel = new topo.TopologyPanel({
		urls,
		renderAvatar: deviceAvatar,
		identify: (d) => brands.identify(d.hostname, d.macaddr),
		onFilter: (filter) => applyClientFilter(filter),
		onNavigate: (key) => { if (urls[key]) window.location.assign(urls[key]); }
	});
	topologyViewWrap.appendChild(topoPanel.el);

	/* ---- Discovered Devices Section ---- */
	const clientCountEl = h('span', { class: 'nt-count' });
	const manageLink = h('a', { class: 'nt-link-btn', href: urls.devices, text: t('Manage') });

	const filterChipText = h('span', { class: 'nt-filter-chip-text' });
	const filterChip = h('button', {
		type: 'button',
		class: 'nt-filter-chip',
		'aria-label': t('Clear filter'),
		title: t('Clear filter')
	}, [
		filterChipText,
		h('span', { class: 'nt-filter-chip-x', html: icon('close') })
	]);
	const filterBar = h('div', { class: 'nt-filter-bar hidden' }, [filterChip]);

	const segButtons = [];
	const segGroup = h('div', { class: 'nt-seg', role: 'radiogroup', 'aria-label': t('Device connection filter') });
	[
		{ id: 'all', label: t('All') },
		{ id: 'wifi', label: t('Wi-Fi') },
		{ id: 'wired', label: t('Wired') }
	].forEach((opt) => {
		const b = h('button', {
			type: 'button',
			class: 'nt-seg-btn' + (opt.id === st.scopeFilter ? ' is-active' : ''),
			role: 'radio',
			'aria-checked': opt.id === st.scopeFilter ? 'true' : 'false',
			text: opt.label
		});
		b.addEventListener('click', () => {
			st.clientFilter = null;
			st.scopeFilter = opt.id;
			st.showAll = false;
			topoPanel.setExpanded(null);
			syncSegments();
			paintClients();
		});
		segButtons.push({ id: opt.id, el: b });
		segGroup.appendChild(b);
	});

	function syncSegments() {
		segButtons.forEach((b) => {
			const active = !st.clientFilter && st.scopeFilter === b.id;
			b.el.classList.toggle('is-active', active);
			b.el.setAttribute('aria-checked', active ? 'true' : 'false');
		});
	}

	const searchInput = h('input', {
		type: 'search',
		class: 'cbi-input-text nt-search-input',
		placeholder: t('Filter by name, IP, or MAC…'),
		'aria-label': t('Filter devices')
	});
	const searchWrap = h('div', { class: 'nt-search-box' }, [
		h('span', { class: 'nt-search-ico', html: icon('search') }),
		searchInput
	]);
	searchInput.addEventListener('input', () => {
		st.searchQuery = String(searchInput.value || '').trim().toLowerCase();
		st.showAll = false;
		paintClients();
	});

	filterChip.addEventListener('click', () => {
		st.clientFilter = null;
		st.showAll = false;
		topoPanel.setExpanded(null);
		syncSegments();
		paintClients();
	});

	const rateNote = h('p', {
		class: 'nt-device-rate-note hidden',
		title: t('Device speeds use existing traffic statistics. Only traffic observed by this router is included.')
	});
	const clientList = h('ul', { class: 'nt-list' });
	const moreBtn = h('button', { type: 'button', class: 'cbi-button nt-more hidden' });
	moreBtn.addEventListener('click', () => { st.showAll = !st.showAll; paintClients(); });

	const clientsCard = h('div', { class: 'cbi-section-node nt-card nt-clients' }, [
		h('div', { class: 'nt-clients-bar' }, [segGroup, searchWrap]),
		filterBar,
		rateNote,
		clientList,
		moreBtn
	]);
	const clientsSection = h('section', { class: 'cbi-section nt-section nt-clients-section' }, [
		h('div', { class: 'nt-section-head' }, [
			h('h3', null, [
				h('span', { text: t('Discovered Devices'), title: t('May include offline devices.') }),
				clientCountEl
			]),
			manageLink
		]),
		clientsCard
	]);
	topologyViewWrap.appendChild(clientsSection);

	const rateNodes = new Map();

	function matchesClientFilter(d, f) {
		if (!f) return true;
		if (f.type === 'ssid') return !!(f.ifname && d.wifi && d.wifiIfname === f.ifname);
		if (f.type === 'radio') return !!(d.wifi && Array.isArray(f.ifnames) && f.ifnames.indexOf(d.wifiIfname) >= 0);
		if (f.type === 'infra') {
			const mac = String(d.macaddr || '').toLowerCase();
			return !!(mac && Array.isArray(f.macs) && f.macs.indexOf(mac) >= 0);
		}
		if (f.type === 'wired') {
			if (d.wifi || d.gateway) return false;
			return st.wiredMacs ? st.wiredMacs.has(String(d.macaddr || '').toLowerCase()) : true;
		}
		if (f.type === 'port') return !!(f.port && !d.wifi && !d.gateway && d.port === f.port);
		if (f.type === 'unassigned') {
			if (d.wifi || d.gateway || d.port) return false;
			return st.wiredMacs ? st.wiredMacs.has(String(d.macaddr || '').toLowerCase()) : true;
		}
		return true;
	}

	function matchesScopeAndQuery(d) {
		if (st.clientFilter) {
			if (!matchesClientFilter(d, st.clientFilter)) return false;
		}
		else if (st.scopeFilter === 'wifi') {
			if (!d.wifi) return false;
		}
		else if (st.scopeFilter === 'wired') {
			if (d.wifi || d.gateway) return false;
			if (st.wiredMacs && !st.wiredMacs.has(String(d.macaddr || '').toLowerCase())) return false;
		}
		if (st.searchQuery) {
			const q = st.searchQuery;
			const id = brands.identify(d.hostname, d.macaddr);
			const kind = id.brand ? id.brand.n : (id.type ? t(TYPE_LABEL[id.type]) : '');
			const hay = [d.hostname, d.ipaddr, d.ip6addr, d.macaddr, d.port, d.wifi && d.wifi.band, kind]
				.filter(Boolean).join(' ').toLowerCase();
			if (hay.indexOf(q) < 0) return false;
		}
		return true;
	}

	function applyClientFilter(filter) {
		st.clientFilter = filter || null;
		if (!filter) {
			st.scopeFilter = 'all';
			topoPanel.setExpanded(null);
		}
		st.showAll = false;
		syncSegments();
		paintClients();
		if (typeof clientsCard.scrollIntoView === 'function')
			clientsCard.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
		if (!reducedMotion()) {
			clientsCard.classList.remove('nt-card-flash');
			void clientsCard.offsetWidth;
			clientsCard.classList.add('nt-card-flash');
		}
	}

	function paintDeviceRates() {
		const data = st.rateData;
		rateNote.classList.toggle('hidden', !st.rateSeen);
		rateNote.textContent = t('Device speeds') + ' · ' + (st.rateSource ? st.rateSource + ' · ' : '') + (!data ? t('Unavailable') :
			(data.seconds == null ? t('Waiting for next sample') : t('%d s average', Math.round(data.seconds))));
		rateNodes.forEach((nodes, mac) => {
			nodes.row.classList.toggle('hidden', !st.rateSeen);
			const rate = data && data.rates.get(mac);
			const text = (v) => v == null ? '—' : fmt.bytes(v, true).join(' ');
			nodes.down.textContent = '↓ ' + text(rate && rate.down);
			nodes.up.textContent = '↑ ' + text(rate && rate.up);
		});
	}

	function paintClients() {
		const list = st.devices;
		clientList.innerHTML = '';
		rateNodes.clear();

		const filter = st.clientFilter;
		filterBar.classList.toggle('hidden', !filter);
		if (filter) {
			filterChipText.textContent = filter.label || '';
			filterChip.setAttribute('aria-label', filter.label ? t('Clear filter') + ': ' + filter.label : t('Clear filter'));
		}

		if (!list) {
			clientCountEl.textContent = '';
			clientList.appendChild(h('li', { class: 'nt-empty', text: t('Unavailable') }));
			moreBtn.classList.add('hidden');
			return;
		}

		const filtered = list.filter(matchesScopeAndQuery);
		const activeFilter = !!(filter || st.scopeFilter !== 'all' || st.searchQuery);
		clientCountEl.textContent = activeFilter ? filtered.length + ' / ' + list.length : String(list.length);

		if (!list.length) {
			clientList.appendChild(h('li', { class: 'nt-empty', text: t('No devices yet') }));
		}
		else if (activeFilter && !filtered.length) {
			const showAllBtn = h('button', { type: 'button', class: 'nt-link-btn nt-topo-all-btn', text: t('Show all devices') });
			showAllBtn.addEventListener('click', () => {
				st.clientFilter = null;
				st.scopeFilter = 'all';
				st.searchQuery = '';
				searchInput.value = '';
				st.showAll = false;
				topoPanel.setExpanded(null);
				syncSegments();
				paintClients();
			});
			clientList.appendChild(h('li', { class: 'nt-empty nt-empty-action' }, [
				h('span', { text: t('No matching devices') }),
				showAllBtn
			]));
		}

		const cols = typeof getComputedStyle === 'function' ? String(getComputedStyle(clientList).gridTemplateColumns || '') : '';
		const collapsed = cols.trim().split(/\s+/).filter(Boolean).length > 1 ? 12 : 8;
		const limit = st.showAll ? filtered.length : collapsed;

		function cfgNodeFor(mac) {
			const m = topo.normMac(mac);
			if (!m) return null;
			return st.config.nodes.find((n) => n.mac === m) || null;
		}

		filtered.slice(0, limit).forEach((d) => {
			const id = brands.identify(d.hostname, d.macaddr);
			const kind = id.brand ? id.brand.n : (id.type ? t(TYPE_LABEL[id.type]) : null);
			const mac = String(d.macaddr || '').toLowerCase();
			const cfgNode = cfgNodeFor(mac);
			const assigned = st.deviceAssignments && st.deviceAssignments[mac] ? st.deviceAssignments[mac] : null;
			const name = (cfgNode && cfgNode.label) || d.hostname || (kind ? t('%s device', kind) : t('Unknown device'));
			let lease = '';
			if (d.gateway) lease = t('Gateway');
			else if (d.lease) {
				lease = t('DHCP lease');
				if (d.expires > 0) lease += ' · ' + t('%s left', fmt.duration(d.expires));
			}
			else if (d.active && !d.wifi) lease = t('Neighbor entry');

			const wifiText = d.wifi ? [d.wifi.band, d.wifi.signal != null ? d.wifi.signal + ' dBm' : null].filter(Boolean).join(' · ') : '';
			const down = h('span', { class: 'nt-device-rate', title: t('Download') });
			const up = h('span', { class: 'nt-device-rate', title: t('Upload') });
			const speeds = h('span', { class: 'nt-device-rates hidden' }, [down, up]);
			rateNodes.set(d.macaddr, { row: speeds, down, up });

			const effectiveId = (cfgNode && (cfgNode.role === 'ap' || cfgNode.role === 'switch'))
				? { brand: null, type: cfgNode.role, priv: id.priv }
				: id;

			const roleTag = cfgNode
				? (cfgNode.role === 'ap'
					? h('span', { class: 'nt-tag nt-tag-ap', text: t('AP') })
					: (cfgNode.role === 'switch'
						? h('span', { class: 'nt-tag nt-tag-switch', text: t('Switch') })
						: h('span', { class: 'nt-tag nt-tag-pin', text: t('Pinned') })))
				: null;
			const assignedTitle = assigned ? topo.assignSourceLabel(assigned.source, assigned.viaPort) : '';
			const assignedTag = (assigned && assigned.nodeLabel)
				? h('span', { class: 'nt-tag' + (assigned.role === 'ap' ? ' nt-tag-ap' : ' nt-tag-switch'), title: assignedTitle || undefined, text: '→ ' + assigned.nodeLabel })
				: null;

			let editBtn = null;
			let editorEl = null;
			const isEditing = !embedded && st.editingMac === mac;
			if (!embedded && !d.gateway && st.configAvailable) {
				editBtn = h('button', {
					type: 'button',
					class: 'nt-row-edit-btn' + (isEditing ? ' is-active' : ''),
					'aria-label': t('Configure device'),
					title: t('Mark as AP, switch, or pin parent'),
					html: icon('edit')
				});
				editBtn.addEventListener('click', () => {
					st.editingMac = isEditing ? null : mac;
					paintClients();
				});
			}

			if (isEditing) {
				const roleSel = buildSelect([
					{ value: 'auto', label: t('Default (client)') },
					{ value: 'ap', label: t('Access point') },
					{ value: 'switch', label: t('Switch') },
					{ value: 'client', label: t('Wired client (no AP fallback)') }
				], cfgNode ? cfgNode.role : 'auto', { class: 'cbi-input-select nt-cfg-select', 'aria-label': t('Device role') });
				const labelInput = h('input', {
					type: 'text',
					class: 'cbi-input-text nt-cfg-input',
					maxlength: '48',
					placeholder: d.hostname || t('Custom label (optional)')
				});
				labelInput.value = cfgNode ? cfgNode.label : '';
				const parentSel = buildSelect(parentOptions(mac), cfgNode ? cfgNode.parent : '', { class: 'cbi-input-select nt-cfg-select', 'aria-label': t('Connected to') });
				const errEl = h('span', { class: 'nt-cfg-inline-err hidden', role: 'alert' });
				const saveBtn = h('button', { type: 'button', class: 'cbi-button cbi-button-apply nt-cfg-btn-sm', text: t('Save') });
				const cancelBtn = h('button', { type: 'button', class: 'cbi-button nt-cfg-btn-sm', text: t('Cancel') });

				saveBtn.addEventListener('click', async () => {
					saveBtn.disabled = true;
					errEl.classList.add('hidden');
					const role = roleSel.value;
					const res = role === 'auto'
						? await runConfigOp(() => callTopoDeleteNode(mac), t('Device override removed.'))
						: await runConfigOp(() => callTopoSetNode(mac, role, labelInput.value.trim(), parentSel.value), t('Saved device configuration.'));
					saveBtn.disabled = false;
					if (res && res.ok) {
						st.editingMac = null;
						paintClients();
					}
					else if (res && res.error) {
						errEl.textContent = res.error;
						errEl.classList.remove('hidden');
					}
				});
				cancelBtn.addEventListener('click', () => {
					st.editingMac = null;
					paintClients();
				});

				editorEl = h('div', { class: 'nt-row-editor' }, [
					h('div', { class: 'nt-row-editor-fields' }, [
						roleSel,
						labelInput,
						parentSel
					]),
					h('div', { class: 'nt-row-editor-actions' }, [errEl, cancelBtn, saveBtn])
				]);
			}

			clientList.appendChild(h('li', { class: 'nt-list-item' + (isEditing ? ' is-editing' : '') }, [
				h('div', { class: 'nt-list-row' }, [
					deviceAvatar(d, effectiveId),
					h('div', { class: 'nt-list-main' }, [
						h('span', { class: 'nt-list-title', text: name }),
						h('span', { class: 'nt-list-sub' }, [
							kind ? h('span', { class: 'nt-kind', text: kind }) : null,
							h('span', { class: 'nt-mono', text: d.ipaddr || d.ip6addr || '' })
						]),
						speeds
					]),
					h('div', { class: 'nt-list-aside' }, [
						h('span', { class: 'nt-list-aside-top' }, [
							h('span', { class: 'nt-mono nt-hide-sm', text: (d.macaddr || '').toUpperCase() }),
							editBtn
						]),
						h('span', { class: 'nt-tag-row' }, [
							roleTag,
							assignedTag,
							d.wifi ? h('span', {
								class: 'nt-tag nt-tag-wifi',
								title: t('Connected over Wi-Fi') + (wifiText ? ' · ' + wifiText : ''),
								html: icon('wifi') + '<span class="nt-tag-text">' + topo.esc(wifiText || t('Wi-Fi')) + '</span>'
							}) : null,
							(!d.wifi && d.port) ? h('span', { class: 'nt-tag nt-mono', text: d.port }) : null,
							id.priv ? h('span', { class: 'nt-tag', title: t('Randomised MAC address'), text: t('Private') }) : null,
							lease ? h('span', { class: 'nt-device-source', text: lease }) : null
						])
					])
				]),
				editorEl
			]));
		});

		if (filtered.length > collapsed) {
			moreBtn.classList.remove('hidden');
			moreBtn.textContent = st.showAll ? t('Show less') : t('Show all %d devices', filtered.length);
		}
		else {
			moreBtn.classList.add('hidden');
		}
		paintDeviceRates();
	}

	function paintTopology() {
		if (!st.ifs) return;
		const model = topo.topologyModel.build({
			board: st.board,
			info: st.info,
			ifs: st.ifs,
			devs: st.allDevs,
			wireless: st.wireless,
			stations: st.stations,
			devices: st.devices,
			fdb: st.fdb,
			crowded: st.fdbCrowded,
			switches: st.fdbSwitches,
			routes: st.routes,
			gateways: st.gateways,
			config: st.config,
			devRates: st.topoRates,
			deviceRates: st.rateData ? st.rateData.rates : null
		});
		const macs = model.wired && Array.isArray(model.wired.macs) ? model.wired.macs : null;
		const nextKey = macs ? macs.join(',') : '';
		const prevAssignKey = JSON.stringify(st.deviceAssignments);
		const nextAssign = model.deviceAssignments || Object.create(null);
		const assignChanged = JSON.stringify(nextAssign) !== prevAssignKey;
		const changed = (!!macs !== !!st.wiredMacs) || nextKey !== st.wiredMacKey;
		st.wiredMacs = macs ? new Set(macs) : null;
		st.wiredMacKey = nextKey;
		st.deviceAssignments = nextAssign;
		st.lanPorts = Array.isArray(model.lanPorts) ? model.lanPorts : [];
		if (st.activeTab === 'topology') {
			topoPanel.render(model);
		}
		else {
			topoPanel.stopFlows();
		}
		if ((changed && (st.clientFilter && st.clientFilter.type === 'wired' || st.scopeFilter === 'wired')) || (assignChanged && st.editingMac == null))
			paintClients();
	}

	function applyFastDevs(allDevs, allDevsAt) {
		if (allDevs && typeof allDevs === 'object' && !Array.isArray(allDevs) && !document.hidden) {
			const prevDevs = st.topoPrevDevs;
			const upd = topo.topologyModel.updateRates(prevDevs, allDevs, allDevsAt || Date.now());
			if (prevDevs && st.topoRates) {
				upd.next.forEach((entry, name) => {
					if (entry === prevDevs.get(name) && !upd.rates.has(name) && st.topoRates.has(name))
						upd.rates.set(name, st.topoRates.get(name));
				});
			}
			st.allDevs = allDevs;
			st.topoPrevDevs = upd.next;
			st.topoRates = upd.rates;
		}
	}

	function applyTrafficSample(sample, rNow) {
		st.rateData = deviceRates.update(document.hidden ? null : sample, rNow);
		if (st.rateData) {
			st.rateSeen = true;
			st.rateSource = st.rateData.source || '';
		}
		st.rateNext = rNow + (st.rateData ? st.rateData.interval : 60) * 1000;
		paintDeviceRates();
		if (topoPanel.expanded) paintTopology();
	}

	function buildSelect(options, value, attrs) {
		const sel = h('select', attrs || {});
		const val = value == null ? '' : String(value);
		(options || []).forEach((o) => {
			const opt = h('option', { value: o.value, text: o.label });
			if (o.value === val) opt.selected = true;
			sel.appendChild(opt);
		});
		sel.value = val;
		return sel;
	}

	function parentOptions(excludeMac, includeSelfMode) {
		const ex = topo.normMac(excludeMac);
		const opts = [{ value: '', label: includeSelfMode ? t('Wired client (auto port)') : t('Auto (detect from FDB)') }];
		const seenPort = new Set();
		st.config.ports.forEach((p) => {
			seenPort.add(p.port);
			opts.push({
				value: 'port:' + p.port,
				label: (p.label || p.port) + ' (' + (p.role === 'ap' ? t('AP port') : t('Switch port')) + ' · ' + p.port + ')'
			});
		});
		st.config.nodes.forEach((n) => {
			if (n.role !== 'ap' && n.role !== 'switch') return;
			if (ex && n.mac === ex) return;
			opts.push({
				value: n.mac,
				label: (n.label || n.mac.toUpperCase()) + ' (' + (n.role === 'ap' ? t('AP') : t('Switch')) + ')'
			});
		});
		st.lanPorts.forEach((port) => {
			if (seenPort.has(port)) return;
			opts.push({ value: 'port:' + port, label: t('Port %s', port) });
		});
		return opts;
	}

	function discoveredPickerOptions(role, excludeConfigured) {
		const used = new Set(st.config.nodes.map((n) => n.mac));
		const list = (Array.isArray(st.devices) ? st.devices : []).filter((d) => {
			if (!d || d.gateway) return false;
			const m = topo.normMac(d.macaddr);
			if (!m) return false;
			if (excludeConfigured && used.has(m)) return false;
			return true;
		}).map((d) => {
			const mac = String(d.macaddr || '').toLowerCase();
			const id = brands.identify(d.hostname, mac);
			const suggested = !!(role && (role === 'ap' || role === 'switch') && id.type === role);
			const kind = id.brand ? id.brand.n : (id.type ? t(TYPE_LABEL[id.type]) : '');
			const title = d.hostname || (kind ? t('%s device', kind) : mac.toUpperCase());
			const meta = [d.ipaddr || d.ip6addr || '', mac.toUpperCase(), d.port || ''].filter(Boolean).join(' · ');
			return {
				value: mac,
				label: (suggested ? '★ ' : '') + title + (meta ? ' (' + meta + ')' : '') + (suggested ? ' — ' + t('Suggested') : ''),
				suggested,
				sortName: title.toLowerCase()
			};
		});
		list.sort((a, b) => (a.suggested === b.suggested ? (a.sortName < b.sortName ? -1 : (a.sortName > b.sortName ? 1 : 0)) : (a.suggested ? -1 : 1)));
		return list;
	}

	function syncTabBadge() {
		if (!tabCfgCount) return;
		const total = st.config.nodes.filter((n) => n.role === 'ap' || n.role === 'switch').length + st.config.ports.length;
		tabCfgCount.textContent = total > 0 ? String(total) : '';
		tabCfgCount.classList.toggle('hidden', total === 0);
	}

	const cfgToastEl = h('div', { class: 'nt-cfg-toast hidden', role: 'status', 'aria-live': 'polite' });
	let cfgToastTimer = null;
	const cfgAddOpen = { ap: false, switch: false, client: false };

	function showConfigToast(msg, isError) {
		if (embedded) return;
		if (cfgToastTimer) {
			if (typeof window.clearTimeout === 'function') window.clearTimeout(cfgToastTimer);
			cfgToastTimer = null;
		}
		cfgToastEl.textContent = msg;
		cfgToastEl.className = 'nt-cfg-toast' + (isError ? ' is-error' : ' is-ok');
		if (typeof window.setTimeout === 'function') {
			cfgToastTimer = window.setTimeout(() => {
				cfgToastEl.classList.add('hidden');
				cfgToastTimer = null;
			}, isError ? 6000 : 3000);
		}
	}

	async function runConfigOp(fn, okMsg) {
		try {
			const res = await fn();
			if (!res || !res.ok) {
				const err = (res && res.error) ? String(res.error) : t('Unable to save topology configuration.');
				showConfigToast(err, true);
				return { ok: false, error: err };
			}
			st.configAvailable = true;
			if (res.config) applyConfig(res.config);
			syncTabBadge();
			paintTopology();
			if (!embedded && st.activeTab === 'configuration') renderConfig();
			showConfigToast(okMsg || t('Saved.'), false);
			return { ok: true, config: st.config };
		}
		catch (e) {
			const err = (e && e.message) ? String(e.message) : t('Configuration request failed.');
			showConfigToast(err, true);
			return { ok: false, error: err };
		}
	}

	function findLiveDevice(mac) {
		const m = topo.normMac(mac);
		if (!m || !Array.isArray(st.devices)) return null;
		return st.devices.find((d) => topo.normMac(d && d.macaddr) === m) || null;
	}

	function renderInfraConfigCard(role, title, descr, emptyText, addBtnLabel) {
		const isAp = role === 'ap';
		const nodeEntries = st.config.nodes.filter((n) => n.role === role);
		const portEntries = st.config.ports.filter((p) => p.role === role);
		const totalCount = nodeEntries.length + portEntries.length;

		const toggleBtn = h('button', {
			type: 'button',
			class: 'cbi-button nt-cfg-btn-sm',
			html: icon(cfgAddOpen[role] ? 'close' : 'plus') + '<span>' + topo.esc(cfgAddOpen[role] ? t('Close') : addBtnLabel) + '</span>'
		});
		toggleBtn.addEventListener('click', () => {
			cfgAddOpen[role] = !cfgAddOpen[role];
			renderConfig();
		});

		const body = h('div', { class: 'nt-cfg-list' });

		if (!totalCount) {
			body.appendChild(h('p', { class: 'nt-cfg-empty', text: emptyText }));
		}
		else {
			nodeEntries.forEach((entry) => {
				const live = findLiveDevice(entry.mac);
				const online = !!(live && (live.active || live.lease || live.port));
				const labelInput = h('input', {
					type: 'text',
					class: 'cbi-input-text nt-cfg-input',
					maxlength: '48',
					placeholder: (live && live.hostname) || t('Label (optional)')
				});
				labelInput.value = entry.label;
				const parentSel = buildSelect(parentOptions(entry.mac), entry.parent, {
					class: 'cbi-input-select nt-cfg-select',
					'aria-label': t('Uplink')
				});
				const saveBtn = h('button', { type: 'button', class: 'cbi-button cbi-button-apply nt-cfg-btn-sm', text: t('Save') });
				const delBtn = h('button', { type: 'button', class: 'cbi-button nt-cfg-btn-sm nt-cfg-btn-danger', 'aria-label': t('Remove'), title: t('Remove'), html: icon('trash') });
				saveBtn.addEventListener('click', async () => {
					saveBtn.disabled = true;
					await runConfigOp(() => callTopoSetNode(entry.mac, role, labelInput.value.trim(), parentSel.value), t('Saved.'));
					saveBtn.disabled = false;
				});
				delBtn.addEventListener('click', async () => {
					delBtn.disabled = true;
					await runConfigOp(() => callTopoDeleteNode(entry.mac), t('Removed.'));
				});
				const metaParts = [entry.mac.toUpperCase(), live && (live.ipaddr || live.ip6addr) || '', live && live.port ? t('on %s', live.port) : ''].filter(Boolean);
				body.appendChild(h('div', { class: 'nt-cfg-row' }, [
					h('div', { class: 'nt-cfg-row-id' }, [
						h('span', { class: 'nt-pill sm ' + (online ? 'ok' : 'off'), text: online ? t('Online') : t('Offline') }),
						h('span', { class: 'nt-mono nt-cfg-meta', text: metaParts.join(' · ') })
					]),
					h('div', { class: 'nt-cfg-row-fields' }, [labelInput, parentSel]),
					h('div', { class: 'nt-cfg-row-actions' }, [saveBtn, delBtn])
				]));
			});

			portEntries.forEach((entry) => {
				const devObj = st.allDevs && st.allDevs[entry.port];
				const online = !!(devObj && devObj.carrier === true);
				const labelInput = h('input', {
					type: 'text',
					class: 'cbi-input-text nt-cfg-input',
					maxlength: '48',
					placeholder: entry.port
				});
				labelInput.value = entry.label;
				const saveBtn = h('button', { type: 'button', class: 'cbi-button cbi-button-apply nt-cfg-btn-sm', text: t('Save') });
				const delBtn = h('button', { type: 'button', class: 'cbi-button nt-cfg-btn-sm nt-cfg-btn-danger', 'aria-label': t('Remove'), title: t('Remove'), html: icon('trash') });
				saveBtn.addEventListener('click', async () => {
					saveBtn.disabled = true;
					await runConfigOp(() => callTopoSetPort(entry.port, role, labelInput.value.trim()), t('Saved.'));
					saveBtn.disabled = false;
				});
				delBtn.addEventListener('click', async () => {
					delBtn.disabled = true;
					await runConfigOp(() => callTopoDeletePort(entry.port), t('Removed.'));
				});
				body.appendChild(h('div', { class: 'nt-cfg-row' }, [
					h('div', { class: 'nt-cfg-row-id' }, [
						h('span', { class: 'nt-pill sm ' + (online ? 'ok' : 'off'), text: online ? t('Link up') : t('Port') }),
						h('span', { class: 'nt-mono nt-cfg-meta', text: t('Port %s', entry.port) })
					]),
					h('div', { class: 'nt-cfg-row-fields' }, [labelInput]),
					h('div', { class: 'nt-cfg-row-actions' }, [saveBtn, delBtn])
				]));
			});
		}

		let addForm = null;
		if (cfgAddOpen[role]) {
			const pickOpts = discoveredPickerOptions(role, true);
			const defaultMode = pickOpts.length ? 'device' : (st.lanPorts.length ? 'port' : 'mac');
			const modeSel = buildSelect([
				{ value: 'device', label: t('Discovered device') },
				{ value: 'mac', label: t('Manual MAC address') },
				{ value: 'port', label: isAp ? t('Dedicated router port') : t('Router port (unmanaged switch)') }
			], defaultMode, { class: 'cbi-input-select nt-cfg-select', 'aria-label': t('Add mode') });

			const devSel = buildSelect(
				pickOpts.length ? pickOpts : [{ value: '', label: t('No unconfigured devices available') }],
				pickOpts.length ? pickOpts[0].value : '',
				{ class: 'cbi-input-select nt-cfg-select', 'aria-label': t('Device') }
			);
			const macInput = h('input', { type: 'text', class: 'cbi-input-text nt-cfg-input nt-mono', placeholder: 'aa:bb:cc:dd:ee:ff' });
			const portOpts = st.lanPorts.map((p) => ({ value: p, label: p }));
			const portSel = buildSelect(
				portOpts.length ? portOpts : [{ value: '', label: t('Enter port name below') }],
				portOpts.length ? portOpts[0].value : '',
				{ class: 'cbi-input-select nt-cfg-select', 'aria-label': t('Router port') }
			);
			const portCustomInput = h('input', { type: 'text', class: 'cbi-input-text nt-cfg-input nt-mono', placeholder: 'lan2' });
			const labelInput = h('input', { type: 'text', class: 'cbi-input-text nt-cfg-input', maxlength: '48', placeholder: isAp ? t('e.g. Living Room AP') : t('e.g. Office Switch') });
			const parentSel = buildSelect(parentOptions(null), '', { class: 'cbi-input-select nt-cfg-select', 'aria-label': t('Uplink') });
			const submitBtn = h('button', { type: 'button', class: 'cbi-button cbi-button-apply nt-cfg-btn-sm', text: addBtnLabel });
			const errEl = h('span', { class: 'nt-cfg-inline-err hidden', role: 'alert' });

			const syncMode = () => {
				const m = modeSel.value;
				devSel.classList.toggle('hidden', m !== 'device');
				macInput.classList.toggle('hidden', m !== 'mac');
				portSel.classList.toggle('hidden', m !== 'port' || !portOpts.length);
				portCustomInput.classList.toggle('hidden', m !== 'port' || portOpts.length > 0);
				parentSel.classList.toggle('hidden', m === 'port');
			};
			modeSel.addEventListener('change', syncMode);
			syncMode();

			submitBtn.addEventListener('click', async () => {
				errEl.classList.add('hidden');
				const m = modeSel.value;
				const label = labelInput.value.trim();
				if (m === 'port') {
					const port = (portOpts.length ? portSel.value : portCustomInput.value).trim();
					if (!port) {
						errEl.textContent = t('Select or enter a router port.');
						errEl.classList.remove('hidden');
						return;
					}
					submitBtn.disabled = true;
					const res = await runConfigOp(() => callTopoSetPort(port, role, label), t('Saved.'));
					submitBtn.disabled = false;
					if (res && res.ok) {
						cfgAddOpen[role] = false;
						renderConfig();
					}
					else if (res && res.error) {
						errEl.textContent = res.error;
						errEl.classList.remove('hidden');
					}
					return;
				}
				const mac = (m === 'device' ? devSel.value : macInput.value).trim();
				if (!topo.normMac(mac)) {
					errEl.textContent = t('Enter a valid MAC address.');
					errEl.classList.remove('hidden');
					return;
				}
				submitBtn.disabled = true;
				const res = await runConfigOp(() => callTopoSetNode(mac, role, label, parentSel.value), t('Saved.'));
				submitBtn.disabled = false;
				if (res && res.ok) {
					cfgAddOpen[role] = false;
					renderConfig();
				}
				else if (res && res.error) {
					errEl.textContent = res.error;
					errEl.classList.remove('hidden');
				}
			});

			addForm = h('div', { class: 'nt-cfg-add-form' }, [
				h('div', { class: 'nt-cfg-add-grid' }, [modeSel, devSel, macInput, portSel, portCustomInput, labelInput, parentSel]),
				h('div', { class: 'nt-cfg-row-actions' }, [errEl, submitBtn])
			]);
		}

		return h('section', { class: 'cbi-section nt-section' }, [
			h('div', { class: 'nt-section-head' }, [
				h('h3', null, [
					h('span', { class: 'nt-ico nt-topo-ico-sm', style: '--c:' + (isAp ? 'var(--nt-blue)' : 'var(--nt-accent)'), html: icon(isAp ? 'ap' : 'switch') }),
					h('span', { text: title }),
					h('span', { class: 'nt-count', text: String(totalCount) })
				]),
				toggleBtn
			]),
			h('div', { class: 'cbi-section-node nt-card nt-cfg-card' }, [
				h('p', { class: 'nt-cfg-descr', text: descr }),
				addForm,
				body
			])
		]);
	}

	function renderOverridesCard() {
		const entries = st.config.nodes.filter((n) => n.role === 'client');
		const toggleBtn = h('button', {
			type: 'button',
			class: 'cbi-button nt-cfg-btn-sm',
			html: icon(cfgAddOpen.client ? 'close' : 'plus') + '<span>' + topo.esc(cfgAddOpen.client ? t('Close') : t('Pin device')) + '</span>'
		});
		toggleBtn.addEventListener('click', () => {
			cfgAddOpen.client = !cfgAddOpen.client;
			renderConfig();
		});

		const body = h('div', { class: 'nt-cfg-list' });
		if (!entries.length) {
			body.appendChild(h('p', { class: 'nt-cfg-empty', text: t('No pinned device overrides yet. Use this to keep a wired device off the single-AP fallback or assign it to a specific AP or switch.') }));
		}
		else {
			entries.forEach((entry) => {
				const live = findLiveDevice(entry.mac);
				const labelInput = h('input', { type: 'text', class: 'cbi-input-text nt-cfg-input', maxlength: '48', placeholder: (live && live.hostname) || t('Label (optional)') });
				labelInput.value = entry.label;
				const parentSel = buildSelect(parentOptions(entry.mac, true), entry.parent, { class: 'cbi-input-select nt-cfg-select', 'aria-label': t('Connected to') });
				const saveBtn = h('button', { type: 'button', class: 'cbi-button cbi-button-apply nt-cfg-btn-sm', text: t('Save') });
				const delBtn = h('button', { type: 'button', class: 'cbi-button nt-cfg-btn-sm nt-cfg-btn-danger', 'aria-label': t('Remove'), title: t('Remove'), html: icon('trash') });
				saveBtn.addEventListener('click', async () => {
					saveBtn.disabled = true;
					await runConfigOp(() => callTopoSetNode(entry.mac, 'client', labelInput.value.trim(), parentSel.value), t('Saved.'));
					saveBtn.disabled = false;
				});
				delBtn.addEventListener('click', async () => {
					delBtn.disabled = true;
					await runConfigOp(() => callTopoDeleteNode(entry.mac), t('Removed.'));
				});
				body.appendChild(h('div', { class: 'nt-cfg-row' }, [
					h('div', { class: 'nt-cfg-row-id' }, [
						h('span', { class: 'nt-tag nt-tag-pin', text: t('Pinned') }),
						h('span', { class: 'nt-mono nt-cfg-meta', text: [entry.mac.toUpperCase(), live && live.hostname || ''].filter(Boolean).join(' · ') })
					]),
					h('div', { class: 'nt-cfg-row-fields' }, [labelInput, parentSel]),
					h('div', { class: 'nt-cfg-row-actions' }, [saveBtn, delBtn])
				]));
			});
		}

		let addForm = null;
		if (cfgAddOpen.client) {
			const pickOpts = discoveredPickerOptions(null, true);
			const devSel = buildSelect(
				pickOpts.length ? pickOpts : [{ value: '', label: t('No unconfigured devices available') }],
				pickOpts.length ? pickOpts[0].value : '',
				{ class: 'cbi-input-select nt-cfg-select', 'aria-label': t('Device') }
			);
			const labelInput = h('input', { type: 'text', class: 'cbi-input-text nt-cfg-input', maxlength: '48', placeholder: t('Label (optional)') });
			const parentSel = buildSelect(parentOptions(null, true), '', { class: 'cbi-input-select nt-cfg-select', 'aria-label': t('Connected to') });
			const submitBtn = h('button', { type: 'button', class: 'cbi-button cbi-button-apply nt-cfg-btn-sm', text: t('Pin device') });
			const errEl = h('span', { class: 'nt-cfg-inline-err hidden', role: 'alert' });
			submitBtn.addEventListener('click', async () => {
				errEl.classList.add('hidden');
				const mac = devSel.value.trim();
				if (!topo.normMac(mac)) {
					errEl.textContent = t('Select a discovered device first.');
					errEl.classList.remove('hidden');
					return;
				}
				submitBtn.disabled = true;
				const res = await runConfigOp(() => callTopoSetNode(mac, 'client', labelInput.value.trim(), parentSel.value), t('Saved.'));
				submitBtn.disabled = false;
				if (res && res.ok) {
					cfgAddOpen.client = false;
					renderConfig();
				}
				else if (res && res.error) {
					errEl.textContent = res.error;
					errEl.classList.remove('hidden');
				}
			});
			addForm = h('div', { class: 'nt-cfg-add-form' }, [
				h('div', { class: 'nt-cfg-add-grid' }, [devSel, labelInput, parentSel]),
				h('div', { class: 'nt-cfg-row-actions' }, [errEl, submitBtn])
			]);
		}

		return h('section', { class: 'cbi-section nt-section' }, [
			h('div', { class: 'nt-section-head' }, [
				h('h3', null, [
					h('span', { text: t('Device Overrides') }),
					h('span', { class: 'nt-count', text: String(entries.length) })
				]),
				toggleBtn
			]),
			h('div', { class: 'cbi-section-node nt-card nt-cfg-card' }, [addForm, body])
		]);
	}

	function renderConfig() {
		if (embedded) return;
		configViewEl.innerHTML = '';
		configViewEl.appendChild(cfgToastEl);

		if (!st.configAvailable) {
			configViewEl.appendChild(h('div', { class: 'cbi-section-node nt-card nt-cfg-card' }, [
				h('p', { class: 'nt-cfg-empty', text: t('Topology configuration backend is unavailable. Reload rpcd or reinstall luci-app-network-topology.') })
			]));
			return;
		}

		const fallbackChk = h('input', { type: 'checkbox', class: 'nt-cfg-checkbox' });
		fallbackChk.checked = !!st.config.settings.single_ap_fallback;
		const offlineChk = h('input', { type: 'checkbox', class: 'nt-cfg-checkbox' });
		offlineChk.checked = !!st.config.settings.show_offline;

		const saveSettings = async () => {
			fallbackChk.disabled = true;
			offlineChk.disabled = true;
			await runConfigOp(() => callTopoSetSettings(!!fallbackChk.checked, !!offlineChk.checked), t('Settings saved.'));
			fallbackChk.disabled = false;
			offlineChk.disabled = false;
		};
		fallbackChk.addEventListener('change', saveSettings);
		offlineChk.addEventListener('change', saveSettings);

		const settingsCard = h('section', { class: 'cbi-section nt-section' }, [
			h('div', { class: 'nt-section-head' }, [
				h('h3', { text: t('General Settings') })
			]),
			h('div', { class: 'cbi-section-node nt-card nt-cfg-card' }, [
				h('label', { class: 'nt-cfg-toggle' }, [
					fallbackChk,
					h('span', { class: 'nt-cfg-toggle-text' }, [
						h('span', { class: 'nt-cfg-toggle-title', text: t('Single-AP wireless fallback') }),
						h('span', { class: 'nt-cfg-toggle-sub', text: t('When exactly one Access Point is configured, group unmatched devices (unassigned or sharing its port) under it. Devices on the router\'s own Wi-Fi or other wired ports stay separate.') })
					])
				]),
				h('label', { class: 'nt-cfg-toggle' }, [
					offlineChk,
					h('span', { class: 'nt-cfg-toggle-text' }, [
						h('span', { class: 'nt-cfg-toggle-title', text: t('Show offline configured nodes') }),
						h('span', { class: 'nt-cfg-toggle-sub', text: t('Keep configured Access Points and Switches visible in the topology diagram while offline.') })
					])
				]),
				h('p', { class: 'nt-cfg-foot', text: t('Saved to /etc/config/network-topology and preserved across sysupgrade.') })
			])
		]);

		configViewEl.appendChild(settingsCard);
		configViewEl.appendChild(renderInfraConfigCard(
			'ap',
			t('Access Points'),
			t('Mark external APs by device MAC or dedicated router port. If an AP is the only device on its port, all other clients on that port group under it automatically.'),
			t('No access points configured yet.'),
			t('Add AP')
		));
		configViewEl.appendChild(renderInfraConfigCard(
			'switch',
			t('Switches'),
			t('Mark managed switches by MAC, or unmanaged switches by router port (e.g. lan2), then attach APs or pinned clients to them.'),
			t('No switches configured yet.'),
			t('Add switch')
		));
		configViewEl.appendChild(renderOverridesCard());
	}

	function setActiveTab(tab) {
		if (embedded) return;
		const next = tab === 'configuration' ? 'configuration' : 'topology';
		st.activeTab = next;
		const onCfg = next === 'configuration';
		tabBtnTopo.classList.toggle('is-active', !onCfg);
		tabBtnTopo.setAttribute('aria-selected', !onCfg ? 'true' : 'false');
		tabBtnCfg.classList.toggle('is-active', onCfg);
		tabBtnCfg.setAttribute('aria-selected', onCfg ? 'true' : 'false');
		topologyViewWrap.classList.toggle('hidden', onCfg);
		configViewEl.classList.toggle('hidden', !onCfg);
		if (onCfg) {
			topoPanel.stopFlows();
			renderConfig();
		}
		else {
			paintTopology();
			paintClients();
			topoPanel.scheduleWires();
		}
	}

	if (!embedded) {
		tabBtnTopo.addEventListener('click', () => setActiveTab('topology'));
		tabBtnCfg.addEventListener('click', () => setActiveTab('configuration'));
		syncTabBadge();
	}

	paintTopology();
	paintClients();

	/* ---- Lifecycle teardown & optional poll loop ---- */
	let destroyed = false;
	let wasConnected = !!root.isConnected;
	let rateGen = 0;
	let tabPane = null;
	let mo = null;

	const onTabActive = () => {
		if (!destroyed) topoPanel.scheduleWires();
	};

	function bindTabActivation() {
		if (!embedded || !root.parentNode) return;
		const p = root.parentNode;
		if (tabPane === p) return;
		if (tabPane && typeof tabPane.removeEventListener === 'function')
			tabPane.removeEventListener('cbi-tab-active', onTabActive);
		tabPane = null;
		if (typeof p.getAttribute === 'function' && p.getAttribute('data-tab') != null && typeof p.addEventListener === 'function') {
			tabPane = p;
			tabPane.addEventListener('cbi-tab-active', onTabActive);
		}
	}

	function cleanup() {
		if (destroyed) return;
		destroyed = true;
		if (usePoll) poll.remove(pollTick);
		if (cfgToastTimer) {
			if (typeof window.clearTimeout === 'function') window.clearTimeout(cfgToastTimer);
			cfgToastTimer = null;
		}
		document.removeEventListener('visibilitychange', onVisibility);
		if (tabPane) {
			if (typeof tabPane.removeEventListener === 'function')
				tabPane.removeEventListener('cbi-tab-active', onTabActive);
			tabPane = null;
		}
		topoPanel.destroy();
		if (mo) { mo.disconnect(); mo = null; }
	}

	const onVisibility = () => {
		rateGen++;
		deviceRates.reset();
		st.rateData = null;
		st.rateNext = 0;
		st.topoPrevDevs = null;
		st.topoRates = new Map();
		paintDeviceRates();
		paintTopology();
	};
	document.addEventListener('visibilitychange', onVisibility);

	async function pollTick() {
		if (destroyed) return;
		if (root.isConnected) {
			wasConnected = true;
			bindTabActivation();
		}
		else if (wasConnected) {
			cleanup();
			return;
		}
		else {
			return;
		}
		if (document.hidden) return;

		const tickIdx = st.slowTick++;
		const doSlow = (tickIdx % 5 === 0);

		const devProm = fetchFastDevs();
		const slowProm = doSlow
			? fetchSlowState({ hintsAt: st.hintsAt, topoBackendRetryAt: st.topoBackendRetryAt })
			: null;

		const fast = await devProm;
		if (destroyed || (wasConnected && !root.isConnected)) { cleanup(); return; }
		applyFastDevs(fast.allDevs, fast.allDevsAt);

		if (slowProm) {
			const slow = await slowProm;
			if (destroyed || (wasConnected && !root.isConnected)) { cleanup(); return; }
			applySlowFields(slow);
			syncTabBadge();
			recomputeDevices();
			if (st.editingMac == null) paintClients();
		}

		paintTopology();

		if (Date.now() >= st.rateNext) {
			const gen = rateGen;
			const sample = await readDeviceTraffic();
			if (destroyed || gen !== rateGen) return;
			if (!root.isConnected && wasConnected) {
				cleanup();
				return;
			}
			applyTrafficSample(sample, Date.now());
		}
	}

	if (typeof MutationObserver === 'function' && typeof document.getElementById === 'function') {
		const parentTarget = document.getElementById('maincontent') || document.body;
		if (parentTarget) {
			mo = new MutationObserver(() => {
				if (root.isConnected) {
					wasConnected = true;
					bindTabActivation();
				}
				else if (wasConnected) {
					cleanup();
				}
			});
			mo.observe(parentTarget, { childList: true, subtree: true });
		}
	}

	if (embedded) bindTabActivation();
	if (usePoll) poll.add(pollTick, 2);

	return {
		root,
		readDeviceTraffic,
		isDestroyed: () => destroyed,
		deviceCount: () => (Array.isArray(st.devices) ? st.devices.length : null),
		rateGen: () => rateGen,
		timing: () => ({
			hintsAt: st.hintsAt,
			topoBackendRetryAt: st.topoBackendRetryAt,
			rateNext: st.rateNext
		}),
		applySnapshot(snap) {
			if (destroyed || !snap) return;
			if (root.isConnected) {
				wasConnected = true;
				bindTabActivation();
			}
			applyFastDevs(snap.allDevs, snap.allDevsAt);
			if (snap.slow) {
				applySlowFields(snap.slow);
				syncTabBadge();
				recomputeDevices();
				if (st.editingMac == null) paintClients();
			}
			paintTopology();
			if (snap.rateSample !== undefined && snap.rateGen === rateGen)
				applyTrafficSample(snap.rateSample, snap.rateAt || Date.now());
		},
		destroy: cleanup
	};
}

return baseclass.extend({
	fetchInitial,
	fetchFastDevs,
	fetchSlowState,
	makeNlbwReader,
	createController
});
