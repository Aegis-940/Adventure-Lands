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
const ODINO_TAIL_DEFAULT = { bias: 0.1, swing_normals: false };
const ODINO_INSTANT_LIVE = Math.floor(ODINO_COUNT * 2 / 3);
const ODINO_WAVE_RECORDER = "Ulric";

let _odino_seen = null;
let _odino_temps = {};
let _odino_last_spawn = 0;
let _odino_last_spawn_at = 0;
let _odino_temps_left = 0;
let _odino_life = {};
let _odino_wave = null;
let _odino_wave_seq = 0;
let _odino_poll_at = 0;
let _odino_poll_dmg = 0;

function odino_cascade_temps(live) {
	return live + 1 <= ODINO_COUNT / 2 ? 2 * (3 - live) : 0;
}

function odino_track_spawns() {
	const alive = [];
	for (const id in parent.entities) {
		const e = parent.entities[id];
		if (e.type === "monster" && e.mtype === "odino" && !e.dead) alive.push(e);
	}

	const now = Date.now();
	if (!_odino_seen) {
		_odino_seen = new Set(alive.map(e => e.id));
		_odino_last_spawn = Math.max(0, ...alive.map(e => +e.id));
		_odino_poll_at = now;
		return;
	}

	const alive_ids = new Set(alive.map(e => e.id));
	odino_wave_density(now);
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
		_odino_life[e.id] = { seq: _odino_wave_seq, born: now, pulled: 0, dmg: 0, max_hp: e.max_hp, temp: !!_odino_temps[e.id] };
		if (_odino_wave) _odino_wave.spawns++;
	}

	odino_wave_pulls(now, alive);
	_odino_seen = alive_ids;
	for (const id in _odino_temps) {
		if (!alive_ids.has(id)) delete _odino_temps[id];
	}
	for (const id in _odino_life) {
		if (!alive_ids.has(id)) delete _odino_life[id];
	}
}

function odino_is_temp(mob) {
	return !!_odino_temps[mob.id];
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// WAVE RECORDER — one record per cascade to cascade: how full the cascade was, every death in it, and the damage at each count alive
// --------------------------------------------------------------------------------------------------------------------------------- //

function odino_on_hit(data) {
	const life = _odino_life[data.id];
	if (!life || data.heal || !data.damage) return;
	life.dmg += data.damage;
	_odino_poll_dmg += data.damage;
}

function odino_wave_density(now) {
	const w = _odino_wave;
	if (w) {
		const n = _odino_seen.size;
		w.alive_ms[n] = (w.alive_ms[n] || 0) + now - _odino_poll_at;
		w.alive_dmg[n] = (w.alive_dmg[n] || 0) + _odino_poll_dmg;
	}
	_odino_poll_at = now;
	_odino_poll_dmg = 0;
}

function odino_wave_deaths(now, dead) {
	const w = _odino_wave;
	if (!w || !dead.length) return;
	let live = _odino_seen.size;
	for (const id of dead) {
		const life = _odino_life[id];
		const temp = !!_odino_temps[id];
		w.kills++;
		if (temp) w.temps_killed++;
		else if (live <= ODINO_INSTANT_LIVE) w.instant_respawns++;
		if (life) {
			w.deaths.push({
				wave: life.seq,
				t: now - w.at,
				temp: temp ? 1 : 0,
				live,
				over: Math.round(life.dmg - life.max_hp),
				pull: life.pulled ? life.pulled - life.born : null,
				life: now - life.born,
			});
		}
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
		const life = _odino_life[e.id];
		if (!e.target || !life || life.pulled) continue;
		life.pulled = now;
		w.pulls.push(now - life.born);
	}
}

function odino_wave_cascade(now, live, temps) {
	const w = _odino_wave;
	if (w && w.kills && character.name === ODINO_WAVE_RECORDER && home === "odino") {
		const pulls = w.pulls.slice().sort((a, b) => a - b);
		errlog_archive("odino_wave", {
			wave: w.seq,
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
			deaths: w.deaths,
			alive_ms: w.alive_ms,
			alive_dmg: w.alive_dmg,
		});
	}
	_odino_wave_seq++;
	_odino_wave = {
		seq: _odino_wave_seq, at: now, live, temps, peak: 0, spawns: 0, kills: 0, temps_killed: 0, instant_respawns: 0,
		first_kill: 0, last_kill: 0, pulls: [], deaths: [], alive_ms: {}, alive_dmg: {},
	};
}

function odino_start() {
	every("odino spawns", { ms: ODINO_SPAWN_POLL_MS, kind: "automation" }, odino_track_spawns);
	if (character.name === ODINO_WAVE_RECORDER) on_socket("hit", "odino_wave_hits", odino_on_hit);
}

function odino_tail() {
	return experiment_value("odino_tail", ODINO_TAIL_DEFAULT);
}

function odino_warrior_weights() {
	if (odino_tail().swing_normals) return { protects: 2, engaged_normal: 1.5, healthy_temps_last: 1, close: 0.05 };
	return { protects: 2, healthy_temps_last: 1, close: 0.05 };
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
		warrior: { target_weights: () => odino_warrior_weights() },
		ranger: { target_weights: { healthy_temps_last: 1 } },
		priest: { attack: false, loot_hold: odino_wave, zap_pull: true, zap_lone: true, zapper_min_mp_pct: 0.75 },
		all: { temps_last_bias: () => odino_tail().bias },
	},
	traits: {
		all: { temp: odino_is_temp },
	},
});
