// --------------------------------------------------------------------------------------------------------------------------------- //
// ODINO — the mforest spawn: Myras holds them with her spiked shield and swaps her luck shield in just before each kill; Ulric rolls his loaded die, Myras wears her luck orb; Myras holds up to 13 and zap-pulls fresh spawns; Ulric and Riva hit the healthiest odino so the pack dies together
// --------------------------------------------------------------------------------------------------------------------------------- //

function odino_dying(ctx) {
	let lowest = null;
	for (const mob of ctx.mobs.of("odino")) {
		if (!mob.target) continue;
		if (!lowest || remaining_hp(mob) < remaining_hp(lowest)) lowest = mob;
	}
	return !!lowest && luck_due(lowest);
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
		priest: { zap_pull: true },
		warrior: { target_weights: { protects: 2, healthy: 1, close: 0.05 } },
		ranger: { target_weights: { healthy: 1 } },
	},
});
