/*
 * LuCI Network Topology Dashboard — LuCI View (Status -> Network Topology).
 * Thin view wrapper around the shared network-topology.dashboard controller.
 */
'use strict';
'require view';
'require network-topology.dashboard as dash';

return view.extend({
	handleSaveApply: null,
	handleSave: null,
	handleReset: null,

	load() {
		return dash.fetchInitial();
	},

	render(initial) {
		return dash.createController(initial, { embedded: false, usePoll: true }).root;
	}
});
