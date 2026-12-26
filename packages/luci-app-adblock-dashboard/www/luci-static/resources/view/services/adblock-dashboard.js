/*
 * LuCI Adblock Fast Dashboard — LuCI View (Services -> Adblock Fast Dashboard).
 * Thin view wrapper around the shared adblock-dashboard.dashboard controller.
 */
'use strict';
'require view';
'require adblock-dashboard.dashboard as dash';

return view.extend({
	handleSaveApply: null,
	handleSave: null,
	handleReset: null,

	load() {
		return dash.fetchInitial();
	},

	render(initial) {
		return dash.createController(initial, { usePoll: true }).root;
	}
});
