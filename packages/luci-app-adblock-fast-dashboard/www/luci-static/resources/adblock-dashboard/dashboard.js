/*
 * Shared RPC data layer, UI controller, and DOM renderer for
 * LuCI Adblock Fast Dashboard (Services -> Adblock Fast Dashboard).
 *
 * Read-only toward adblock-fast, dhcp, and system configs.
 * Strictly reads in-memory logread telemetry via luci.adblock_dashboard.
 * Only isolated custom device tags/labels (/etc/config/adblock-dashboard) are editable.
 */
'use strict';
'require baseclass';
'require rpc';
'require poll';
'require adblock-dashboard.model as model';

const POLL_INTERVAL_S = 10;
const SEARCH_DEBOUNCE_MS = 150;
const COLOR_SLOTS = 6;

const callStats = rpc.declare({
	object: 'luci.adblock_dashboard',
	method: 'stats',
	expect: { '': {} }
});

const callQuery = rpc.declare({
	object: 'luci.adblock_dashboard',
	method: 'query',
	params: ['page', 'page_size', 'search', 'status', 'device', 'tag', 'domain', 'allowlist', 'hide_noise'],
	expect: { '': {} }
});

const callSearchRamLog = rpc.declare({
	object: 'luci.adblock_dashboard',
	method: 'search_ram_log',
	params: ['page', 'page_size', 'search', 'status', 'device', 'tag', 'domain', 'allowlist', 'hide_noise', 'force', 'job_id', 'cancel'],
	expect: { '': {} }
});

const callTags = rpc.declare({
	object: 'luci.adblock_dashboard',
	method: 'tags',
	expect: { '': {} }
});

const callSetDeviceTags = rpc.declare({
	object: 'luci.adblock_dashboard',
	method: 'set_device_tags',
	params: ['key', 'mac', 'ip', 'label', 'tags'],
	expect: { '': {} }
});

const callDeleteDeviceTags = rpc.declare({
	object: 'luci.adblock_dashboard',
	method: 'delete_device_tags',
	params: ['key'],
	expect: { '': {} }
});

function cssUrl() {
	const base = (typeof L !== 'undefined' && L.resource) ? L.resource('adblock-dashboard/dashboard.css') : '/luci-static/resources/adblock-dashboard/dashboard.css';
	const ver = (typeof L !== 'undefined' && L.env && L.env.resource_version) ? ('?v=' + encodeURIComponent(L.env.resource_version)) : '';
	return base + ver;
}

function warmCss() {
	if (typeof window !== 'undefined' && typeof window.fetch === 'function') {
		try {
			return Promise.resolve(window.fetch(cssUrl(), { credentials: 'same-origin' })).catch(() => null);
		}
		catch (e) {
			return Promise.resolve(null);
		}
	}
	return Promise.resolve(null);
}

function el(tag, attrs, children) {
	const node = document.createElement(tag);
	if (attrs && typeof attrs === 'object') {
		for (const k of Object.keys(attrs)) {
			const v = attrs[k];
			if (v == null || v === false) continue;
			if (k === 'class') node.className = String(v);
			else if (k === 'text') node.textContent = String(v);
			else if (k === 'title') node.setAttribute('title', String(v));
			else if (k === 'value') node.value = String(v);
			else if (k === 'disabled') {
				node.disabled = Boolean(v);
				if (v) node.setAttribute('disabled', 'disabled');
			}
			else if (k.startsWith('on') && typeof v === 'function') {
				node.addEventListener(k.slice(2).toLowerCase(), v);
			}
			else {
				node.setAttribute(k, v === true ? k : String(v));
			}
		}
	}
	if (children != null) {
		const list = Array.isArray(children) ? children : [children];
		for (const child of list) {
			if (child == null || child === false) continue;
			if (typeof child === 'string' || typeof child === 'number') {
				node.appendChild(document.createTextNode(String(child)));
			}
			else {
				node.appendChild(child);
			}
		}
	}
	return node;
}

function fetchStats() {
	return Promise.resolve().then(() => callStats()).catch(() => null);
}

function fetchQuery(params) {
	const p = params || {};
	return Promise.resolve().then(() => callQuery(
		p.page || 1,
		model.PAGE_SIZE,
		p.search || '',
		p.status || 'all',
		p.device || '',
		p.tag || '',
		p.domain || '',
		p.allowlist || 'all',
		p.hide_noise === undefined ? true : !!p.hide_noise
	)).then(
		(res) => {
			if (!res || typeof res !== 'object' || !res.meta || !res.summary) {
				return { data: null, error: 'RPCD returned an empty response (check logread -e rpcd or test ubus call luci.adblock_dashboard query).' };
			}
			return { data: res, error: null };
		},
		(err) => ({ data: null, error: (err && (err.message || String(err))) || 'RPC call failed' })
	);
}

function fetchRamSearch(params) {
	const p = params || {};
	return Promise.resolve().then(() => callSearchRamLog(
		p.page || 1,
		model.PAGE_SIZE,
		p.search || '',
		p.status || 'all',
		p.device || '',
		p.tag || '',
		p.domain || '',
		p.allowlist || 'all',
		p.hide_noise === undefined ? true : !!p.hide_noise,
		!!p.force,
		p.job_id || '',
		!!p.cancel
	)).then(
		(res) => {
			if (!res || typeof res !== 'object' || !res.meta) {
				return { data: null, error: 'RPCD returned an empty response while searching the full RAM log.' };
			}
			return { data: res, error: null };
		},
		(err) => ({ data: null, error: (err && (err.message || String(err))) || 'Full RAM log search failed' })
	);
}

function cancelRamJob(jobId) {
	if (!jobId) return;
	try {
		Promise.resolve().then(() => callSearchRamLog(
			1, model.PAGE_SIZE, '', 'all', '', '', '', 'all', true, false, jobId, true
		)).catch(() => {});
	}
	catch (_e) {}
}

function fetchInitial() {
	return Promise.all([
		warmCss(),
		fetchQuery({ page: 1, status: 'all', allowlist: 'all', hide_noise: true }),
		Promise.resolve().then(() => callTags()).catch(() => ({ devices: [] }))
	]).then(([, queryRes, tagData]) => ({
		queryData: queryRes ? queryRes.data : null,
		queryError: queryRes ? queryRes.error : null,
		tagData: tagData || { devices: [] }
	}));
}

function createController(initial, opts) {
	opts = opts || {};
	const usePoll = opts.usePoll !== false;

	const state = {
		filters: {
			page: 1,
			search: '',
			status: 'all',
			device: '',
			tag: '',
			domain: '',
			allowlist: 'all',
			hide_noise: true
		},
		topTab: 'queries',
		allowlistOpen: false,
		autoRefresh: true,
		modalOpen: false,
		active: opts.initialActive !== false,
		loading: false,
		data: (initial && initial.queryData) || null,
		savedTags: (initial && initial.tagData && Array.isArray(initial.tagData.devices)) ? initial.tagData.devices : [],
		error: (initial && initial.queryError) || null,
		ramMode: false,
		ramLoading: false,
		ramData: null,
		ramError: null,
		ramPage: 1,
		ramReqSeq: 0,
		ramJobId: '',
		ramPhase: '',
		ramElapsed: 0,
		ramPollTimer: null,
		destroyed: false,
		wasConnected: false,
		reqSeq: 0,
		searchTimer: null
	};

	const root = el('div', { class: 'abfd-root' });
	// Keep stylesheet scoped inside #view root rather than mutating <head>.
	const styleLink = el('link', { rel: 'stylesheet', href: cssUrl() });
	root.appendChild(styleLink);

	// Header
	const livePill = el('span', { class: 'abfd-meta-pill is-live' });
	const liveDot = el('span', { class: 'abfd-meta-dot' });
	const liveText = el('span', { text: 'Live' });
	livePill.appendChild(liveDot);
	livePill.appendChild(liveText);

	const ramPill = el('span', { class: 'abfd-meta-pill', text: 'RAM log' });
	const sourcePill = el('span', { class: 'abfd-meta-pill hidden' });
	const updatedEl = el('span', { class: 'abfd-updated' });

	const autoBtn = el('button', {
		type: 'button',
		class: 'cbi-button',
		text: 'Pause',
		onClick: () => {
			state.autoRefresh = !state.autoRefresh;
			renderHeader();
		}
	});

	const refreshBtn = el('button', {
		type: 'button',
		class: 'cbi-button',
		text: 'Refresh',
		onClick: () => reload({ keepPage: true })
	});

	const tagsBtn = el('button', {
		type: 'button',
		class: 'cbi-button cbi-button-action',
		text: 'Manage Tags',
		onClick: () => openModal()
	});

	const header = el('div', { class: 'abfd-header' }, [
		el('div', { class: 'abfd-title-group' }, [
			el('h2', { text: 'Adblock Fast Dashboard' }),
			livePill,
			sourcePill,
			ramPill
		]),
		el('div', { class: 'abfd-controls' }, [
			updatedEl,
			autoBtn,
			refreshBtn,
			tagsBtn
		])
	]);

	// Status Banner
	const bannerEl = el('div', { class: 'abfd-banner hidden' });

	// KPI Cards
	const kpiTotal = makeKpiCard('total', 'Total Queries', 'All logged queries', () => setStatus('all'));
	const kpiAllowed = makeKpiCard('allowed', 'Allowed', '0.0% of total', () => setStatus(state.filters.status === 'allowed' ? 'all' : 'allowed'));
	const kpiBlocked = makeKpiCard('blocked', 'Blocked', '0.0% of total', () => setStatus(state.filters.status === 'blocked' ? 'all' : 'blocked'));
	const kpiRewritten = makeKpiCard('rewritten', 'Rewritten', '0.0% of total', () => setStatus(state.filters.status === 'rewritten' ? 'all' : 'rewritten'));

	const kpiGrid = el('div', { class: 'abfd-kpi-grid' }, [
		kpiTotal.el,
		kpiAllowed.el,
		kpiBlocked.el,
		kpiRewritten.el
	]);

	// Insights Grid (Top Queries & Top Devices)
	const topTabAll = el('button', { type: 'button', class: 'abfd-tab-btn is-active', text: 'All', onClick: () => setTopTab('queries') });
	const topTabBlocked = el('button', { type: 'button', class: 'abfd-tab-btn', text: 'Blocked', onClick: () => setTopTab('blocked') });
	const topTabRewritten = el('button', { type: 'button', class: 'abfd-tab-btn', text: 'Rewritten', onClick: () => setTopTab('rewritten') });
	const topListEl = el('div', { class: 'abfd-rank-list' });
	const clientsListEl = el('div', { class: 'abfd-rank-list' });

	const insightsGrid = el('div', { class: 'abfd-insights-grid' }, [
		el('div', { class: 'cbi-section-node abfd-card' }, [
			el('div', { class: 'abfd-section-head' }, [
				el('span', { class: 'abfd-title-group' }, [
					el('h3', { text: 'Top Queries' }),
					el('span', { class: 'abfd-meta-pill', text: 'Full session' })
				]),
				el('div', { class: 'abfd-tab-group' }, [topTabAll, topTabBlocked, topTabRewritten])
			]),
			topListEl
		]),
		el('div', { class: 'cbi-section-node abfd-card' }, [
			el('div', { class: 'abfd-section-head' }, [
				el('h3', { text: 'Top Devices' }),
				el('span', { class: 'abfd-meta-pill', text: 'Full session' })
			]),
			clientsListEl
		])
	]);

	// Device Tags & Read-Only Allow List card
	const tagStripEl = el('div', { class: 'abfd-chip-strip' });
	const allowToggleBtn = el('button', {
		type: 'button',
		class: 'cbi-button',
		text: 'Allow List (0)',
		onClick: () => {
			state.allowlistOpen = !state.allowlistOpen;
			renderAllowlist();
		}
	});
	const allowOnlyBtn = el('button', {
		type: 'button',
		class: 'abfd-chip is-allowlisted',
		text: 'Allow-listed only',
		onClick: () => {
			state.filters.allowlist = state.filters.allowlist === 'only' ? 'all' : 'only';
			state.filters.page = 1;
			renderFilterControls();
			reload();
		}
	});
	const allowBodyEl = el('div', { class: 'abfd-allowlist-body hidden' });

	const filterCard = el('div', { class: 'cbi-section-node abfd-card' }, [
		el('div', { class: 'abfd-section-head' }, [
			el('h3', { text: 'Device Tags & Allow List' }),
			el('div', { class: 'abfd-chip-strip' }, [
				allowOnlyBtn,
				allowToggleBtn
			])
		]),
		tagStripEl,
		allowBodyEl
	]);

	// Query Log Table Card
	const searchInput = el('input', {
		type: 'text',
		class: 'cbi-input-text abfd-search-input',
		placeholder: 'Search device, tag, IP, domain, response, status (e.g. tag:iot status:blocked)...',
		'aria-label': 'Search DNS queries'
	});
	const searchClearBtn = el('button', {
		type: 'button',
		class: 'abfd-search-clear hidden',
		title: 'Clear search',
		'aria-label': 'Clear search',
		text: '×',
		onClick: () => {
			searchInput.value = '';
			applySearch('');
		}
	});

	searchInput.addEventListener('input', () => {
		const val = searchInput.value || '';
		searchClearBtn.classList.toggle('hidden', !val);
		if (state.searchTimer) clearTimeout(state.searchTimer);
		state.searchTimer = setTimeout(() => {
			state.searchTimer = null;
			applySearch(val);
		}, SEARCH_DEBOUNCE_MS);
	});

	const chipAll = makeStatusChip('All', 'all');
	const chipAllowed = makeStatusChip('Allowed', 'allowed', 'is-allowed');
	const chipBlocked = makeStatusChip('Blocked', 'blocked', 'is-blocked');
	const chipRewritten = makeStatusChip('Rewritten', 'rewritten', 'is-rewritten');
	const chipAllowlisted = el('button', {
		type: 'button',
		class: 'abfd-chip is-allowlisted',
		text: 'Allow-listed',
		onClick: () => {
			state.filters.allowlist = state.filters.allowlist === 'only' ? 'all' : 'only';
			state.filters.page = 1;
			renderFilterControls();
			reload();
		}
	});
	const chipHideNoise = el('button', {
		type: 'button',
		class: 'abfd-chip',
		text: 'Hide PTR / localhost',
		title: 'Hide reverse DNS (PTR / in-addr.arpa / ip6.arpa) and localhost queries from the table',
		onClick: () => {
			state.filters.hide_noise = !state.filters.hide_noise;
			state.filters.page = 1;
			renderFilterControls();
			reload();
		}
	});

	const activeFiltersEl = el('div', { class: 'abfd-active-filters hidden' });
	const tbody = el('tbody');
	const table = el('table', { class: 'abfd-table' }, [
		el('thead', {}, [
			el('tr', {}, [
				el('th', { text: 'Device' }),
				el('th', { text: 'URL' }),
				el('th', { text: 'Response' }),
				el('th', { text: 'Status' })
			])
		]),
		tbody
	]);

	const rangeEl = el('span', { text: 'Showing 0 queries' });
	const firstBtn = el('button', { type: 'button', class: 'cbi-button', text: '« First', onClick: () => goPage(1) });
	const prevBtn = el('button', { type: 'button', class: 'cbi-button', text: '‹ Prev', onClick: () => goPage((state.ramMode ? state.ramPage : state.filters.page) - 1) });
	const pageInfoEl = el('span', { class: 'abfd-page-info', text: 'Page 1 of 1' });
	const nextBtn = el('button', { type: 'button', class: 'cbi-button', text: 'Next ›', onClick: () => goPage((state.ramMode ? state.ramPage : state.filters.page) + 1) });
	const lastBtn = el('button', { type: 'button', class: 'cbi-button', text: 'Last »', onClick: () => {
		const meta = state.ramMode ? (state.ramData && state.ramData.meta) : (state.data && state.data.meta);
		goPage((meta && meta.total_pages) || 1);
	} });

	const tableWindowPill = el('span', { class: 'abfd-meta-pill hidden' });
	const ramSearchBtn = el('button', {
		type: 'button',
		class: 'cbi-button hidden',
		text: 'Search full RAM log',
		title: 'Scan the full in-memory dnsmasq log (zero flash writes) for older queries matching the current filter',
		onClick: () => runRamSearch({ page: 1, force: state.ramMode })
	});
	const backToLiveBtn = el('button', {
		type: 'button',
		class: 'cbi-button hidden',
		text: 'Back to live',
		title: 'Return to live buffered rows and resume auto-refresh',
		onClick: () => {
			exitRamMode();
			renderTable();
		}
	});
	const tableCard = el('section', { class: 'cbi-section' }, [
		el('div', { class: 'cbi-section-node abfd-card' }, [
			el('div', { class: 'abfd-section-head' }, [
				el('h3', { text: 'DNS Query Log' }),
				el('div', { class: 'abfd-controls' }, [tableWindowPill, ramSearchBtn, backToLiveBtn])
			]),
			el('div', { class: 'abfd-toolbar' }, [
				el('div', { class: 'abfd-toolbar-row' }, [
					el('div', { class: 'abfd-search-wrap' }, [searchInput, searchClearBtn]),
					el('div', { class: 'abfd-chip-strip' }, [
						chipAll, chipAllowed, chipBlocked, chipRewritten, chipAllowlisted, chipHideNoise
					])
				]),
				activeFiltersEl
			]),
			el('div', { class: 'abfd-table-wrap' }, [table]),
			el('div', { class: 'abfd-pagination' }, [
				rangeEl,
				el('div', { class: 'abfd-page-btns' }, [firstBtn, prevBtn, pageInfoEl, nextBtn, lastBtn])
			])
		])
	]);

	// Manage Device Tags Modal
	const modalBackdrop = el('div', { class: 'abfd-modal-backdrop hidden' });
	const modalDeviceSelect = el('select', { class: 'cbi-input-select' });
	const modalMacInput = el('input', { type: 'text', class: 'cbi-input-text abfd-mono', placeholder: 'aa:bb:cc:dd:ee:ff' });
	const modalIpInput = el('input', { type: 'text', class: 'cbi-input-text abfd-mono', placeholder: '192.168.1.50' });
	const modalLabelInput = el('input', { type: 'text', class: 'cbi-input-text', placeholder: 'Optional friendly name (e.g. Living Room TV)' });
	const modalTagsInput = el('input', { type: 'text', class: 'cbi-input-text', placeholder: 'Comma-separated tags (e.g. IoT, Media, Kids)' });
	const modalErrEl = el('div', { class: 'abfd-form-err hidden' });
	const modalSavedList = el('div', { class: 'abfd-saved-list' });

	modalDeviceSelect.addEventListener('change', () => {
		const id = modalDeviceSelect.value;
		if (!id) return;
		const dev = findDevice(id);
		if (!dev) return;
		modalMacInput.value = dev.mac || '';
		modalIpInput.value = dev.ip || '';
		const saved = findSavedTag(dev.mac || dev.ip || dev.id);
		modalLabelInput.value = saved ? (saved.label || '') : (dev.source === 'custom' ? dev.name : '');
		modalTagsInput.value = (saved && saved.tags ? saved.tags : (dev.tags || [])).join(', ');
		modalErrEl.classList.add('hidden');
	});

	const modalSaveBtn = el('button', {
		type: 'button',
		class: 'cbi-button cbi-button-apply',
		text: 'Save Device Tags',
		onClick: () => saveModalTags()
	});

	const modalEl = el('div', { class: 'abfd-modal' }, [
		el('div', { class: 'abfd-modal-head' }, [
			el('h3', { text: 'Manage Device Tags & Groups' }),
			el('button', { type: 'button', class: 'cbi-button', text: 'Close', onClick: () => closeModal() })
		]),
		el('div', { class: 'abfd-sub', text: 'Stored separately in /etc/config/adblock-dashboard. Your adblock-fast and dhcp configs are never modified.' }),
		el('div', { class: 'abfd-form-grid' }, [
			el('div', { class: 'abfd-field abfd-field-full' }, [
				el('label', { text: 'Pick discovered device' }),
				modalDeviceSelect
			]),
			el('div', { class: 'abfd-field' }, [
				el('label', { text: 'MAC address (preferred key)' }),
				modalMacInput
			]),
			el('div', { class: 'abfd-field' }, [
				el('label', { text: 'IP address (fallback key)' }),
				modalIpInput
			]),
			el('div', { class: 'abfd-field abfd-field-full' }, [
				el('label', { text: 'Custom display label (optional)' }),
				modalLabelInput
			]),
			el('div', { class: 'abfd-field abfd-field-full' }, [
				el('label', { text: 'Tags / groups (comma-separated, max 8)' }),
				modalTagsInput
			])
		]),
		modalErrEl,
		el('div', { class: 'abfd-controls' }, [modalSaveBtn]),
		el('div', { class: 'abfd-section-head' }, [el('h3', { text: 'Saved Custom Devices' })]),
		modalSavedList
	]);

	modalBackdrop.appendChild(modalEl);
	modalBackdrop.addEventListener('click', (ev) => {
		if (ev && ev.target === modalBackdrop) closeModal();
	});

	root.appendChild(header);
	root.appendChild(bannerEl);
	root.appendChild(kpiGrid);
	root.appendChild(insightsGrid);
	root.appendChild(filterCard);
	root.appendChild(tableCard);
	root.appendChild(modalBackdrop);

	function makeKpiCard(kind, title, subText, onClick) {
		const valEl = el('div', { class: 'abfd-kpi-val', text: '0' });
		const subEl = el('div', { class: 'abfd-kpi-sub', text: subText });
		const card = el('button', {
			type: 'button',
			class: 'abfd-kpi abfd-kpi-' + kind,
			onClick
		}, [
			el('div', { class: 'abfd-kpi-label' }, [
				el('span', { class: 'abfd-kpi-dot' }),
				el('span', { text: title })
			]),
			valEl,
			subEl
		]);
		return { el: card, valEl, subEl };
	}

	function makeStatusChip(label, value, toneClass) {
		return el('button', {
			type: 'button',
			class: 'abfd-chip' + (toneClass ? (' ' + toneClass) : ''),
			'data-status': value,
			text: label,
			onClick: () => setStatus(value)
		});
	}

	function findDevice(id) {
		const list = (state.data && state.data.devices) || [];
		return list.find((d) => d && (d.id === id || d.ip === id || d.mac === id)) || null;
	}

	function findSavedTag(key) {
		const k = String(key || '').toLowerCase();
		return state.savedTags.find((r) => r && (String(r.id || '').toLowerCase() === k || String(r.mac || '').toLowerCase() === k || String(r.ip || '').toLowerCase() === k)) || null;
	}

	function applySearch(val) {
		const next = String(val || '');
		if (state.filters.search === next) return;
		state.filters.search = next;
		state.filters.page = 1;
		renderFilterControls();
		reload();
	}

	function setStatus(status) {
		state.filters.status = status || 'all';
		state.filters.page = 1;
		renderFilterControls();
		reload();
	}

	function setTopTab(tab) {
		state.topTab = tab;
		renderInsights();
	}

	function toggleDeviceFilter(id) {
		state.filters.device = state.filters.device === id ? '' : id;
		state.filters.page = 1;
		renderFilterControls();
		reload();
	}

	function toggleTagFilter(tag) {
		state.filters.tag = state.filters.tag === tag ? '' : tag;
		state.filters.page = 1;
		renderFilterControls();
		reload();
	}

	function toggleDomainFilter(domain) {
		state.filters.domain = state.filters.domain === domain ? '' : domain;
		state.filters.page = 1;
		renderFilterControls();
		reload();
	}

	function clearFilterKind(kind) {
		if (kind === 'status') state.filters.status = 'all';
		else if (kind === 'allowlist') state.filters.allowlist = 'all';
		else if (kind === 'hide_noise') state.filters.hide_noise = false;
		else if (kind === 'device') state.filters.device = '';
		else if (kind === 'tag') state.filters.tag = '';
		else if (kind === 'domain') state.filters.domain = '';
		else if (kind === 'search') {
			state.filters.search = '';
			searchInput.value = '';
			searchClearBtn.classList.add('hidden');
		}
		state.filters.page = 1;
		renderFilterControls();
		reload();
	}

	function clearAllFilters() {
		state.filters.status = 'all';
		state.filters.allowlist = 'all';
		state.filters.hide_noise = false;
		state.filters.device = '';
		state.filters.tag = '';
		state.filters.domain = '';
		state.filters.search = '';
		state.filters.page = 1;
		searchInput.value = '';
		searchClearBtn.classList.add('hidden');
		renderFilterControls();
		reload();
	}

	function hasActiveQueryFilter() {
		const f = state.filters;
		return Boolean(
			f.device || f.tag || f.domain ||
			(f.status && f.status !== 'all') ||
			(f.allowlist && f.allowlist !== 'all') ||
			(f.search && f.search.trim())
		);
	}

	function clearRamPollTimer() {
		if (state.ramPollTimer) {
			clearTimeout(state.ramPollTimer);
			state.ramPollTimer = null;
		}
	}

	function exitRamMode() {
		clearRamPollTimer();
		const activeJob = state.ramJobId;
		state.ramJobId = '';
		state.ramPhase = '';
		state.ramElapsed = 0;
		state.ramReqSeq++;
		state.ramMode = false;
		state.ramLoading = false;
		state.ramData = null;
		state.ramError = null;
		state.ramPage = 1;
		if (activeJob)
			cancelRamJob(activeJob);
	}

	function runRamSearch(opts) {
		if (state.destroyed) return Promise.resolve();
		const o = opts || {};
		const page = Math.max(1, Number(o.page) || 1);
		const pollJobId = o.job_id || '';
		clearRamPollTimer();
		if (!pollJobId && state.ramJobId) {
			cancelRamJob(state.ramJobId);
			state.ramJobId = '';
		}
		const seq = ++state.ramReqSeq;
		state.ramMode = true;
		state.ramLoading = true;
		state.ramError = null;
		state.ramPage = page;
		if (!pollJobId) {
			state.ramPhase = 'scanning';
			state.ramElapsed = 0;
		}
		renderTable();
		return fetchRamSearch(Object.assign({}, state.filters, {
			page,
			force: !!o.force,
			job_id: pollJobId,
			cancel: false
		})).then((res) => {
			if (state.destroyed || seq !== state.ramReqSeq) return;
			const meta = res && res.data && res.data.meta;
			if (meta && meta.state === 'running' && meta.job_id) {
				state.ramLoading = true;
				state.ramJobId = meta.job_id;
				state.ramPhase = meta.phase || 'scanning';
				state.ramElapsed = Number(meta.elapsed_s) || 0;
				state.ramError = null;
				renderTable();
				state.ramPollTimer = setTimeout(() => {
					state.ramPollTimer = null;
					if (state.destroyed || seq !== state.ramReqSeq || !state.ramMode) return;
					runRamSearch({ page, force: false, job_id: meta.job_id });
				}, 1000);
				return;
			}
			state.ramLoading = false;
			state.ramJobId = '';
			state.ramPhase = '';
			state.ramElapsed = 0;
			if (meta && meta.state === 'error') {
				state.ramError = meta.error || 'Full RAM log search failed.';
			}
			else if (res && res.data) {
				state.ramData = res.data;
				state.ramError = null;
				if (meta && meta.page) state.ramPage = meta.page;
			}
			else {
				state.ramError = (res && res.error) || 'Full RAM log search failed.';
			}
			renderTable();
		});
	}

	function goPage(p) {
		if (state.ramMode) {
			const tp = (state.ramData && state.ramData.meta && state.ramData.meta.total_pages) || 1;
			const next = Math.max(1, Math.min(tp, p));
			if (next === state.ramPage && !state.ramError) return;
			runRamSearch({ page: next, force: false });
			return;
		}
		const tp = (state.data && state.data.meta && state.data.meta.total_pages) || 1;
		const next = Math.max(1, Math.min(tp, p));
		if (next === state.filters.page) return;
		state.filters.page = next;
		reload({ keepPage: true });
	}

	function renderHeader() {
		const meta = (state.data && state.data.meta) || {};
		livePill.classList.toggle('is-live', state.autoRefresh);
		liveText.textContent = state.autoRefresh ? 'Live' : 'Paused';
		autoBtn.textContent = state.autoRefresh ? 'Pause' : 'Resume';
		ramPill.textContent = 'RAM buffer: ' + (meta.log_size || 64) + ' KiB';

		if (!meta.source) {
			sourcePill.classList.add('hidden');
		}
		else {
			sourcePill.classList.remove('hidden');
			sourcePill.classList.toggle('is-live', meta.source === 'collector');
			sourcePill.classList.toggle('is-warn', meta.source === 'fallback');
			sourcePill.classList.toggle('is-info', meta.source === 'backfilling');
			if (meta.source === 'collector') {
				const buffered = model.formatNumber(meta.rows_buffered || 0);
				sourcePill.textContent = 'Collector · ' + buffered + ' rows';
				sourcePill.setAttribute('title', 'Full-session counters with latest ' + buffered + ' searchable rows in RAM (zero flash writes)');
			}
			else if (meta.source === 'backfilling') {
				sourcePill.textContent = 'Backfilling…';
				sourcePill.setAttribute('title', 'Reading existing RAM log buffer once at nice 19 before live streaming');
			}
			else {
				sourcePill.textContent = 'Fallback (12k lines)';
				sourcePill.setAttribute('title', 'Collector daemon unavailable; showing bounded logread fallback');
			}
		}

		const t = model.formatUpdatedTime(meta.updated_at);
		updatedEl.textContent = t ? ('Updated ' + t) : '';
	}

	function renderBanner() {
		const meta = (state.data && state.data.meta) || {};
		const notes = [];

		if (state.error) {
			notes.push(el('div', {}, [el('strong', { text: 'RPC error: ' }), state.error]));
		}
		else if (!state.data) {
			notes.push(el('div', {}, [el('strong', { text: 'Unavailable: ' }), 'Could not reach luci.adblock_dashboard RPCD backend.']));
		}
		else {
			if (!meta.installed) {
				notes.push(el('div', {}, [el('strong', { text: 'adblock-fast config not detected: ' }), 'Showing live dnsmasq RAM logs only.']));
			}
			else if (!meta.enabled) {
				notes.push(el('div', {}, [el('strong', { text: 'adblock-fast is disabled. ' }), 'Query logs below reflect current dnsmasq traffic.']));
			}
			if (meta.dns && !String(meta.dns).startsWith('dnsmasq')) {
				notes.push(el('div', {}, [
					el('strong', { text: 'DNS backend: ' }),
					meta.dns + '. This dashboard parses in-memory dnsmasq logs.'
				]));
			}
			if (meta.logqueries === 'off') {
				notes.push(el('div', {}, [
					el('strong', { text: 'DNS query logging is disabled. ' }),
					'Enable ',
					el('code', { text: "dhcp.@dnsmasq[0].logqueries='1'" }),
					' and restart dnsmasq to populate in-memory stats. For a larger RAM-only history window, increase ',
					el('code', { text: 'system.@system[0].log_size' }),
					' (no flash writes).'
				]));
			}
			else if (meta.log_ok === false) {
				notes.push(el('div', {}, [el('strong', { text: 'logread unavailable: ' }), 'Unable to read in-memory dnsmasq logs.']));
			}
			else if (meta.source === 'fallback') {
				notes.push(el('div', {}, [
					el('strong', { text: 'Collector unavailable (fallback mode): ' }),
					'Showing only the latest 12,000 log lines. Check ',
					el('code', { text: '/etc/init.d/adblock-dashboard status' }),
					' to restore full streaming counts.'
				]));
			}
			else if (meta.source === 'backfilling') {
				notes.push(el('div', {}, [
					el('strong', { text: 'Backfilling RAM log: ' }),
					'Counts are updating progressively in the background before live streaming begins.'
				]));
			}
			else if (meta.truncated && meta.source !== 'collector') {
				notes.push(el('div', {}, [
					'Showing the newest in-memory entries (buffer limit reached; RAM log size ',
					String(meta.log_size || 64),
					' KiB).'
				]));
			}
		}

		if (notes.length) {
			bannerEl.replaceChildren(...notes);
			bannerEl.classList.remove('hidden');
		}
		else {
			bannerEl.classList.add('hidden');
		}
	}

	function renderKpis() {
		const s = (state.data && state.data.summary) || { total: 0, allowed: 0, blocked: 0, rewritten: 0 };
		const meta = (state.data && state.data.meta) || {};
		kpiTotal.valEl.textContent = model.formatNumber(s.total);
		if (meta.source === 'collector') {
			const buffered = model.formatNumber(meta.rows_buffered || 0);
			const cap = meta.max_rows ? (' / ' + model.formatNumber(meta.max_rows)) : '';
			kpiTotal.subEl.textContent = 'Full session · table keeps latest ' + buffered + cap;
		}
		else if (meta.source === 'backfilling')
			kpiTotal.subEl.textContent = 'Backfilling RAM log…';
		else if (meta.source === 'fallback')
			kpiTotal.subEl.textContent = 'Fallback: last 12k lines';
		else
			kpiTotal.subEl.textContent = 'In-memory log window';
		kpiAllowed.valEl.textContent = model.formatNumber(s.allowed);
		kpiAllowed.subEl.textContent = model.formatPct(s.allowed, s.total) + ' of total';
		kpiBlocked.valEl.textContent = model.formatNumber(s.blocked);
		kpiBlocked.subEl.textContent = model.formatPct(s.blocked, s.total) + ' of total';
		kpiRewritten.valEl.textContent = model.formatNumber(s.rewritten);
		kpiRewritten.subEl.textContent = model.formatPct(s.rewritten, s.total) + ' of total';

		kpiTotal.el.classList.toggle('is-active', state.filters.status === 'all');
		kpiAllowed.el.classList.toggle('is-active', state.filters.status === 'allowed');
		kpiBlocked.el.classList.toggle('is-active', state.filters.status === 'blocked');
		kpiRewritten.el.classList.toggle('is-active', state.filters.status === 'rewritten');
	}

	function renderInsights() {
		topTabAll.classList.toggle('is-active', state.topTab === 'queries');
		topTabBlocked.classList.toggle('is-active', state.topTab === 'blocked');
		topTabRewritten.classList.toggle('is-active', state.topTab === 'rewritten');

		const top = (state.data && state.data.top) || {};
		const list = top[state.topTab] || [];
		if (!list.length) {
			topListEl.replaceChildren(el('div', { class: 'abfd-empty', text: 'No matching queries in RAM buffer.' }));
		}
		else {
			const max = Math.max(1, list[0].count || 1);
			const barTone = state.topTab === 'blocked' ? 'is-blocked' : (state.topTab === 'rewritten' ? 'is-rewritten' : 'is-allowed');
			topListEl.replaceChildren(...list.map((item) => {
				const pct = Math.max(4, Math.round((item.count * 100) / max));
				return el('button', {
					type: 'button',
					class: 'abfd-rank-row',
					title: 'Filter by ' + item.domain,
					onClick: () => toggleDomainFilter(item.domain)
				}, [
					el('span', { class: 'abfd-rank-bar ' + barTone, style: 'width:' + pct + '%' }),
					el('span', { class: 'abfd-rank-main' }, [
						el('span', { class: 'abfd-rank-label abfd-mono', text: item.domain }),
						item.allowlisted ? el('span', { class: 'abfd-allow-badge', text: 'allow-listed' }) : null
					]),
					el('span', { class: 'abfd-rank-count', text: model.formatNumber(item.count) })
				]);
			}));
		}

		const clients = top.clients || [];
		if (!clients.length) {
			clientsListEl.replaceChildren(el('div', { class: 'abfd-empty', text: 'No devices seen yet.' }));
		}
		else {
			const maxC = Math.max(1, clients[0].total || 1);
			clientsListEl.replaceChildren(...clients.map((cli) => {
				const pct = Math.max(4, Math.round((cli.total * 100) / maxC));
				const cIdx = model.hashColorIndex(cli.id, COLOR_SLOTS);
				const tagPills = (cli.tags || []).slice(0, 2).map((t) => el('span', { class: 'abfd-user-tag', text: t }));
				const blockedCount = Math.max(0, Number(cli.blocked) || 0);
				const allowedCount = Math.max(0, (Number(cli.total) || 0) - blockedCount);
				const countPills = [];
				if (allowedCount > 0 || blockedCount === 0) {
					countPills.push(el('span', {
						class: 'abfd-status-pill is-allowed',
						text: model.formatNumber(allowedCount)
					}));
				}
				if (blockedCount > 0) {
					countPills.push(el('span', {
						class: 'abfd-status-pill is-blocked',
						text: model.formatNumber(blockedCount)
					}));
				}
				return el('button', {
					type: 'button',
					class: 'abfd-rank-row',
					title: model.describeSource(cli.source) + ' · ' + (cli.ip || cli.id) + ' · ' + allowedCount + ' allowed, ' + blockedCount + ' blocked',
					onClick: () => toggleDeviceFilter(cli.id)
				}, [
					el('span', { class: 'abfd-rank-bar', style: 'width:' + pct + '%' }),
					el('span', { class: 'abfd-rank-main' }, [
						el('span', { class: 'abfd-device-btn abfd-c' + cIdx, text: cli.name }),
						...tagPills
					]),
					el('span', { class: 'abfd-rank-counts' }, countPills)
				]);
			}));
		}
	}

	function renderAllowlist() {
		const allowlist = (state.data && state.data.allowlist) || [];
		const allowCount = allowlist.length;
		const matchedCount = (state.data && state.data.summary && state.data.summary.allowlisted) || 0;
		allowToggleBtn.textContent = (state.allowlistOpen ? 'Hide ' : '') + 'Allow List (' + allowCount + ')';
		allowOnlyBtn.textContent = 'Allow-listed (' + matchedCount + ')';
		allowOnlyBtn.classList.toggle('is-active', state.filters.allowlist === 'only');

		allowBodyEl.classList.toggle('hidden', !state.allowlistOpen);
		if (!allowlist.length) {
			allowBodyEl.replaceChildren(el('span', { class: 'abfd-sub', text: 'No allowed_domain entries configured in adblock-fast (read-only).' }));
		}
		else {
			allowBodyEl.replaceChildren(...allowlist.map((d) => el('button', {
				type: 'button',
				class: 'abfd-chip is-allowlisted abfd-mono' + (state.filters.domain === d ? ' is-active' : ''),
				text: d,
				title: 'Filter queries matching ' + d,
				onClick: () => toggleDomainFilter(d)
			})));
		}

		// Device tag strip (custom UCI tags + active devices)
		const tags = (state.data && state.data.tags) || [];
		const devices = (state.data && state.data.devices) || [];
		const items = [];

		if (tags.length) {
			items.push(el('span', { class: 'abfd-strip-label', text: 'Tags:' }));
			for (const t of tags) {
				items.push(el('button', {
					type: 'button',
					class: 'abfd-chip' + (state.filters.tag.toLowerCase() === t.tag.toLowerCase() ? ' is-active' : ''),
					onClick: () => toggleTagFilter(t.tag)
				}, [
					el('span', { text: t.tag }),
					el('span', { class: 'abfd-chip-count', text: String(t.count || 0) })
				]));
			}
		}

		const activeDevs = devices.filter((d) => d && d.total > 0).slice(0, 12);
		if (activeDevs.length) {
			items.push(el('span', { class: 'abfd-strip-label', text: 'Devices:' }));
			for (const d of activeDevs) {
				items.push(el('button', {
					type: 'button',
					class: 'abfd-chip' + (state.filters.device === d.id ? ' is-active' : ''),
					title: model.describeSource(d.source) + (d.ip ? (' · ' + d.ip) : ''),
					onClick: () => toggleDeviceFilter(d.id)
				}, [
					el('span', { text: d.name }),
					el('span', { class: 'abfd-chip-count', text: String(d.total || 0) })
				]));
			}
		}

		if (!items.length) {
			items.push(el('span', { class: 'abfd-sub', text: 'Devices and custom tags will appear once queries or tag overrides exist.' }));
		}
		tagStripEl.replaceChildren(...items);
	}

	function renderFilterControls() {
		chipAll.classList.toggle('is-active', state.filters.status === 'all');
		chipAllowed.classList.toggle('is-active', state.filters.status === 'allowed');
		chipBlocked.classList.toggle('is-active', state.filters.status === 'blocked');
		chipRewritten.classList.toggle('is-active', state.filters.status === 'rewritten');
		chipAllowlisted.classList.toggle('is-active', state.filters.allowlist === 'only');
		chipHideNoise.classList.toggle('is-active', !!state.filters.hide_noise);

		const chips = model.buildActiveFilterChips(state.filters, state.data && state.data.devices);
		if (!chips.length) {
			activeFiltersEl.classList.add('hidden');
			activeFiltersEl.replaceChildren();
		}
		else {
			activeFiltersEl.classList.remove('hidden');
			const nodes = chips.map((c) => el('button', {
				type: 'button',
				class: 'abfd-filter-pill',
				text: c.label + ' ×',
				title: 'Remove filter',
				onClick: () => clearFilterKind(c.kind)
			}));
			nodes.push(el('button', {
				type: 'button',
				class: 'abfd-chip',
				text: 'Clear all',
				onClick: () => clearAllFilters()
			}));
			activeFiltersEl.replaceChildren(...nodes);
		}
	}

	function emptyTableMessage(meta) {
		if (meta.logqueries === 'off')
			return 'DNS query logging is currently disabled.';

		const summary = (state.data && state.data.summary) || {};
		const buffered = Number(meta.rows_buffered) || 0;
		const sessionTotal = Number(summary.total) || 0;
		const dualWindow = (meta.source === 'collector' && sessionTotal > buffered);

		if (dualWindow) {
			const bufLabel = model.formatNumber(buffered);
			const f = state.filters;
			if (f.device) {
				const dev = findDevice(f.device);
				if (dev && Number(dev.total) > 0) {
					const hasExtra = (f.status && f.status !== 'all') || f.tag || f.domain ||
						(f.allowlist && f.allowlist !== 'all') || (f.search && f.search.trim()) || f.hide_noise;
					return dev.name + ' has ' + model.formatNumber(dev.total) + ' queries in session; 0 ' +
						(hasExtra ? 'matching current filters ' : '') + 'in the latest ' + bufLabel + ' buffered rows.';
				}
			}
			else if (f.domain) {
				const top = (state.data && state.data.top) || {};
				const bucket = (f.status === 'blocked' || f.status === 'rewritten') ? (top[f.status] || []) : (top.queries || []);
				const hit = bucket.find((item) => item && item.domain === f.domain) || (top.queries || []).find((item) => item && item.domain === f.domain);
				if (hit && Number(hit.count) > 0) {
					const hasExtra = (f.status && f.status !== 'all') || f.tag ||
						(f.allowlist && f.allowlist !== 'all') || (f.search && f.search.trim()) || f.hide_noise;
					return f.domain + ' has ' + model.formatNumber(hit.count) + ' queries in session; 0 ' +
						(hasExtra ? 'matching current filters ' : '') + 'in the latest ' + bufLabel + ' buffered rows.';
				}
			}
			else if (f.status && f.status !== 'all' && Number(summary[f.status]) > 0) {
				return model.formatNumber(summary[f.status]) + ' ' + f.status +
					' queries in session; 0 matching in the latest ' + bufLabel + ' buffered rows.';
			}
			else if (f.allowlist === 'only' && Number(summary.allowlisted) > 0) {
				return model.formatNumber(summary.allowlisted) +
					' allow-listed queries in session; 0 matching in the latest ' + bufLabel + ' buffered rows.';
			}
			return 'No DNS queries match the current search or filters in the latest ' + bufLabel + ' of ' + model.formatNumber(sessionTotal) + ' session queries.';
		}

		return 'No DNS queries match the current search or filters.';
	}

	function renderTable() {
		const liveMeta = (state.data && state.data.meta) || { total_filtered: 0, page: 1, page_size: model.PAGE_SIZE, total_pages: 1 };
		const summary = (state.data && state.data.summary) || {};
		const buffered = Number(liveMeta.rows_buffered) || 0;
		const sessionTotal = Number(summary.total) || 0;
		const dualWindow = (liveMeta.source === 'collector' && sessionTotal > buffered);

		const isRam = Boolean(state.ramMode);
		const ramMeta = (state.ramData && state.ramData.meta) || { total_filtered: 0, page: state.ramPage || 1, page_size: model.PAGE_SIZE, total_pages: 1 };
		const meta = isRam ? ramMeta : liveMeta;
		const rows = isRam ? ((state.ramData && state.ramData.rows) || []) : ((state.data && state.data.rows) || []);

		if (isRam) {
			tableWindowPill.classList.remove('hidden');
			tableWindowPill.classList.add('is-info');
			if (state.ramLoading) {
				const phaseLabel = state.ramPhase === 'parsing' ? 'Parsing matches…' : 'Searching full RAM log…';
				tableWindowPill.textContent = state.ramElapsed > 0 ? (phaseLabel + ' (' + state.ramElapsed + 's)') : phaseLabel;
			}
			else if (ramMeta.scope === 'recent_40k') {
				tableWindowPill.textContent = 'Latest 40k log lines (paused)';
			}
			else {
				tableWindowPill.textContent = 'Full RAM log (paused)';
			}
			ramSearchBtn.classList.remove('hidden');
			ramSearchBtn.textContent = state.ramLoading ? 'Searching…' : 'Re-scan RAM log';
			ramSearchBtn.disabled = Boolean(state.ramLoading);
			backToLiveBtn.classList.remove('hidden');
		}
		else {
			tableWindowPill.classList.remove('is-info');
			backToLiveBtn.classList.add('hidden');
			ramSearchBtn.textContent = 'Search full RAM log';
			ramSearchBtn.disabled = false;
			if (liveMeta.source === 'collector') {
				const cap = liveMeta.max_rows ? (' / ' + model.formatNumber(liveMeta.max_rows)) : '';
				tableWindowPill.textContent = 'Latest ' + model.formatNumber(buffered) + cap + ' rows';
				tableWindowPill.classList.remove('hidden');
			}
			else if (liveMeta.source === 'fallback') {
				tableWindowPill.textContent = 'Fallback · latest 12k lines';
				tableWindowPill.classList.remove('hidden');
			}
			else {
				tableWindowPill.classList.add('hidden');
			}
			if (dualWindow && hasActiveQueryFilter() && liveMeta.logqueries !== 'off') {
				ramSearchBtn.classList.remove('hidden');
			}
			else {
				ramSearchBtn.classList.add('hidden');
			}
		}

		if (isRam && state.ramLoading && !rows.length) {
			const phaseDesc = state.ramPhase === 'parsing'
				? 'Parsing matched DNS log lines'
				: 'Searching full in-memory dnsmasq log';
			const suffix = state.ramElapsed > 0 ? (' (' + state.ramElapsed + 's)') : '';
			tbody.replaceChildren(el('tr', {}, [
				el('td', { colspan: '4', class: 'abfd-empty', text: phaseDesc + '…' + suffix + ' — live refresh paused. Click Back to live to cancel.' })
			]));
		}
		else if (isRam && state.ramError) {
			tbody.replaceChildren(el('tr', {}, [
				el('td', { colspan: '4', class: 'abfd-empty', text: 'Full RAM log search error: ' + state.ramError })
			]));
		}
		else if (!rows.length) {
			if (isRam) {
				let msg = 'No matching queries found in the full RAM log';
				if (ramMeta.log_ok === false) {
					msg = 'logread is unavailable for full RAM log search.';
				}
				else if (ramMeta.scope === 'recent_40k') {
					msg = 'No matching queries found in the latest 40,000 log lines. Add a device, domain, or search term to scan the full RAM log.';
				}
				else if (ramMeta.log_size) {
					msg += ' (' + model.formatNumber(ramMeta.log_size) + ' KiB buffer).';
				}
				else {
					msg += '.';
				}
				tbody.replaceChildren(el('tr', {}, [
					el('td', { colspan: '4', class: 'abfd-empty', text: msg })
				]));
			}
			else if (dualWindow && liveMeta.logqueries !== 'off') {
				const inlineBtn = el('button', {
					type: 'button',
					class: 'cbi-button',
					text: 'Search full RAM log',
					onClick: () => runRamSearch({ page: 1, force: false })
				});
				tbody.replaceChildren(el('tr', {}, [
					el('td', { colspan: '4', class: 'abfd-empty' }, [
						el('div', { class: 'abfd-controls', style: 'justify-content:center' }, [
							el('span', { text: emptyTableMessage(liveMeta) }),
							inlineBtn
						])
					])
				]));
			}
			else {
				tbody.replaceChildren(el('tr', {}, [
					el('td', { colspan: '4', class: 'abfd-empty', text: emptyTableMessage(liveMeta) })
				]));
			}
		}
		else {
			tbody.replaceChildren(...rows.map((row) => {
				const cIdx = model.hashColorIndex(row.device_id || row.ip, COLOR_SLOTS);
				const tooltipParts = [model.describeSource(row.source)];
				if (row.auto_name && row.auto_name !== row.device) tooltipParts.push('Auto: ' + row.auto_name);
				if (row.ip) tooltipParts.push(row.ip);
				if (row.mac) tooltipParts.push(row.mac.toUpperCase());

				const devTop = [
					el('button', {
						type: 'button',
						class: 'abfd-device-btn abfd-c' + cIdx,
						text: row.device || row.ip,
						title: tooltipParts.join(' · '),
						onClick: () => toggleDeviceFilter(row.device_id || row.ip)
					})
				];
				for (const t of (row.tags || [])) {
					devTop.push(el('button', {
						type: 'button',
						class: 'abfd-user-tag',
						text: t,
						title: 'Filter by tag ' + t,
						onClick: () => toggleTagFilter(t)
					}));
				}

				const showIpSub = (row.ip && row.ip !== row.device);
				const devSubParts = [];
				if (showIpSub) devSubParts.push(el('span', { class: 'abfd-mono', text: row.ip }));
				if (row.source === 'ip' && row.mac) devSubParts.push(el('span', { class: 'abfd-mono', text: row.mac }));
				devSubParts.push(el('span', { text: model.describeSource(row.source) }));

				const statusCls = row.status === 'blocked' ? 'is-blocked' : (row.status === 'rewritten' ? 'is-rewritten' : 'is-allowed');

				return el('tr', {}, [
					el('td', {}, [
						el('div', { class: 'abfd-device-cell' }, [
							el('div', { class: 'abfd-device-top' }, devTop),
							el('div', { class: 'abfd-sub' }, devSubParts)
						])
					]),
					el('td', {}, [
						el('div', {}, [
							el('button', {
								type: 'button',
								class: 'abfd-domain-btn',
								text: row.domain || '-',
								title: 'Filter by ' + (row.domain || ''),
								onClick: () => row.domain && toggleDomainFilter(row.domain)
							}),
							row.allowlisted ? el('span', { class: 'abfd-allow-badge', text: 'allow-listed' }) : null
						]),
						el('div', { class: 'abfd-sub' }, [
							row.qtype ? el('span', { class: 'abfd-qtype', text: row.qtype }) : null,
							row.ts ? el('span', { text: row.ts }) : null
						])
					]),
					el('td', {}, [
						el('div', { class: 'abfd-resp-val', text: row.response || '-' }),
						row.origin ? el('div', { class: 'abfd-sub', text: row.origin }) : null
					]),
					el('td', {}, [
						el('span', {
							class: 'abfd-status-pill ' + statusCls,
							text: model.statusLabel(row.status)
						})
					])
				]);
			}));
		}

		const total = meta.total_filtered || 0;
		const page = meta.page || 1;
		const pageSize = meta.page_size || model.PAGE_SIZE;
		const totalPages = meta.total_pages || 1;
		const start = total ? ((page - 1) * pageSize + 1) : 0;
		const end = Math.min(total, page * pageSize);

		let winSuffix = '';
		if (isRam) {
			const scopeText = ramMeta.scope === 'recent_40k' ? 'latest 40k log lines' : 'full RAM log';
			const capText = ramMeta.capped ? (' · newest ' + model.formatNumber(ramMeta.max_results || 1000) + ' max') : '';
			winSuffix = ' (' + scopeText + capText + ' · live refresh paused)';
		}
		else if (dualWindow) {
			winSuffix = ' (in latest ' + model.formatNumber(buffered) + ' buffered)';
		}

		rangeEl.textContent = total
			? ('Showing ' + model.formatNumber(start) + '–' + model.formatNumber(end) + ' of ' + model.formatNumber(total) + ' queries' + winSuffix)
			: ('Showing 0 queries' + winSuffix);
		pageInfoEl.textContent = 'Page ' + page + ' of ' + totalPages;
		firstBtn.disabled = page <= 1;
		prevBtn.disabled = page <= 1;
		nextBtn.disabled = page >= totalPages;
		lastBtn.disabled = page >= totalPages;
	}

	function renderModal() {
		modalBackdrop.classList.toggle('hidden', !state.modalOpen);
		if (!state.modalOpen) return;

		const devs = (state.data && state.data.devices) || [];
		const options = [el('option', { value: '', text: '— Select a device or type MAC/IP below —' })];
		for (const d of devs) {
			const detail = [d.name];
			if (d.ip && d.ip !== d.name) detail.push(d.ip);
			if (d.mac) detail.push(d.mac);
			options.push(el('option', { value: d.id, text: detail.join(' · ') }));
		}
		modalDeviceSelect.replaceChildren(...options);

		if (!state.savedTags.length) {
			modalSavedList.replaceChildren(el('div', { class: 'abfd-empty', text: 'No custom device tags saved yet.' }));
		}
		else {
			modalSavedList.replaceChildren(...state.savedTags.map((rec) => el('div', { class: 'abfd-saved-item' }, [
				el('div', {}, [
					el('div', { class: 'abfd-device-top' }, [
						el('strong', { text: rec.label || rec.id }),
						...(rec.tags || []).map((t) => el('span', { class: 'abfd-user-tag', text: t }))
					]),
					el('div', { class: 'abfd-sub abfd-mono', text: [rec.mac, rec.ip].filter(Boolean).join(' · ') })
				]),
				el('div', { class: 'abfd-saved-actions' }, [
					el('button', {
						type: 'button',
						class: 'cbi-button',
						text: 'Edit',
						onClick: () => {
							modalMacInput.value = rec.mac || '';
							modalIpInput.value = rec.ip || '';
							modalLabelInput.value = rec.label || '';
							modalTagsInput.value = (rec.tags || []).join(', ');
							modalErrEl.classList.add('hidden');
						}
					}),
					el('button', {
						type: 'button',
						class: 'cbi-button cbi-button-remove',
						text: 'Delete',
						onClick: () => deleteModalTags(rec.id)
					})
				])
			])));
		}
	}

	function openModal() {
		state.modalOpen = true;
		modalErrEl.classList.add('hidden');
		renderModal();
		Promise.resolve().then(() => callTags()).then((res) => {
			if (res && Array.isArray(res.devices)) {
				state.savedTags = res.devices;
				renderModal();
			}
		}).catch(() => null);
	}

	function closeModal() {
		state.modalOpen = false;
		modalBackdrop.classList.add('hidden');
	}

	function showModalError(msg) {
		modalErrEl.textContent = msg;
		modalErrEl.classList.remove('hidden');
	}

	function saveModalTags() {
		const mac = model.normMac(modalMacInput.value || '');
		const ip = String(modalIpInput.value || '').trim();
		const key = mac || ip;
		if (!key) {
			showModalError('Enter a valid MAC address or IP address.');
			return;
		}
		if (modalMacInput.value.trim() && !mac) {
			showModalError('Invalid MAC address format.');
			return;
		}
		if (ip && !model.isValidIp(ip)) {
			showModalError('Invalid IP address format.');
			return;
		}
		const label = String(modalLabelInput.value || '').trim();
		if (label.length > 48) {
			showModalError('Custom label must be 48 characters or fewer.');
			return;
		}
		const parsed = model.parseTagInput(modalTagsInput.value || '');
		if (parsed.invalid.length) {
			showModalError('Invalid tag(s): ' + parsed.invalid.join(', '));
			return;
		}

		modalSaveBtn.disabled = true;
		Promise.resolve().then(() => callSetDeviceTags(key, mac, ip, label, parsed.tags)).then((res) => {
			modalSaveBtn.disabled = false;
			if (!res || !res.ok) {
				showModalError((res && res.error) || 'Failed to save custom tags.');
				return;
			}
			modalErrEl.classList.add('hidden');
			return Promise.resolve().then(() => callTags()).then((tagRes) => {
				if (tagRes && Array.isArray(tagRes.devices)) state.savedTags = tagRes.devices;
				renderModal();
				return reload({ keepPage: true });
			});
		}).catch(() => {
			modalSaveBtn.disabled = false;
			showModalError('RPCD call failed while saving device tags.');
		});
	}

	function deleteModalTags(key) {
		Promise.resolve().then(() => callDeleteDeviceTags(key)).then((res) => {
			if (!res || !res.ok) {
				showModalError((res && res.error) || 'Failed to delete device tags.');
				return;
			}
			return Promise.resolve().then(() => callTags()).then((tagRes) => {
				if (tagRes && Array.isArray(tagRes.devices)) state.savedTags = tagRes.devices;
				renderModal();
				return reload({ keepPage: true });
			});
		}).catch(() => {
			showModalError('RPCD call failed while deleting device tags.');
		});
	}

	function renderAll() {
		renderHeader();
		renderBanner();
		renderKpis();
		renderInsights();
		renderAllowlist();
		renderFilterControls();
		renderTable();
		if (state.modalOpen) renderModal();
	}

	function reload(reloadOpts) {
		if (state.destroyed) return Promise.resolve();
		if (state.ramMode) {
			exitRamMode();
			renderTable();
		}
		const seq = ++state.reqSeq;
		if (!(reloadOpts && reloadOpts.keepPage) && state.filters.page < 1) {
			state.filters.page = 1;
		}
		state.loading = true;
		return fetchQuery(state.filters).then((res) => {
			if (state.destroyed || seq !== state.reqSeq) return;
			state.loading = false;
			if (res && res.data) {
				state.data = res.data;
				state.error = null;
				if (res.data.meta && res.data.meta.page) state.filters.page = res.data.meta.page;
			}
			else {
				state.error = (res && res.error) || 'Request returned no data.';
			}
			renderAll();
		});
	}

	function destroy() {
		if (state.destroyed) return;
		state.destroyed = true;
		clearRamPollTimer();
		if (state.ramJobId) {
			const jid = state.ramJobId;
			state.ramJobId = '';
			cancelRamJob(jid);
		}
		if (state.searchTimer) {
			clearTimeout(state.searchTimer);
			state.searchTimer = null;
		}
		if (pollFn && typeof poll !== 'undefined' && poll.remove) {
			poll.remove(pollFn);
		}
	}

	let pollFn = null;
	if (usePoll && typeof poll !== 'undefined' && poll.add) {
		pollFn = function() {
			if (state.destroyed) {
				poll.remove(pollFn);
				return Promise.resolve();
			}
			if (root.isConnected) {
				state.wasConnected = true;
			}
			else if (state.wasConnected) {
				destroy();
				return Promise.resolve();
			}
			if (!state.active || !state.autoRefresh || state.modalOpen || state.ramMode || state.ramLoading || (typeof document !== 'undefined' && document.hidden)) {
				return Promise.resolve();
			}
			return reload({ keepPage: true });
		};
		poll.add(pollFn, POLL_INTERVAL_S);
	}

	function setActive(val) {
		state.active = Boolean(val);
	}

	renderAll();

	return {
		root,
		reload,
		destroy,
		setActive,
		isDestroyed: () => state.destroyed,
		getState: () => state
	};
}

return baseclass.extend({
	fetchInitial,
	fetchQuery,
	fetchStats,
	createController,
	cssUrl,
	warmCss,
	el
});
