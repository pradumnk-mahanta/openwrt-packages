/*
 * Official LuCI Dashboard (luci-mod-dashboard) widget include.
 * Exposes the Network Topology + Discovered Devices view as a tab widget on
 * OpenWrt 25.12+ (falls back to returning the retained root DOM node on older
 * luci-mod-dashboard releases without view/dashboard/lib/widgets.js).
 */
'use strict';
'require baseclass';
'require fs';
'require network-topology.topology as topo';
'require network-topology.dashboard as dash';

return baseclass.extend({
	title: topo.t('Network Topology'),

	widgets: [
		{ id: 'topology', slot: 'tabs', title: topo.t('Network Topology'), order: 35 }
	],

	_ctrl: null,
	_tick: 0,
	_useTabs: null,

	load() {
		const checkTabs = this._useTabs != null
			? Promise.resolve(this._useTabs)
			: Promise.resolve().then(() => fs.list('/www' + L.resource('view/dashboard/lib'))).catch(() => []).then((entries) => {
				this._useTabs = Array.isArray(entries) && entries.some((e) => e && e.name === 'widgets.js');
				return this._useTabs;
			});

		if (!this._ctrl || this._ctrl.isDestroyed()) {
			this._tick = 1;
			return Promise.all([checkTabs, dash.fetchInitial()]).then(([useTabs, initial]) => ({
				useTabs,
				initial
			}));
		}

		const ctrl = this._ctrl;
		const tick = this._tick++;
		const doSlow = (tick % 2 === 0);
		const timing = ctrl.timing();
		const rateGen = ctrl.rateGen();
		const rateDue = Date.now() >= timing.rateNext;

		return Promise.all([
			checkTabs,
			dash.fetchFastDevs(),
			doSlow ? dash.fetchSlowState({ hintsAt: timing.hintsAt, topoBackendRetryAt: timing.topoBackendRetryAt }) : Promise.resolve(null),
			rateDue ? ctrl.readDeviceTraffic() : Promise.resolve(undefined)
		]).then(([useTabs, fast, slow, rateSample]) => ({
			useTabs,
			snap: {
				allDevs: fast.allDevs,
				allDevsAt: fast.allDevsAt,
				slow,
				rateSample,
				rateGen,
				rateAt: Date.now()
			}
		}));
	},

	render(data) {
		if (!this._ctrl || this._ctrl.isDestroyed()) {
			if (!data || !data.initial) return null;
			this._ctrl = dash.createController(data.initial, { embedded: true, usePoll: false });
		}
		else if (data && data.snap) {
			this._ctrl.applySnapshot(data.snap);
		}

		if (data && data.useTabs) {
			return {
				tabs: [
					{
						id: 'topology',
						title: this.title,
						count: this._ctrl.deviceCount(),
						content: () => this._ctrl.root
					}
				]
			};
		}

		return this._ctrl.root;
	}
});
