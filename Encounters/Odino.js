// --------------------------------------------------------------------------------------------------------------------------------- //
// ODINO — the mforest spawn: Myras holds them with her lantern (evasion) and wears her luck set only while an odino on the party is about to die; chests wait for the wave to end; Ulric rolls his loaded die, Myras wears her luck orb; Myras doesn't attack, and zaps a fresh odino only when it is the only one free and she is above 75% MP; Ulric and Riva hit the healthiest odino so the pack dies together, temps last so the next wave cascades in full
// --------------------------------------------------------------------------------------------------------------------------------- //

const ODINO_LUCK_LEAD_MS = 600;
const ODINO_LUCK_HIT_HP = 9000;
const ODINO_RATE_WINDOW_MS = 1000;

let _odino_hp_trace = {};
let _odino_dying = {};
function odino_wave(ctx) {
	const now = Date.now();
	const traces = {};
	const dying = {};
	for (const mob of ctx.mobs.of("odino")) {
		if (!mob.target) continue;
		const trace = (_odino_hp_trace[mob.id] || []).filter(s => now - s.t <= ODINO_RATE_WINDOW_MS);
		trace.push({ t: now, hp: mob.hp });
		traces[mob.id] = trace;
		const rate = (trace[0].hp - mob.hp) / ODINO_RATE_WINDOW_MS;
		if (_odino_dying[mob.id] || remaining_hp(mob) <= rate * ODINO_LUCK_LEAD_MS + ODINO_LUCK_HIT_HP) dying[mob.id] = true;
	}
	_odino_hp_trace = traces;
	_odino_dying = dying;
	return Object.keys(dying).length > 0;
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// TEMPS — the server's grow cascade replayed from monster ids, so the party can leave the odinos that never respawn for last
// --------------------------------------------------------------------------------------------------------------------------------- //

const ODINO_COUNT = 7;
const ODINO_SPAWN_POLL_MS = 50;
const ODINO_SAME_CALL_MS = 120;
const ODINO_TEMPS_LAST_BIAS = 0.1;
const ODINO_INSTANT_LIVE = Math.floor(ODINO_COUNT * 2 / 3);
const ODINO_WAVE_RECORDER = "Ulric";

let _odino_seen = null;
let _odino_temps = {};
let _odino_last_spawn = 0;
let _odino_last_spawn_at = 0;
let _odino_temps_left = 0;
let _odino_born = {};
let _odino_wave = null;

function odino_cascade_temps(live) {
	return live + 1 <= ODINO_COUNT / 2 ? 2 * (3 - live) : 0;
}

function odino_track_spawns() {
	const alive = [];
	for (const id in parent.entities) {
		const e = parent.entities[id];
		if (e.type === "monster" && e.mtype === "odino" && !e.dead) alive.push(e);
	}

	if (!_odino_seen) {
		_odino_seen = new Set(alive.map(e => e.id));
		_odino_last_spawn = Math.max(0, ...alive.map(e => +e.id));
		return;
	}

	const now = Date.now();
	const alive_ids = new Set(alive.map(e => e.id));
	odino_wave_deaths(now, [..._odino_seen].filter(id => !alive_ids.has(id)));

	const fresh = alive.filter(e => !_odino_seen.has(e.id) && +e.id > _odino_last_spawn).sort((a, b) => a.id - b.id);
	let live = alive.filter(e => _odino_seen.has(e.id)).length;
	for (const e of fresh) {
		const id = +e.id;
		const same_call = id === _odino_last_spawn + 1 && now - _odino_last_spawn_at <= ODINO_SAME_CALL_MS;
		if (!same_call) {
			_odino_temps_left = odino_cascade_temps(live);
			if (_odino_temps_left > 0) odino_wave_cascade(now, live, _odino_temps_left);
		} else if (_odino_temps_left > 0) {
			_odino_temps[e.id] = true;
			_odino_temps_left--;
		}
		live++;
		_odino_last_spawn = id;
		_odino_last_spawn_at = now;
		_odino_born[e.id] = now;
		if (_odino_wave) _odino_wave.spawns++;
	}

	odino_wave_pulls(now, alive);
	_odino_seen = alive_ids;
	for (const id in _odino_temps) {
		if (!alive_ids.has(id)) delete _odino_temps[id];
	}
	for (const id in _odino_born) {
		if (!alive_ids.has(id)) delete _odino_born[id];
	}
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// WAVE RECORDER — one record per cascade to cascade: how full the cascade was, and what kept the field from emptying
// --------------------------------------------------------------------------------------------------------------------------------- //

function odino_wave_deaths(now, dead) {
	const w = _odino_wave;
	if (!w || !dead.length) return;
	let live = _odino_seen.size;
	for (const id of dead) {
		w.kills++;
		if (_odino_temps[id]) w.temps_killed++;
		else if (live <= ODINO_INSTANT_LIVE) w.instant_respawns++;
		live--;
		if (!w.first_kill) w.first_kill = now;
		w.last_kill = now;
	}
}

function odino_wave_pulls(now, alive) {
	const w = _odino_wave;
	if (!w) return;
	w.peak = Math.max(w.peak, alive.length);
	for (const e of alive) {
		if (!e.target || !_odino_born[e.id]) continue;
		w.pulls.push(now - _odino_born[e.id]);
		delete _odino_born[e.id];
	}
}

function odino_wave_cascade(now, live, temps) {
	const w = _odino_wave;
	if (w && w.kills && character.name === ODINO_WAVE_RECORDER && home === "odino") {
		const pulls = w.pulls.slice().sort((a, b) => a - b);
		errlog_archive("odino_wave", {
			live_before: w.live,
			temps: w.temps,
			peak: w.peak,
			spawns: w.spawns,
			kills: w.kills,
			temps_killed: w.temps_killed,
			instant_respawns: w.instant_respawns,
			kill_span_ms: w.last_kill - w.first_kill,
			empty_ms: now - w.last_kill,
			cycle_ms: now - w.at,
			pull_ms_median: pulls.length ? pulls[Math.floor(pulls.length / 2)] : null,
			pull_ms_max: pulls.length ? pulls[pulls.length - 1] : null,
		});
	}
	_odino_wave = { at: now, live, temps, peak: 0, spawns: 0, kills: 0, temps_killed: 0, instant_respawns: 0, first_kill: 0, last_kill: 0, pulls: [] };
}

function odino_is_temp(mob) {
	return !!_odino_temps[mob.id];
}

function odino_start() {
	every("odino spawns", { ms: ODINO_SPAWN_POLL_MS, kind: "automation" }, odino_track_spawns);
}

function odino_luck(ctx) {
	const wave = odino_wave(ctx);
	return wave && !luck_hp_blocked();
}

encounter("odino", {
	tier: "spawn",
	homes: ["odino"],
	mtypes: ["odino"],
	gear: {
		warrior: { orb: "orb_dps" },
		priest: { loadout: ctx => odino_luck(ctx) ? "odino_luck" : "odino_guard", orb: "orb_luck" },
	},
	home_settings: {
		priest: { aggro_cap: 13 },
	},
	settings: {
		warrior: { target_weights: { protects: 2, healthy_temps_last: 1, close: 0.05 } },
		ranger: { target_weights: { healthy_temps_last: 1 } },
		priest: { attack: false, loot_hold: odino_wave, zap_pull: true, zap_lone: true, zapper_min_mp_pct: 0.75 },
		all: { temps_last_bias: ODINO_TEMPS_LAST_BIAS },
	},
	traits: {
		all: { temp: odino_is_temp },
	},
});
