/*
 * Pure helper utilities for LuCI Adblock Fast Dashboard.
 * Kept DOM-free so helpers can be exercised directly by Node.js unit tests.
 */
'use strict';
'require baseclass';

const PAGE_SIZE = 100;
const MAX_TAGS_PER_DEVICE = 8;

const RE_MAC_COLON = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/;
const RE_MAC_DASH = /^[0-9a-f]{2}(-[0-9a-f]{2}){5}$/;
const RE_MAC_DOTS = /^[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}$/;
const RE_MAC_BARE = /^[0-9a-f]{12}$/;
const RE_IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const RE_IPV6 = /^[0-9a-fA-F:]+$/;
const RE_TAG = /^[A-Za-z0-9 _.-]{1,24}$/;

const SOURCE_LABELS = {
	custom: 'Custom label',
	static: 'Static DHCP',
	lease: 'DHCP Lease',
	dhcp6: 'DHCPv6 Lease',
	hosts: '/etc/hosts',
	ip: 'IP only'
};

const STATUS_LABELS = {
	allowed: 'Allowed',
	blocked: 'Blocked',
	rewritten: 'Rewritten'
};

function cleanHostname(v) {
	if (typeof v !== 'string') return '';
	const s = v.trim();
	if (!s || s === '*' || s === '?' || s === '---' || s === '-') return '';
	return s;
}

function normDomain(v) {
	if (typeof v !== 'string') return '';
	return v.trim().toLowerCase().replace(/^\.+|\.+$/g, '');
}

function normMac(v) {
	if (typeof v !== 'string') return '';
	let h = v.trim().toLowerCase();
	let mac = '';
	if (RE_MAC_COLON.test(h)) mac = h;
	else if (RE_MAC_DASH.test(h)) mac = h.replace(/-/g, ':');
	else if (RE_MAC_DOTS.test(h) || RE_MAC_BARE.test(h)) {
		h = h.replace(/\./g, '');
		const pairs = h.match(/../g);
		mac = pairs ? pairs.join(':') : '';
	}
	return (mac && mac !== '00:00:00:00:00:00') ? mac : '';
}

function isValidIp(v) {
	if (typeof v !== 'string') return false;
	const s = v.trim().replace(/%[^%]+$/, '').replace(/^\[|\]$/g, '');
	if (RE_IPV4.test(s)) {
		return s.split('.').every((oct) => {
			const n = Number(oct);
			return n >= 0 && n <= 255;
		});
	}
	return s.indexOf(':') >= 0 && RE_IPV6.test(s);
}

function isValidMac(v) {
	return normMac(v) !== '';
}

function isValidTag(v) {
	if (typeof v !== 'string') return false;
	return RE_TAG.test(v.trim());
}

function parseTagInput(raw) {
	if (Array.isArray(raw)) raw = raw.join(',');
	if (typeof raw !== 'string') return { tags: [], invalid: [] };
	const tags = [];
	const invalid = [];
	const seen = new Set();
	for (const part of raw.split(',')) {
		const t = part.trim();
		if (!t) continue;
		if (!RE_TAG.test(t)) {
			invalid.push(t);
			continue;
		}
		const key = t.toLowerCase();
		if (!seen.has(key)) {
			seen.add(key);
			tags.push(t);
		}
	}
	return {
		tags: tags.slice(0, MAX_TAGS_PER_DEVICE),
		invalid,
		truncated: tags.length > MAX_TAGS_PER_DEVICE
	};
}

function matchesAllowlist(domain, allowlist) {
	const d = normDomain(domain);
	if (!d || !Array.isArray(allowlist) || !allowlist.length) return false;
	for (const raw of allowlist) {
		const e = normDomain(raw);
		if (!e) continue;
		if (d === e) return true;
		if (d.length > e.length + 1 && d.endsWith('.' + e)) return true;
	}
	return false;
}

function formatNumber(n) {
	const num = Number(n);
	if (!Number.isFinite(num) || num < 0) return '0';
	return Math.round(num).toLocaleString('en-US');
}

function formatPct(part, total) {
	const p = Number(part) || 0;
	const t = Number(total) || 0;
	if (t <= 0) return '0.0%';
	return ((p * 100) / t).toFixed(1) + '%';
}

function hashColorIndex(str, count) {
	const s = String(str || '');
	let h = 0;
	for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
	return Math.abs(h) % Math.max(1, count || 1);
}

function describeSource(source) {
	return SOURCE_LABELS[source] || 'IP only';
}

function statusLabel(status) {
	return STATUS_LABELS[status] || String(status || 'Unknown');
}

function formatUpdatedTime(epochSec) {
	const n = Number(epochSec);
	if (!Number.isFinite(n) || n <= 0) return '';
	const d = new Date(n * 1000);
	const pad = (x) => String(x).padStart(2, '0');
	return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function buildActiveFilterChips(filters, devices) {
	const chips = [];
	if (filters.status && filters.status !== 'all') {
		chips.push({ kind: 'status', label: 'Status: ' + statusLabel(filters.status) });
	}
	if (filters.allowlist === 'only') {
		chips.push({ kind: 'allowlist', label: 'Allow-listed only' });
	}
	else if (filters.allowlist === 'exclude') {
		chips.push({ kind: 'allowlist', label: 'Exclude allow-listed' });
	}
	if (filters.hide_noise) {
		chips.push({ kind: 'hide_noise', label: 'Hiding PTR / localhost' });
	}
	if (filters.device) {
		const match = Array.isArray(devices) ? devices.find((d) => d && (d.id === filters.device || d.ip === filters.device)) : null;
		chips.push({ kind: 'device', label: 'Device: ' + (match ? match.name : filters.device) });
	}
	if (filters.tag) {
		chips.push({ kind: 'tag', label: 'Tag: ' + filters.tag });
	}
	if (filters.domain) {
		chips.push({ kind: 'domain', label: 'Domain: ' + filters.domain });
	}
	if (filters.search && filters.search.trim()) {
		chips.push({ kind: 'search', label: 'Search: ' + filters.search.trim() });
	}
	return chips;
}

return baseclass.extend({
	PAGE_SIZE,
	MAX_TAGS_PER_DEVICE,
	cleanHostname,
	normDomain,
	normMac,
	isValidIp,
	isValidMac,
	isValidTag,
	parseTagInput,
	matchesAllowlist,
	formatNumber,
	formatPct,
	hashColorIndex,
	describeSource,
	statusLabel,
	formatUpdatedTime,
	buildActiveFilterChips
});
