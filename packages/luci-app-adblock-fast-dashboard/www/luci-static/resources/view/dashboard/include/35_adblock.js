/*
 * Official LuCI Dashboard (luci-mod-dashboard) widget include.
 * Adds two total-count Status cards in the `cards` slot (alongside Internet,
 * Uptime, CPU usage, and Memory):
 *   - adblock-allowed: Allowed + Rewritten total count
 *   - adblock-blocked: Blocked total count
 *
 * Dynamically checks for view/dashboard/lib/widgets.js and charts.js so older
 * luci-mod-dashboard releases without those modules fall back cleanly.
 */
'use strict';
'require baseclass';
'require fs';
'require adblock-dashboard.model as model';
'require adblock-dashboard.dashboard as dash';

function valueSpan(text, colorCss) {
	return E('span', { style: 'color:' + colorCss }, [text]);
}

function makeFallbackCard(title, valueText, colorCss, subItems) {
	const card = E('div', { 'class': 'cbi-section-node abfd-kpi', style: 'cursor:default' }, [
		E('div', { 'class': 'abfd-kpi-label' }, [
			E('span', { 'class': 'abfd-kpi-dot', style: 'background:' + colorCss }),
			E('span', {}, [title])
		]),
		E('div', { 'class': 'abfd-kpi-val', style: 'color:' + colorCss }, [valueText]),
		E('div', { 'class': 'abfd-kpi-sub' }, subItems.filter(Boolean).join(' · '))
	]);
	return card;
}

return baseclass.extend({
	title: 'Adblock Fast',

	widgets: [
		{ id: 'adblock-allowed', slot: 'cards', title: 'Allowed + Rewritten', order: 40 },
		{ id: 'adblock-blocked', slot: 'cards', title: 'Blocked', order: 50 }
	],

	_caps: null,
	_fallbackEl: null,

	detectCaps() {
		if (this._caps != null)
			return Promise.resolve(this._caps);

		return Promise.resolve()
			.then(() => fs.list('/www' + L.resource('view/dashboard/lib')))
			.catch(() => [])
			.then((entries) => {
				const names = Array.isArray(entries) ? entries.map((e) => e && e.name) : [];
				const hasWidgets = names.indexOf('widgets.js') >= 0;
				const hasCharts = names.indexOf('charts.js') >= 0;
				if (hasWidgets && hasCharts) {
					return Promise.resolve()
						.then(() => L.require('view.dashboard.lib.charts'))
						.then((charts) => {
							this._caps = { useCards: true, charts: charts || null };
							return this._caps;
						})
						.catch(() => {
							this._caps = { useCards: false, charts: null };
							return this._caps;
						});
				}
				this._caps = { useCards: false, charts: null };
				return this._caps;
			});
	},

	load() {
		return Promise.all([
			this.detectCaps(),
			dash.fetchStats()
		]).then(([caps, stats]) => ({ caps, stats }));
	},

	renderAllowedCard(charts, stats) {
		const hasStats = stats && typeof stats === 'object';
		const allowed = hasStats ? (Number(stats.allowed) || 0) : 0;
		const rewritten = hasStats ? (Number(stats.rewritten) || 0) : 0;
		const combined = allowed + rewritten;
		const loggingOff = hasStats && stats.logqueries === 'off' && !Number(stats.total);
		const color = 'var(--chart-green, var(--success-color-high, #00a240))';
		const valueText = (!hasStats || loggingOff) ? '-' : model.formatNumber(combined);
		const sub = !hasStats
			? [E('em', {}, ['Unavailable'])]
			: (loggingOff
				? [E('em', {}, ['Query logging off'])]
				: ['Allowed: ' + model.formatNumber(allowed), 'Rewritten: ' + model.formatNumber(rewritten), stats.source === 'fallback' ? 'Fallback (12k lines)' : null].filter(Boolean));

		return charts.kpi({
			icon: 'adblock-allowed',
			title: 'Allowed + Rewritten',
			value: [valueSpan(valueText, color)],
			sub
		});
	},

	renderBlockedCard(charts, stats) {
		const hasStats = stats && typeof stats === 'object';
		const blocked = hasStats ? (Number(stats.blocked) || 0) : 0;
		const loggingOff = hasStats && stats.logqueries === 'off' && !Number(stats.total);
		const color = 'var(--chart-red, var(--error-color-high, #dc2626))';
		const valueText = (!hasStats || loggingOff) ? '-' : model.formatNumber(blocked);
		const sub = !hasStats
			? [E('em', {}, ['Unavailable'])]
			: (loggingOff
				? [E('em', {}, ['Query logging off'])]
				: [stats.source === 'fallback' ? 'Fallback (12k lines)' : (stats.source === 'backfilling' ? 'Backfilling…' : 'Total blocked DNS queries')]);

		return charts.kpi({
			icon: 'adblock-blocked',
			title: 'Blocked',
			value: [valueSpan(valueText, color)],
			sub
		});
	},

	render(data) {
		const caps = (data && data.caps) || { useCards: false, charts: null };
		const stats = (data && data.stats) || null;

		if (caps.useCards && caps.charts && typeof caps.charts.kpi === 'function') {
			return {
				cards: [
					{ id: 'adblock-allowed', node: () => this.renderAllowedCard(caps.charts, stats) },
					{ id: 'adblock-blocked', node: () => this.renderBlockedCard(caps.charts, stats) }
				]
			};
		}

		// Legacy luci-mod-dashboard fallback without widgets.js / charts.js.
		const hasStats = stats && typeof stats === 'object';
		const allowed = hasStats ? (Number(stats.allowed) || 0) : 0;
		const rewritten = hasStats ? (Number(stats.rewritten) || 0) : 0;
		const blocked = hasStats ? (Number(stats.blocked) || 0) : 0;
		const loggingOff = hasStats && stats.logqueries === 'off' && !Number(stats.total);

		const grid = E('div', { 'class': 'abfd-root' }, [
			E('link', { rel: 'stylesheet', href: dash.cssUrl() }),
			E('div', { 'class': 'abfd-kpi-grid', style: 'grid-template-columns:repeat(2,minmax(0,1fr))' }, [
				makeFallbackCard(
					'Allowed + Rewritten',
					(!hasStats || loggingOff) ? '-' : model.formatNumber(allowed + rewritten),
					'var(--abfd-green)',
					!hasStats ? ['Unavailable'] : (loggingOff ? ['Query logging off'] : ['Allowed: ' + model.formatNumber(allowed), 'Rewritten: ' + model.formatNumber(rewritten)])
				),
				makeFallbackCard(
					'Blocked',
					(!hasStats || loggingOff) ? '-' : model.formatNumber(blocked),
					'var(--abfd-red)',
					!hasStats ? ['Unavailable'] : (loggingOff ? ['Query logging off'] : ['Total blocked'])
				)
			])
		]);

		if (!this._fallbackEl) {
			this._fallbackEl = grid;
		}
		else {
			this._fallbackEl.replaceChildren(...grid.children);
		}
		return this._fallbackEl;
	}
});
