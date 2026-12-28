// --------------------------------------------------------------------------------------------------------------------------------- //
// WOLF — the winterland spawn: Myras zaps every wolf onto her the moment it is free, the Stompy too; Ulric and Riva hit the healthiest wolf so the pack thins out together; Myras wears her luck gear throughout and curses nothing but bosses
// --------------------------------------------------------------------------------------------------------------------------------- //

encounter("wolf", {
	tier: "spawn",
	homes: ["wolf"],
	mtypes: ["wolf"],
	gear: {
		priest: { loadout: "odino_luck", orb: "orb_luck", amulet: "uhills_amulet" },
	},
	home_settings: {
		priest: { aggro_cap: 13 },
	},
	settings: {
		warrior: { target_weights: { protects: 2, healthy: 1, close: 0.05 } },
		ranger: { target_weights: { healthy: 1 } },
		priest: { curse: false, zap_pull: true, zapper_min_mp_pct: 0.4 },
	},
});

encounter("stompy", {
	mtypes: ["stompy"],
	traits: {
		all: { pull: true },
	},
});
