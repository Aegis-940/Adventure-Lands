// --------------------------------------------------------------------------------------------------------------------------------- //
// ODINO — the mforest spawn: Myras holds them with her lantern (evasion) and wears her luck set only while an odino on the party is about to die; chests wait for the wave to end; Ulric rolls his loaded die, Myras wears her luck orb; Myras doesn't attack, and zaps a fresh odino only when it is the only one free and she is above 75% MP; Ulric and Riva hit the healthiest odino so the pack dies together
// --------------------------------------------------------------------------------------------------------------------------------- //

const ODINO_LUCK_LEAD_MS = 600;
const ODINO_LUCK_HIT_HP = 9000;
const ODINO_RATE_WINDOW_MS = 1000;
const ODINO_LUCK_STOP_HP_PCT = 0.60;
const ODINO_LUCK_RESUME_HP_PCT = 0.75;

let _odino_hp_trace = {};
let _odino_dying = {};
let _odino_luck_blocked = false;

function odino_luck_blocked() {
	const pct = character.hp / character.max_hp;
	if (pct < ODINO_LUCK_STOP_HP_PCT) _odino_luck_blocked = true;
	else if (pct > ODINO_LUCK_RESUME_HP_PCT) _odino_luck_blocked = false;
	return _odino_luck_blocked;
}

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

function odino_luck(ctx) {
	const wave = odino_wave(ctx);
	return wave && !odino_luck_blocked();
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
		warrior: { target_weights: { protects: 2, healthy: 1, close: 0.05 } },
		ranger: { target_weights: { healthy: 1 } },
		priest: { attack: false, loot_hold: odino_wave, zap_pull: true, zap_lone: true, zapper_min_mp_pct: 0.75 },
	},
});
