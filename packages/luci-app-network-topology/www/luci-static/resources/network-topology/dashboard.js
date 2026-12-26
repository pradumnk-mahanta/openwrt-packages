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
		skipTopo ? Promise.resolve({ skipped: true }) : callTopo(() => callTopoRoutes())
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
		routesOut: sr[8]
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

	/* ---- Topology Panel ---- */
	const topoPanel = new topo.TopologyPanel({
		urls,
		renderAvatar: deviceAvatar,
		identify: (d) => brands.identify(d.hostname, d.macaddr),
		onFilter: (filter) => applyClientFilter(filter),
		onNavigate: (key) => { if (urls[key]) window.location.assign(urls[key]); }
	});
	root.appendChild(topoPanel.el);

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
	root.appendChild(clientsSection);

	const rateNodes = new Map();

	function matchesClientFilter(d, f) {
		if (!f) return true;
		if (f.type === 'ssid') return !!(f.ifname && d.wifi && d.wifiIfname === f.ifname);
		if (f.type === 'radio') return !!(d.wifi && Array.isArray(f.ifnames) && f.ifnames.indexOf(d.wifiIfname) >= 0);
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

		filtered.slice(0, limit).forEach((d) => {
			const id = brands.identify(d.hostname, d.macaddr);
			const kind = id.brand ? id.brand.n : (id.type ? t(TYPE_LABEL[id.type]) : null);
			const name = d.hostname || (kind ? t('%s device', kind) : t('Unknown device'));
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

			clientList.appendChild(h('li', { class: 'nt-list-item' }, [
				deviceAvatar(d, id),
				h('div', { class: 'nt-list-main' }, [
					h('span', { class: 'nt-list-title', text: name }),
					h('span', { class: 'nt-list-sub' }, [
						kind ? h('span', { class: 'nt-kind', text: kind }) : null,
						h('span', { class: 'nt-mono', text: d.ipaddr || d.ip6addr || '' })
					]),
					speeds
				]),
				h('div', { class: 'nt-list-aside' }, [
					h('span', { class: 'nt-mono nt-hide-sm', text: (d.macaddr || '').toUpperCase() }),
					h('span', { class: 'nt-tag-row' }, [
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
			devRates: st.topoRates,
			deviceRates: st.rateData ? st.rateData.rates : null
		});
		const macs = model.wired && Array.isArray(model.wired.macs) ? model.wired.macs : null;
		const nextKey = macs ? macs.join(',') : '';
		const changed = (!!macs !== !!st.wiredMacs) || nextKey !== st.wiredMacKey;
		st.wiredMacs = macs ? new Set(macs) : null;
		st.wiredMacKey = nextKey;
		topoPanel.render(model);
		if (changed && (st.clientFilter && st.clientFilter.type === 'wired' || st.scopeFilter === 'wired'))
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
			recomputeDevices();
			paintClients();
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
				recomputeDevices();
				paintClients();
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
