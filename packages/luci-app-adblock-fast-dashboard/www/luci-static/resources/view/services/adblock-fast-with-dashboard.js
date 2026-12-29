/*
 * Theme-independent wrapper around upstream LuCI AdBlock Fast
 * (view/adblock-fast/overview.js). Injects the Adblock Fast Dashboard
 * as the first/default "Dashboard" tab on every LuCI theme without
 * modifying any file owned by luci-app-adblock-fast.
 *
 * IMPORTANT: Do NOT `'require view.adblock-fast.overview'`!
 * LuCI's loader instantiates every required View subclass (`new _class()`),
 * which triggers `View.__init__()` and renders the unmodified upstream view
 * directly into `#view`, AND returns an instance without `.extend()`.
 * Instead, we fetch and compile `view/adblock-fast/overview.js` using the
 * same loader contract as `luci.js` (without calling `new _class()`), bind
 * its prototype methods onto this single View instance, and handle both
 * array (`[statusNode, mapNode]`) and single-element return shapes.
 *
 * - Disabled service state: skips loading adblock-dashboard completely
 *   and returns the unmodified upstream disabled notice.
 * - Active tab persistence: remembers the last selected tab in
 *   sessionStorage across Save & Apply reloads (defaults to Dashboard).
 */
'use strict';
'require view';
'require request';

const TAB_ID = 'tab_abfd_dashboard';
const STORAGE_KEY = 'abfd:adblock-fast:active-tab';

const EMBED_CSS = [
	'.cbi-map.abfd-dash-active .cbi-section-node [data-tab][data-tab-active] { display: none !important; }',
	'.cbi-map.abfd-dash-active > .cbi-section ~ .cbi-section { display: none !important; }',
	'.abfd-page-actions-hidden { display: none !important; }',
	'.abfd-embed-wrap { margin-top: 12px; }',
	'.abfd-embed-wrap[hidden] { display: none !important; }'
].join('\n');

let upstreamProtoPromise = null;

function upstreamOverviewUrl() {
	const base = (typeof L !== 'undefined' && L.env && (L.env.base_url || L.env.resource)) || '/luci-static/resources';
	const ver = (typeof L !== 'undefined' && L.env && L.env.resource_version) ? ('?v=' + encodeURIComponent(L.env.resource_version)) : '';
	return base + '/view/adblock-fast/overview.js' + ver;
}

// Mirrors openwrt/luci's luci.js require scanner so any upstream directive works.
function parseRequireDirectives(source) {
	const requirematch = /^require[ \t]+(\S+)(?:[ \t]+as[ \t]+([a-zA-Z_]\S*))?$/;
	const strictmatch = /^use[ \t]+strict$/;
	const deps = [];
	const argNames = [];

	for (let i = 0, off = -1, prev = -1, quote = -1, comment = -1, esc = false; i < source.length; i++) {
		const chr = source.charCodeAt(i);

		if (esc) {
			esc = false;
		}
		else if (comment !== -1) {
			if ((comment === 47 && chr === 10) || (comment === 42 && prev === 42 && chr === 47))
				comment = -1;
		}
		else if ((chr === 42 || chr === 47) && prev === 47) {
			comment = chr;
		}
		else if (chr === 92) {
			esc = true;
		}
		else if (chr === quote) {
			const s = source.substring(off, i);
			const m = requirematch.exec(s);
			if (m) {
				const dep = m[1];
				const alias = m[2] || dep.replace(/[^a-zA-Z0-9_]/g, '_');
				deps.push(dep);
				argNames.push(alias);
			}
			else if (!strictmatch.exec(s)) {
				break;
			}
			off = -1;
			quote = -1;
		}
		else if (quote === -1 && (chr === 34 || chr === 39)) {
			off = i + 1;
			quote = chr;
		}

		prev = chr;
	}

	return { deps, argNames };
}

function loadUpstreamProto() {
	if (upstreamProtoPromise)
		return upstreamProtoPromise;

	const url = upstreamOverviewUrl();
	upstreamProtoPromise = Promise.resolve(request.get(url, { cache: true }))
		.then((res) => {
			if (!res || !res.ok) {
				throw new Error('HTTP error ' + (res ? res.status : 'unknown') + ' while loading "' + url + '"');
			}
			return Promise.resolve(res.text()).then((source) => ({ source, sourceUrl: res.url || url }));
		})
		.then(({ source, sourceUrl }) => {
			const { deps, argNames } = parseRequireDirectives(source);
			return Promise.all(deps.map((dep) => L.require(dep))).then((instances) => {
				const factory = new Function(
					'window', 'document', 'L', ...argNames,
					source + '\n\n//# sourceURL=' + sourceUrl + '\n'
				);
				const cls = factory.apply(null, [window, document, L].concat(instances));
				if (!cls || typeof cls !== 'function' || !cls.prototype) {
					throw new TypeError('Upstream view/adblock-fast/overview.js did not return a View subclass');
				}
				return cls.prototype;
			});
		})
		.catch((err) => {
			upstreamProtoPromise = null;
			throw err;
		});

	return upstreamProtoPromise;
}

function attachUpstreamMethods(self, proto) {
	if (!proto) return;
	for (const key of Object.getOwnPropertyNames(proto)) {
		if (key === 'constructor' || key === '__init__' || key === 'load' || key === 'render')
			continue;
		if (typeof proto[key] === 'function' && !Object.prototype.hasOwnProperty.call(self, key)) {
			self[key] = proto[key];
		}
	}
}

function readActiveTab() {
	try {
		if (typeof window !== 'undefined' && window.sessionStorage) {
			return window.sessionStorage.getItem(STORAGE_KEY) || '';
		}
	}
	catch (e) {}
	return '';
}

function saveActiveTab(name) {
	try {
		if (typeof window !== 'undefined' && window.sessionStorage) {
			window.sessionStorage.setItem(STORAGE_KEY, String(name || ''));
		}
	}
	catch (e) {}
}

function isServiceEnabled(data) {
	const initMap = data && data[0];
	const entry = initMap && typeof initMap === 'object' ? initMap['adblock-fast'] : null;
	return Boolean(entry && entry.enabled);
}

function findMapInNodes(nodes) {
	if (Array.isArray(nodes)) {
		for (let i = 0; i < nodes.length; i++) {
			const el = nodes[i];
			if (!el) continue;
			if (el.classList && el.classList.contains('cbi-map'))
				return { cbiMap: el, mapIndex: i };
			if (typeof el.querySelector === 'function') {
				const found = el.querySelector('.cbi-map');
				if (found) return { cbiMap: found, mapIndex: i };
			}
		}
		return { cbiMap: null, mapIndex: -1 };
	}
	if (nodes && typeof nodes === 'object') {
		if (nodes.classList && nodes.classList.contains('cbi-map'))
			return { cbiMap: nodes, mapIndex: -1 };
		if (typeof nodes.querySelector === 'function')
			return { cbiMap: nodes.querySelector('.cbi-map'), mapIndex: -1 };
	}
	return { cbiMap: null, mapIndex: -1 };
}

function findPageActions(nodes, cbiMap) {
	const parents = [
		cbiMap && cbiMap.parentNode,
		nodes && !Array.isArray(nodes) ? nodes.parentNode : null
	];
	for (const parent of parents) {
		if (parent && parent.children) {
			for (let i = 0; i < parent.children.length; i++) {
				const child = parent.children[i];
				if (child && child.classList && child.classList.contains('cbi-page-actions'))
					return child;
			}
		}
	}
	if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
		return document.querySelector('#view > .cbi-page-actions');
	}
	return null;
}

function scheduleFrame(fn) {
	if (typeof requestAnimationFrame === 'function') {
		requestAnimationFrame(fn);
	}
	else {
		fn();
	}
}

return view.extend({
	load() {
		return loadUpstreamProto().then((upstreamProto) => {
			this._upstreamProto = upstreamProto;
			attachUpstreamMethods(this, upstreamProto);
			return Promise.resolve(upstreamProto.load.call(this)).then((upstreamData) => {
				if (!isServiceEnabled(upstreamData)) {
					return {
						upstreamProto,
						upstreamData,
						dashAvailable: false,
						dashMod: null,
						dashInitial: null,
						savedTab: ''
					};
				}

				const savedTab = readActiveTab();
				const shouldPreload = !savedTab || savedTab === TAB_ID;

				return Promise.resolve()
					.then(() => L.require('adblock-dashboard.dashboard'))
					.then((dashMod) => {
						if (!dashMod || typeof dashMod.createController !== 'function') {
							return {
								upstreamProto,
								upstreamData,
								dashAvailable: false,
								dashMod: null,
								dashInitial: null,
								savedTab
							};
						}
						if (!shouldPreload) {
							return {
								upstreamProto,
								upstreamData,
								dashAvailable: true,
								dashMod,
								dashInitial: null,
								savedTab
							};
						}
						return Promise.resolve(dashMod.fetchInitial()).then((dashInitial) => ({
							upstreamProto,
							upstreamData,
							dashAvailable: true,
							dashMod,
							dashInitial,
							savedTab
						}));
					})
					.catch((err) => {
						if (typeof console !== 'undefined' && typeof console.error === 'function') {
							console.error('[adblock-dashboard] failed to load dashboard tab:', err);
						}
						return {
							upstreamProto,
							upstreamData,
							dashAvailable: false,
							dashMod: null,
							dashInitial: null,
							savedTab
						};
					});
			});
		});
	},

	render(wrapped) {
		const isWrapped = wrapped && typeof wrapped === 'object' && Object.prototype.hasOwnProperty.call(wrapped, 'upstreamData');
		const upstreamData = isWrapped ? wrapped.upstreamData : wrapped;
		const upstreamProto = (isWrapped && wrapped.upstreamProto) || this._upstreamProto;

		if (!upstreamProto || typeof upstreamProto.render !== 'function') {
			throw new TypeError('Upstream view/adblock-fast/overview.js prototype not loaded');
		}
		attachUpstreamMethods(this, upstreamProto);

		return Promise.resolve(upstreamProto.render.call(this, upstreamData)).then((nodes) => {
			if (!isWrapped || !wrapped.dashAvailable || !wrapped.dashMod || !nodes) {
				return nodes;
			}

			const { cbiMap, mapIndex } = findMapInNodes(nodes);
			const tabmenu = cbiMap && typeof cbiMap.querySelector === 'function' ? cbiMap.querySelector('.cbi-tabmenu') : null;
			if (!cbiMap || !tabmenu) {
				return nodes;
			}

			const dashMod = wrapped.dashMod;
			const upstreamItems = [];
			const existingTabs = tabmenu.querySelectorAll('li');
			for (let i = 0; i < existingTabs.length; i++) {
				const li = existingTabs[i];
				if (li && li.getAttribute('data-tab')) {
					upstreamItems.push(li);
				}
			}

			const styleEl = E('style', { 'id': 'abfd-embed-style' }, [EMBED_CSS]);
			const dashLink = E('a', { 'href': '#' }, ['Dashboard']);
			const dashTab = E('li', { 'class': 'cbi-tab-disabled', 'data-tab': TAB_ID }, [dashLink]);
			const embedWrap = E('div', { 'class': 'abfd-embed-wrap', 'hidden': 'hidden' }, [
				E('div', { 'class': 'cbi-section' }, [
					E('em', {}, ['Loading dashboard…'])
				])
			]);

			if (typeof tabmenu.insertBefore === 'function' && tabmenu.firstChild) {
				tabmenu.insertBefore(dashTab, tabmenu.firstChild);
			}
			else if (typeof tabmenu.insertBefore === 'function' && tabmenu.children && tabmenu.children.length > 0) {
				tabmenu.insertBefore(dashTab, tabmenu.children[0]);
			}
			else {
				tabmenu.appendChild(dashTab);
			}

			// Mount outside .cbi-map and keep style inside rendered #view (never mutating <head>).
			if (Array.isArray(nodes)) {
				if (mapIndex >= 0) {
					nodes.splice(mapIndex + 1, 0, embedWrap);
				}
				else {
					nodes.push(embedWrap);
				}
				nodes.push(styleEl);
			}
			else {
				if (typeof nodes.appendChild === 'function') {
					nodes.appendChild(styleEl);
				}
				const mapParent = cbiMap.parentNode;
				if (mapParent && typeof mapParent.insertBefore === 'function') {
					mapParent.insertBefore(embedWrap, cbiMap.nextSibling || null);
				}
				else if (typeof nodes.appendChild === 'function') {
					nodes.appendChild(embedWrap);
				}
			}

			let controller = null;
			let loadingDash = false;
			let dashActive = false;

			function syncPageActions(hidden) {
				const actions = findPageActions(nodes, cbiMap);
				if (actions && actions.classList) {
					actions.classList.toggle('abfd-page-actions-hidden', Boolean(hidden));
				}
			}

			function mountController(initial) {
				if (controller) return;
				controller = dashMod.createController(initial, {
					usePoll: true,
					initialActive: dashActive
				});
				if (typeof embedWrap.replaceChildren === 'function') {
					embedWrap.replaceChildren(controller.root);
				}
				else {
					while (embedWrap.firstChild) embedWrap.removeChild(embedWrap.firstChild);
					embedWrap.appendChild(controller.root);
				}
			}

			function ensureController() {
				if (controller) {
					controller.setActive(true);
					if (typeof controller.reload === 'function') {
						controller.reload({ keepPage: true });
					}
					return;
				}
				if (wrapped.dashInitial != null) {
					const initial = wrapped.dashInitial;
					wrapped.dashInitial = null;
					mountController(initial);
					return;
				}
				if (loadingDash) return;
				loadingDash = true;
				Promise.resolve(dashMod.fetchInitial()).then(
					(initial) => {
						loadingDash = false;
						mountController(initial);
					},
					() => {
						loadingDash = false;
						mountController({ queryData: null, queryError: 'Failed to load dashboard data.', tagData: { devices: [] } });
					}
				);
			}

			function setDashActive(active, opts) {
				dashActive = Boolean(active);
				if (dashActive) {
					dashTab.classList.remove('cbi-tab-disabled');
					dashTab.classList.add('cbi-tab');
					for (const li of upstreamItems) {
						li.classList.remove('cbi-tab');
						li.classList.add('cbi-tab-disabled');
					}
					cbiMap.classList.add('abfd-dash-active');
					embedWrap.hidden = false;
					if (typeof embedWrap.removeAttribute === 'function') {
						embedWrap.removeAttribute('hidden');
					}
					syncPageActions(true);
					if (!(opts && opts.skipSave)) {
						saveActiveTab(TAB_ID);
					}
					ensureController();
				}
				else {
					dashTab.classList.remove('cbi-tab');
					dashTab.classList.add('cbi-tab-disabled');
					cbiMap.classList.remove('abfd-dash-active');
					embedWrap.hidden = true;
					if (typeof embedWrap.setAttribute === 'function') {
						embedWrap.setAttribute('hidden', 'hidden');
					}
					syncPageActions(false);
					if (controller && typeof controller.setActive === 'function') {
						controller.setActive(false);
					}
				}
			}

			dashLink.addEventListener('click', (ev) => {
				if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
				if (dashActive) return;
				setDashActive(true);
			});

			for (const li of upstreamItems) {
				const link = li.querySelector('a');
				const tabName = li.getAttribute('data-tab');
				if (!link) continue;
				link.addEventListener('click', () => {
					if (dashActive) {
						setDashActive(false);
					}
					saveActiveTab(tabName);
				});
			}

			const savedTab = wrapped.savedTab || '';
			const savedLi = savedTab && savedTab !== TAB_ID
				? upstreamItems.find((li) => li.getAttribute('data-tab') === savedTab)
				: null;

			if (savedLi) {
				setDashActive(false, { skipSave: true });
				if (savedLi.classList.contains('cbi-tab-disabled')) {
					const savedLink = savedLi.querySelector('a');
					if (savedLink && typeof savedLink.click === 'function') {
						savedLink.click();
					}
				}
			}
			else {
				setDashActive(true, { skipSave: true });
				// view.js appends .cbi-page-actions after render() returns.
				scheduleFrame(() => {
					if (dashActive) syncPageActions(true);
				});
			}

			return nodes;
		});
	}
});
