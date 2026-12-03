// --------------------------------------------------------------------------------------------------------------------------------- //
// ODINO — the mforest spawn: Myras holds them with her spiked shield and swaps her luck shield in just before each kill; Ulric rolls his loaded die, Myras wears her luck orb; Myras holds up to 13 and zap-pulls fresh spawns; Ulric and Riva hit the healthiest odino so the pack dies together
// --------------------------------------------------------------------------------------------------------------------------------- //

const ODINO_WAVE_HOLD_MS = 1500;
const ODINO_LUCK_STOP_HP_PCT = 0.60;
const ODINO_LUCK_RESUME_HP_PCT = 0.75;

let _odino_luck_until = 0;
let _odino_luck_blocked = false;

function odino_luck_blocked() {
	const pct = character.hp / character.max_hp;
	if (pct < ODINO_LUCK_STOP_HP_PCT) _odino_luck_blocked = true;
	else if (pct > ODINO_LUCK_RESUME_HP_PCT) _odino_luck_blocked = false;
	return _odino_luck_blocked;
}

function odino_dying(ctx) {
	if (odino_luck_blocked()) {
		_odino_luck_until = 0;
		return false;
	}
	let lowest = null;
	for (const mob of ctx.mobs.of("odino")) {
		if (!mob.target) continue;
		if (!lowest || remaining_hp(mob) < remaining_hp(lowest)) lowest = mob;
	}
	if (lowest && luck_due(lowest)) _odino_luck_until = Date.now() + ODINO_WAVE_HOLD_MS;
	return Date.now() < _odino_luck_until;
}

encounter("odino", {
	tier: "spawn",
	homes: ["odino"],
	mtypes: ["odino"],
	gear: {
		warrior: { orb: "orb_dps" },
		priest: { loadout: ctx => odino_dying(ctx) ? "odino_luck" : "spiked", orb: "orb_luck" },
	},
	home_settings: {
		priest: { aggro_cap: 13 },
	},
	settings: {
		all: { panic_clearance: 90 },
		priest: { zap_pull: true },
		warrior: { target_weights: { protects: 2, healthy: 1, close: 0.05 } },
		ranger: { target_weights: { healthy: 1 } },
	},
});
