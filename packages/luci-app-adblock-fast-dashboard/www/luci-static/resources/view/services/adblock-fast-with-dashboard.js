/*
 * Theme-independent wrapper around upstream LuCI AdBlock Fast
 * (view/adblock-fast/overview.js). Injects the Adblock Fast Dashboard
 * as the first/default "Dashboard" tab on every LuCI theme without
 * modifying any file owned by luci-app-adblock-fast.
 *
 * - Disabled service state: skips loading adblock-dashboard completely
 *   and returns the unmodified upstream disabled notice.
 * - Active tab persistence: remembers the last selected tab in
 *   sessionStorage across Save & Apply reloads (defaults to Dashboard).
 */
'use strict';
'require view.adblock-fast.overview as upstreamOverview';

const TAB_ID = 'tab_abfd_dashboard';
const STORAGE_KEY = 'abfd:adblock-fast:active-tab';

const EMBED_CSS = [
	'.cbi-map.abfd-dash-active .cbi-section-node [data-tab][data-tab-active] { display: none !important; }',
	'.cbi-map.abfd-dash-active > .cbi-section ~ .cbi-section { display: none !important; }',
	'.abfd-page-actions-hidden { display: none !important; }',
	'.abfd-embed-wrap { margin-top: 12px; }',
	'.abfd-embed-wrap[hidden] { display: none !important; }'
].join('\n');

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

function findPageActions(nodes) {
	const parent = nodes && nodes.parentNode;
	if (parent && parent.children) {
		for (let i = 0; i < parent.children.length; i++) {
			const child = parent.children[i];
			if (child && child.classList && child.classList.contains('cbi-page-actions'))
				return child;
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

return upstreamOverview.extend({
	load() {
		return Promise.resolve(this.super('load', [])).then((upstreamData) => {
			if (!isServiceEnabled(upstreamData)) {
				return {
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
							upstreamData,
							dashAvailable: false,
							dashMod: null,
							dashInitial: null,
							savedTab
						};
					}
					if (!shouldPreload) {
						return {
							upstreamData,
							dashAvailable: true,
							dashMod,
							dashInitial: null,
							savedTab
						};
					}
					return Promise.resolve(dashMod.fetchInitial()).then((dashInitial) => ({
						upstreamData,
						dashAvailable: true,
						dashMod,
						dashInitial,
						savedTab
					}));
				})
				.catch(() => ({
					upstreamData,
					dashAvailable: false,
					dashMod: null,
					dashInitial: null,
					savedTab
				}));
		});
	},

	render(wrapped) {
		const isWrapped = wrapped && typeof wrapped === 'object' && Object.prototype.hasOwnProperty.call(wrapped, 'upstreamData');
		const upstreamData = isWrapped ? wrapped.upstreamData : wrapped;

		return Promise.resolve(this.super('render', [upstreamData])).then((nodes) => {
			if (!isWrapped || !wrapped.dashAvailable || !wrapped.dashMod || !nodes || typeof nodes.querySelector !== 'function') {
				return nodes;
			}

			const cbiMap = nodes.classList && nodes.classList.contains('cbi-map')
				? nodes
				: nodes.querySelector('.cbi-map');
			const tabmenu = cbiMap && cbiMap.querySelector('.cbi-tabmenu');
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

			// Keep style inside rendered view root (never mutating <head>) to avoid FOUC.
			if (typeof nodes.appendChild === 'function') {
				nodes.appendChild(styleEl);
			}
			if (typeof tabmenu.insertBefore === 'function' && tabmenu.firstChild) {
				tabmenu.insertBefore(dashTab, tabmenu.firstChild);
			}
			else if (typeof tabmenu.insertBefore === 'function' && tabmenu.children && tabmenu.children.length > 0) {
				tabmenu.insertBefore(dashTab, tabmenu.children[0]);
			}
			else {
				tabmenu.appendChild(dashTab);
			}

			// Mount outside .cbi-map so LuCI Save / Save & Apply / Reset never walk into the dashboard.
			const mapParent = cbiMap.parentNode;
			if (mapParent && typeof mapParent.insertBefore === 'function') {
				mapParent.insertBefore(embedWrap, cbiMap.nextSibling || null);
			}
			else if (typeof nodes.appendChild === 'function') {
				nodes.appendChild(embedWrap);
			}

			let controller = null;
			let loadingDash = false;
			let dashActive = false;

			function syncPageActions(hidden) {
				const actions = findPageActions(nodes);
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
