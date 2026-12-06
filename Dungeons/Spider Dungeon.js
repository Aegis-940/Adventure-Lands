// --------------------------------------------------------------------------------------------------------------------------------- //
// SPIDER DUNGEON — the healer leads the party through the spider instance
// --------------------------------------------------------------------------------------------------------------------------------- //

DUNGEONS.spider = {
	name: "Spider Dungeon",
	map: "spider_instance",
	home: "giantspider",
	key: "spiderkey",
	key_count: 5,
	entrance: { map: "gateway", x: -322, y: -203 },
	exit: { map: "gateway", x: -322, y: -203 },
	flags: {
		leader_manual: true,
		ignore_events: true,
		center_on_tank: true,
		stack_on_center: true,
		combat_always_on: true,
		nearest_first: true,
		no_cleave: true,
		no_agitate: true,
		no_zap: true,
		tank_pulls_only: true,
		fight_through_tank_panic: true,
		keep_boss_cursed: true,
		circle_on_self: true,
		skip_panic: true,
		absorb_nearby: true,
		aggroed_only: true,
		defensive_targeting: true,
		orb: "orb_dps",
		kill_luck: true,
		engage_radius: 50,
		cohesion_range: 50,
		cohesion_regroup: 30,
	},
	bosses: [
		{ mtype: "spiderr", x: 0, y: -1515 },
		{ mtype: "spiderbr", x: 192, y: -1533 },
		{ mtype: "spiderbl", x: -188, y: -1515 }
	]
};
