// --------------------------------------------------------------------------------------------------------------------------------- //
// ERROR LOG — persistent, cross-character recorder.
// --------------------------------------------------------------------------------------------------------------------------------- //

const ERRLOG_KEY = "AL_errors_";
const ERRLOG_MAX_RECORDS = 200;
const ERRLOG_MAX_COUNTS = 400;
const ERRLOG_MAX_TIMELINE = 80;
const ERRLOG_TIMELINE_SIG_CAP = Math.ceil(ERRLOG_MAX_TIMELINE * 0.25);
const ERRLOG_MAX_DEATHS = 6;
const ERRLOG_MAX_SAMPLES = 400;
const ERRLOG_MAX_ARCHIVE = 100;
const ERRLOG_VITALS_SAMPLES = 10;
const ERRLOG_VITALS_MS = 1000;
const ERRLOG_FLUSH_MS = 5000;
const ERRLOG_MSG_CAP = 400;
const ERRLOG_WINDOW_MS = 24 * 60 * 60 * 1000;

const ERRLOG_MAX_HEALS = 15;
const ERRLOG_MAX_ALIVE = 1;
const ERRLOG_HEARTBEAT_MS = 60000;

const ERRLOG_SCHEMA = 2;

let _errlog = { session: null, schema: ERRLOG_SCHEMA, records: {}, timeline: [], deaths: [], counts: {}, counts_since: 0, samples: [], alive: [], archive: [] };
let _errlog_dirty = false;
let _errlog_recording = false;
let _errlog_vitals = [];
let _errlog_was_rip = false;
let _errlog_heals = [];
const _errlog_beats = {};
const _errlog_beats_last = {};

function _errlog_key() {
	return ERRLOG_KEY + character.name;
}

function _errlog_fmt(e) {
	if (e === null || e === undefined) return String(e);
	if (typeof e === "string") return e;
	if (e.message) return e.stack || e.message;
	try { return JSON.stringify(e); } catch (x) { return String(e); }
}

function _errlog_signature(ctx, msg) {
	return ctx + "|" + msg.replace(/\d+/g, "#").slice(0, 200);
}

function _errlog_build() {
	try {
		const m = (window.__AL_BASE__ || "").match(/[@/]([0-9a-f]{40})\//);
		return m ? m[1].slice(0, 7) : "main";
	} catch (e) { return "?"; }
}

function _errlog_context() {
	try {
		return {
			map: character.map,
			x: Math.round(character.x), y: Math.round(character.y),
			hp: character.hp, max_hp: character.max_hp,
			mp: character.mp, max_mp: character.max_mp,
			cc: Math.round(character.cc),
			rip: !!character.rip,
			ping: parent.pings.length ? Math.round(Math.min(...parent.pings)) : null,
			panicking: !!panicking
		};
	} catch (e) { return null; }
}

function _errlog_threat() {
	try {
		return { near: monster_counts_near(300), targeting: monsters_targeting_me() };
	} catch (e) { return null; }
}

function _errlog_load() {
	try {
		const raw = storage_raw_read(_errlog_key());
		const prev = raw ? JSON.parse(raw) : null;
		if (prev && prev.records && prev.schema === ERRLOG_SCHEMA) {
			_errlog = {
				session: prev.session || null,
				schema: ERRLOG_SCHEMA,
				records: prev.records || {},
				timeline: prev.timeline || [],
				deaths: prev.deaths || [],
				counts: prev.counts || {},
				counts_since: prev.counts_since || 0,
				samples: prev.samples || [],
				alive: prev.alive || [],
				archive: prev.archive || []
			};
		}
	} catch (e) { }
}

function _errlog_flush() {
	if (!_errlog_dirty) return;
	_errlog_dirty = false;
	const t0 = Date.now();
	const keys = Object.keys(_errlog.records);
	if (keys.length > ERRLOG_MAX_RECORDS) {
		keys.sort((a, b) => _errlog.records[a].last - _errlog.records[b].last)
			.slice(0, keys.length - ERRLOG_MAX_RECORDS)
			.forEach(k => delete _errlog.records[k]);
	}
	const blob = JSON.stringify(_errlog);
	errlog_time("io flush stringify", Date.now() - t0);
	const t1 = Date.now();
	if (!storage_raw_write(_errlog_key(), blob)) errlog_count("io flush failed");
	errlog_time("io flush setItem", Date.now() - t1);
	errlog_size("io flush kb", Math.round(blob.length / 1024));
}

function _errlog_timeline_sig(ctx, msg) {
	return ctx + "|" + String(msg).replace(/\d+/g, "#");
}

function _errlog_push_timeline(ctx, msg, now) {
	const tl = _errlog.timeline;
	tl.push({ t: now, ctx, msg });
	if (tl.length <= ERRLOG_MAX_TIMELINE) return;

	const sig = _errlog_timeline_sig(ctx, msg);
	let held = 0;
	for (const e of tl) if (_errlog_timeline_sig(e.ctx, e.msg) === sig) held++;

	if (held > ERRLOG_TIMELINE_SIG_CAP) {
		const i = tl.findIndex(e => _errlog_timeline_sig(e.ctx, e.msg) === sig);
		if (i !== -1) return void tl.splice(i, 1);
	}
	tl.shift();
}

function errlog_record(ctx, raw_msg) {
	_errlog_store(ctx, raw_msg, true);
}

function errlog_tally(ctx, raw_msg) {
	_errlog_store(ctx, raw_msg, false);
}

function _errlog_store(ctx, raw_msg, on_timeline) {
	if (_errlog_recording) return;
	_errlog_recording = true;
	try {
		const msg = _errlog_fmt(raw_msg).slice(0, ERRLOG_MSG_CAP);
		const sig = _errlog_signature(ctx, msg);
		const now = Date.now();

		const existing = _errlog.records[sig];
		if (existing && now - existing.first > ERRLOG_WINDOW_MS) {
			existing.count = 0;
			existing.first = now;
		}
		if (existing) {
			existing.count++;
			existing.last = now;
			existing.last_build = _errlog_build();
		} else {
			_errlog.records[sig] = {
				ctx, msg, count: 1, first: now, last: now,
				build: _errlog_build(),
				last_build: _errlog_build(),
				where: _errlog_context()
			};
		}

		if (on_timeline) _errlog_push_timeline(ctx, msg.slice(0, 160), now);

		_errlog_dirty = true;
	} catch (e) {
	} finally {
		_errlog_recording = false;
	}
}

const ERRLOG_CONTEXT_MS = 1000;

let _errlog_record_ctx = null;
let _errlog_record_ctx_at = 0;

function _errlog_record_context() {
	const now = Date.now();
	if (_errlog_record_ctx && now - _errlog_record_ctx_at < ERRLOG_CONTEXT_MS) return _errlog_record_ctx;
	_errlog_record_ctx_at = now;
	try {
		_errlog_record_ctx = {
			build: _errlog_build(),
			home,
			map: character.map,
			goal: current_goal_label(),
			encounters: encounters_live_names().join(","),
			variant: experiment_variants(),
			settings: settings_stamp(),
		};
	} catch (e) {
		_errlog_record_ctx = { build: _errlog_build() };
	}
	return _errlog_record_ctx;
}

function errlog_sample(kind, data) {
	if (!_errlog.samples) _errlog.samples = [];
	_errlog.samples.push(Object.assign({ t: Date.now(), kind }, _errlog_record_context(), data));
	if (_errlog.samples.length > ERRLOG_MAX_SAMPLES) _errlog.samples.shift();
	_errlog_dirty = true;
}

function errlog_archive(kind, data) {
	_errlog.archive.push(Object.assign({ t: Date.now(), kind }, _errlog_record_context(), data));
	if (_errlog.archive.length > ERRLOG_MAX_ARCHIVE) _errlog.archive.shift();
	_errlog_dirty = true;
}

function errlog_timeline(ctx, msg) {
	_errlog_push_timeline(ctx, String(msg).slice(0, 160), Date.now());
	_errlog_dirty = true;
}

function errlog_count(bucket) {
	const now = Date.now();
	if (!_errlog.counts_since) _errlog.counts_since = now;
	if (now - _errlog.counts_since > ERRLOG_WINDOW_MS) {
		_errlog.counts = {};
		_errlog.counts_since = now;
	}
	let key = bucket;
	if (_errlog.counts[key] === undefined
		&& Object.keys(_errlog.counts).length >= ERRLOG_MAX_COUNTS) key = "counts overflow";
	_errlog.counts[key] = (_errlog.counts[key] || 0) + 1;
}

function errlog_beat(name) {
	_errlog_beats[name] = (_errlog_beats[name] || 0) + 1;
}

const ERRLOG_TIME_BUCKETS = [5, 20, 50, 100, 250, 500, 1000];
const ERRLOG_SIZE_BUCKETS = [16, 32, 64, 128, 256, 512, 1024];

function errlog_size(bucket, kb) {
	let label = "1024+";
	for (const b of ERRLOG_SIZE_BUCKETS) {
		if (kb < b) { label = "<" + b; break; }
	}
	errlog_count(bucket + " " + label);
}

function errlog_time(bucket, ms) {
	let label = "1000+";
	for (const b of ERRLOG_TIME_BUCKETS) {
		if (ms < b) { label = "<" + b; break; }
	}
	errlog_count(bucket + " " + label);
}

let _errlog_lag_due = 0;

const ERRLOG_STALL_MS = 400;
const ERRLOG_STORAGE_LATE_MS = 400;
const _errlog_storage_late_at = {};

function _errlog_storage_sent(e) {
	if (e.key === PANIC_BROADCAST_KEY) {
		const msg = JSON.parse(e.newValue);
		return { from: msg.from, t: msg.t, state: msg.state };
	}
	if (e.key.startsWith(STATE_CACHE_KEY_PREFIX)) {
		return { from: e.key.slice(STATE_CACHE_KEY_PREFIX.length), t: JSON.parse(e.newValue).last_seen };
	}
	return null;
}

function _errlog_on_storage(e) {
	if (!e.key || !e.newValue) return;
	const sent = _errlog_storage_sent(e);
	if (!sent || !sent.t) return;
	const now = Date.now();
	const late = now - sent.t;
	errlog_time("storage delivery", late);
	if (late < ERRLOG_STORAGE_LATE_MS) return;
	const panic = e.key === PANIC_BROADCAST_KEY;
	if (!panic && now - (_errlog_storage_late_at[sent.from] || 0) < 1000) return;
	_errlog_storage_late_at[sent.from] = now;
	errlog_timeline("storage_late", `${panic ? "panic " + sent.state : "state"} from ${sent.from} ${late}ms (sent ${sent.t})`);
}

function _errlog_lag_probe() {
	const now = Date.now();
	if (_errlog_lag_due) {
		const lag = now - _errlog_lag_due;
		errlog_time("lag eventloop", lag);
		if (lag >= ERRLOG_STALL_MS) errlog_timeline("stall", lag + "ms");
	}
	if (parent.pings.length) errlog_time("net ping", Math.min(...parent.pings));
	_errlog_lag_due = now + 500;
	return 500;
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// CAPTURE POINTS
// --------------------------------------------------------------------------------------------------------------------------------- //

function _errlog_start_session() {
	_errlog_load();
	_errlog.session = {
		started: Date.now(),
		build: _errlog_build(),
		character: character.name
	};
	_errlog_dirty = true;
}

function _errlog_on_error(ev) {
	const at = ev.filename ? ` @${ev.filename}:${ev.lineno}` : "";
	errlog_record("uncaught", (ev.message || "unknown error") + at);
}

function _errlog_on_rejection(ev) {
	errlog_record("unhandled_rejection", ev.reason);
}

let _errlog_console_error = null;

function _errlog_wrap_console_error() {
	_errlog_console_error = console.error.bind(console);
	console.error = function (...args) {
		errlog_record("console", args.map(a => _errlog_fmt(a)).join(" "));
		return _errlog_console_error(...args);
	};
}

function _errlog_lifecycle(event) {
	const msg = `${event} visibility=${document.visibilityState}`;
	errlog_record("lifecycle", msg);
	navigator.sendBeacon(ERRLOG_SINK_URL, JSON.stringify({
		character: character.name,
		build: _errlog_build(),
		lifecycle: { t: Date.now(), msg }
	}));
}


const ERRLOG_RUNNER_LINES = ["Searching for a path", "Path found", "Path not found", "Lost the path"];

let _errlog_gamelog_wrapped = false;
function _errlog_try_wrap_game_log() {
	if (_errlog_gamelog_wrapped) return;
	_errlog_gamelog_wrapped = true;
	const original_game_log = game_log;
	game_log = function (msg, color) {
		const text = String(msg);
		if (ERRLOG_RUNNER_LINES.some(p => text.indexOf(p) === 0)) errlog_record("game_log", text);
		return original_game_log(msg, color);
	};
}

function _errlog_heal_outcome(snap, outcome) {
	snap.outcome = outcome;
	snap.ms = Date.now() - snap.t;
	_errlog_heals.push(snap);
	if (_errlog_heals.length > ERRLOG_MAX_HEALS) _errlog_heals.shift();
	errlog_count("heal:" + _errlog_outcome_key(outcome) + (snap.self ? ":self" : ":ally"));
}

function _errlog_outcome_key(outcome) {
	const s = String(outcome).replace(/\d+/g, "#");
	return s.length <= 24 ? s : "error";
}

function _errlog_reason(e) {
	if (!e) return "unknown";
	return e.reason || e.response || (e.message ? String(e.message).slice(0, 60) : _errlog_fmt(e).slice(0, 60));
}

let _errlog_heal_wrapped = false;
function _errlog_try_wrap_heal() {
	if (_errlog_heal_wrapped || typeof heal !== "function") return;
	const original_heal = heal;
	heal = function (target) {
		let snap;
		try {
			snap = {
				t: Date.now(),
				target: (target && target.name) || "?",
				self: !!(target && character && target.name === character.name),
				tgt_hp: target && target.hp, tgt_max: target && target.max_hp,
				my_hp: character.hp, my_mp: character.mp
			};
		} catch (e) { snap = { t: Date.now(), target: "?" }; }

		let p;
		try {
			p = original_heal(target);
		} catch (e) {
			_errlog_heal_outcome(snap, "threw:" + _errlog_reason(e));
			throw e;
		}
		return Promise.resolve(p).then(
			r => { _errlog_heal_outcome(snap, "ok"); return r; },
			e => { _errlog_heal_outcome(snap, _errlog_reason(e)); throw e; }
		);
	};
	_errlog_heal_wrapped = true;
}

function _errlog_on_game_response(data) {
	const r = (data && (data.response || data)) || "";
	if (r === "exception" || r === "cant" || r === "not_ready") {
		_errlog_store("game_response", _errlog_fmt(data), false);
	}
}

function _errlog_on_limitdc(data) {
	const calls = Object.keys(data.calls || {})
		.map(k => k + " " + (+data.calls[k]).toFixed(1)).join(", ");
	errlog_record("limitdc", "booted over " + data.climit + ": " + calls);
	errlog_timeline("limitdc", "calls " + calls + " | " + (current_goal_label() || "-")
		+ " @" + Math.round(character.real_x) + "," + Math.round(character.real_y) + " " + character.map);
	_errlog_flush();
}

function _errlog_sample_vitals() {
	const v = _errlog_context();
	if (!v) return;
	v.t = Date.now();

	const beats = {};
	for (const k in _errlog_beats) {
		beats[k] = _errlog_beats[k] - (_errlog_beats_last[k] || 0);
		_errlog_beats_last[k] = _errlog_beats[k];
	}
	v.beats = beats;

	if (cache.heal_target) {
		const ht = cache.heal_target;
		v.heal_stat = character.heal;
		v.heal_target = ht.name;
		v.heal_thr = Math.round(Math.max(ht.max_hp * 0.5, ht.max_hp - character.heal / 1.33));
		v.heal_tgt_hp = ht.hp;
		v.mp_cost = character.mp_cost;
		v.hurt = (cache.party_members || []).filter(n => {
			const a = get_player(n);
			return a && !a.rip && a.hp < a.max_hp * 0.4;
		}).length;
	}
	_errlog_vitals.push(v);
	if (_errlog_vitals.length > ERRLOG_VITALS_SAMPLES) _errlog_vitals.shift();

	const rip = !!v.rip;
	if (rip && !_errlog_was_rip) {
		_errlog.deaths.push({
			t: v.t,
			build: _errlog_build(),
			threat: _errlog_threat(),
			status: Object.keys(character.s),
			leading_up_to_it: _errlog_vitals.slice(),
			recent_heals: _errlog_heals.slice()
		});
		if (_errlog.deaths.length > ERRLOG_MAX_DEATHS) _errlog.deaths.shift();
		_errlog_dirty = true;
		errlog_record("death", "died on " + v.map + " hp=" + v.hp + " mp=" + v.mp + " cc=" + v.cc);
	}
	_errlog_was_rip = rip;
}


function _errlog_heartbeat() {
	if (!_errlog.alive) _errlog.alive = [];
	_errlog.alive.push({
		t: Date.now(),
		map: character.map,
		hp: character.max_hp ? Math.round(100 * character.hp / character.max_hp) : 0,
		mp: character.max_mp ? Math.round(100 * character.mp / character.max_mp) : 0,
		rip: !!character.rip,
		panicking: !!panicking,
		held: panic_since
			? Math.round((Date.now() - panic_since) / 1000) : 0,
		goal: current_goal_label(),
		x: Math.round(character.x),
		y: Math.round(character.y),
		smart: smart.moving ? (smart.found ? "walking" : (smart.searching ? "searching" : "starting")) : null,
		plot: smart.plot ? smart.plot.length : 0,
		fails: travel_failures(),
	});
	while (_errlog.alive.length > ERRLOG_MAX_ALIVE) _errlog.alive.shift();
	_errlog_dirty = true;
}


// --------------------------------------------------------------------------------------------------------------------------------- //
// LOCAL SINK
// --------------------------------------------------------------------------------------------------------------------------------- //

const ERRLOG_SINK_URL = "http://127.0.0.1:8787/errors";
const ERRLOG_PUSH_MS = 30000;
const ERRLOG_PUSH_BACKOFF_MS = 300000;

let _errlog_last_push = 0;
let _errlog_push_fails = 0;
const _errlog_delivered = new WeakSet();

function _errlog_undelivered(list) {
	return list.filter(e => !_errlog_delivered.has(e));
}

function _errlog_delivered_ok(sent) {
	_errlog_push_fails = 0;
	sent.timeline.concat(sent.deaths).forEach(e => _errlog_delivered.add(e));
	const gone = new Set(sent.samples.concat(sent.archive));
	_errlog.samples = _errlog.samples.filter(e => !gone.has(e));
	_errlog.archive = _errlog.archive.filter(e => !gone.has(e));
	_errlog_dirty = true;
}

function _errlog_push() {
	const wait = _errlog_push_fails >= 3 ? ERRLOG_PUSH_BACKOFF_MS : ERRLOG_PUSH_MS;
	if (Date.now() - _errlog_last_push < wait) return;
	_errlog_last_push = Date.now();

	const sent = {
		timeline: _errlog_undelivered(_errlog.timeline),
		deaths: _errlog_undelivered(_errlog.deaths),
		samples: _errlog.samples.slice(),
		archive: _errlog.archive.slice(),
	};
	const started = Date.now();
	const body = JSON.stringify(Object.assign({
		character: character.name,
		build: _errlog_build(),
		session: _errlog.session,
		records: _errlog.records,
		counts: _errlog.counts,
		counts_since: _errlog.counts_since,
		alive: _errlog.alive,
	}, sent));
	errlog_time("io push stringify", Date.now() - started);
	errlog_size("io push kb", Math.round(body.length / 1024));
	fetch(ERRLOG_SINK_URL, { method: "POST", headers: { "content-type": "application/json" }, body })
		.then(res => {
			if (!res.ok) throw new Error("HTTP " + res.status);
			_errlog_delivered_ok(sent);
		})
		.catch(() => { _errlog_push_fails++; });
}

function errlog_send_archive() {
	navigator.sendBeacon(ERRLOG_SINK_URL, JSON.stringify({
		character: character.name,
		build: _errlog_build(),
		session: _errlog.session,
		archive: _errlog.archive,
	}));
}

function _errlog_flush_tick() {
	_errlog_try_wrap_game_log();
	_errlog_try_wrap_heal();
	_errlog_flush();
	_errlog_push();
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// SNAPSHOTS — everything the deciders read, posted straight to the sink as an offline test fixture; never kept in localStorage
// --------------------------------------------------------------------------------------------------------------------------------- //

const SNAPSHOT_URL = "http://127.0.0.1:8787/snapshot";
const SNAPSHOT_RANGE = 600;
const SNAPSHOT_ENTITIES_KEPT = 40;
const SNAPSHOT_DEPTH = 4;
const SNAPSHOT_MIN_MS = { panic: 300000, close_call: 60000 };

const _snapshot_last = {};

function _snapshot_plain(value, depth) {
	if (typeof value === "function") return undefined;
	if (value === null || typeof value !== "object") return value;
	if (Object.prototype.toString.call(value) === "[object Date]") return value.getTime();
	if (depth <= 0) return undefined;
	if (Array.isArray(value)) {
		return value.map(v => {
			const p = _snapshot_plain(v, depth - 1);
			return p === undefined ? null : p;
		});
	}
	const proto = Object.getPrototypeOf(value);
	if (proto !== null && Object.getPrototypeOf(proto) !== null) return undefined;
	const out = {};
	for (const k in value) {
		const p = _snapshot_plain(value[k], depth - 1);
		if (p !== undefined) out[k] = p;
	}
	return out;
}

function _snapshot_fields(source) {
	const out = {};
	for (const k in source) {
		const p = _snapshot_plain(source[k], SNAPSHOT_DEPTH);
		if (p !== undefined) out[k] = p;
	}
	return out;
}

function _snapshot_body(source, entity) {
	return Object.assign(_snapshot_fields(source), {
		real_x: get_x(entity),
		real_y: get_y(entity),
		awidth: get_width(entity),
		aheight: get_height(entity),
		visible: !!entity.visible,
	});
}

function _snapshot_entities() {
	const near = [];
	for (const id in parent.entities) {
		const e = parent.entities[id];
		const d = distance(character, e);
		if (!(d > SNAPSHOT_RANGE)) near.push({ d: d || 0, id, e });
	}
	near.sort((a, b) => a.d - b.d);
	const out = {};
	for (const n of near.slice(0, SNAPSHOT_ENTITIES_KEPT)) out[n.id] = _snapshot_body(n.e, n.e);
	return out;
}

function _snapshot_storage() {
	const out = {};
	for (const k of storage_keys()) {
		if (k.startsWith("AL_") && !k.startsWith(ERRLOG_KEY)) out[k] = storage_raw_read(k);
	}
	return out;
}

function _snapshot_next_skill() {
	const out = {};
	for (const k in parent.next_skill) {
		const v = parent.next_skill[k];
		out[k] = v instanceof Date ? v.getTime() : Number(v);
	}
	return out;
}

function errlog_snapshot(label) {
	try {
		const t = Date.now();
		const kind = label.split(" ")[0];
		if (t - (_snapshot_last[kind] || 0) < (SNAPSHOT_MIN_MS[kind] || 0)) return;
		_snapshot_last[kind] = t;
		const dungeon = active_dungeon();
		const sha = (window.__AL_BASE__ || "").match(/[@/]([0-9a-f]{40})\//);
		const snapshot = {
			id: character.name + "-" + t,
			label,
			t,
			perf: performance.now(),
			build: _errlog_build(),
			build_sha: sha ? sha[1] : null,
			name: character.name,
			ctype: character.ctype,
			server_region: parent.server_region,
			server_identifier: parent.server_identifier,
			character: _snapshot_body(parent.character, character),
			entities: _snapshot_entities(),
			chests: _snapshot_plain(parent.chests, 3),
			party_info: _snapshot_plain(parent.party, 3),
			party_list: _snapshot_plain(parent.party_list, 2),
			next_skill: _snapshot_next_skill(),
			pings: _snapshot_plain(parent.pings, 2),
			S: _snapshot_plain(parent.S, SNAPSHOT_DEPTH),
			storage: _snapshot_storage(),
			home,
			destination: _snapshot_plain(destination, 2),
			goal: _snapshot_plain(current_goal(), 3),
			panicking,
			panic_external,
			panic_since,
			dungeon: dungeon ? dungeon.name : null,
			cache: _snapshot_plain(cache, 3),
		};
		fetch(SNAPSHOT_URL, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(snapshot)
		}).catch(() => errlog_count("snapshot not delivered"));
		errlog_count("snapshot " + kind);
	} catch (e) {
		errlog_count("snapshot failed");
	}
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// READOUT
// --------------------------------------------------------------------------------------------------------------------------------- //

function al_errors(all) {
	_errlog_flush();
	const out = {};
	try {
		for (const k of storage_keys()) {
			if (k.indexOf(ERRLOG_KEY) !== 0) continue;
			if (!all && k !== _errlog_key()) continue;
			const blob = JSON.parse(storage_raw_read(k)) || {};
			const rows = Object.values(blob.records || {}).sort((a, b) => b.last - a.last);
			out[k.slice(ERRLOG_KEY.length)] = {
				session: blob.session,
				counts: blob.counts || {},
				deaths: blob.deaths || [],
				records: rows.map(r => ({
					...r,
					first: new Date(r.first).toISOString(),
					last: new Date(r.last).toISOString()
				})),
				timeline: blob.timeline || []
			};
		}
	} catch (e) { return "error log unreadable: " + _errlog_fmt(e); }
	return out;
}

function al_errors_clear(all) {
	try {
		const doomed = [];
		for (const k of storage_keys()) {
			if (k.indexOf(ERRLOG_KEY) === 0 && (all || k === _errlog_key())) doomed.push(k);
		}
		doomed.forEach(k => storage_remove(k));
		_errlog = { session: _errlog.session, schema: ERRLOG_SCHEMA, records: {}, timeline: [], deaths: [], counts: {}, counts_since: Date.now(), samples: [], alive: [], archive: [] };
		_errlog_heals = [];
		_errlog_vitals = [];
		_errlog_was_rip = !!character.rip;
		for (const k in _errlog_beats) delete _errlog_beats[k];
		for (const k in _errlog_beats_last) delete _errlog_beats_last[k];
		return "cleared " + doomed.length + " key(s)";
	} catch (e) { return "clear failed: " + _errlog_fmt(e); }
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// BOOT
// --------------------------------------------------------------------------------------------------------------------------------- //

on_boot("Error Log", () => {
	_errlog_start_session();
	_errlog_was_rip = !!character.rip;
	_errlog_wrap_console_error();
	on_dom(window, "error", "errlog_error", _errlog_on_error);
	on_dom(window, "unhandledrejection", "errlog_rejection", _errlog_on_rejection);
	on_dom(document, "visibilitychange", "errlog_visibilitychange", () => _errlog_lifecycle("visibilitychange"));
	on_dom(document, "freeze", "errlog_freeze", () => _errlog_lifecycle("freeze"));
	on_dom(document, "resume", "errlog_resume", () => _errlog_lifecycle("resume"));
	on_dom(window, "pagehide", "errlog_pagehide", () => _errlog_lifecycle("pagehide"));
	on_dom(window, "pageshow", "errlog_pageshow", () => _errlog_lifecycle("pageshow"));
	on_dom(window, "storage", "errlog_storage", _errlog_on_storage);
	on_socket("game_response", "errlog_game_response", _errlog_on_game_response);
	on_socket("limitdcreport", "errlog_limitdc", _errlog_on_limitdc);
	every("errlog lag probe", { ms: 500, kind: "telemetry", after: 500 }, _errlog_lag_probe);
	every("errlog vitals", { ms: ERRLOG_VITALS_MS, kind: "telemetry", fixed: true }, _errlog_sample_vitals);
	every("errlog heartbeat", { ms: ERRLOG_HEARTBEAT_MS, kind: "telemetry", fixed: true }, _errlog_heartbeat);
	every("errlog flush", { ms: ERRLOG_FLUSH_MS, kind: "telemetry", fixed: true }, _errlog_flush_tick);
});

console_api({
	al_errors: "the flight recorder for this character, or for all four with al_errors(true)",
	al_errors_clear: "clear this character's flight recorder, or all four with al_errors_clear(true)",
});
