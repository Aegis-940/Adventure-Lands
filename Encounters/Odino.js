// --------------------------------------------------------------------------------------------------------------------------------- //
// ODINO — the mforest spawn: Myras holds them with her spiked shield and swaps her luck shield in just before each kill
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
		priest: { loadout: ctx => odino_dying(ctx) ? "luck" : "spiked" },
	},
});
