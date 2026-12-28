// --------------------------------------------------------------------------------------------------------------------------------- //
// MERCHANT CONFIG — tunables, locations, and the task flag every other Merchant file reads
// --------------------------------------------------------------------------------------------------------------------------------- //

function upgrade_target() {
	return { name: setting("upgrade_target"), level: setting("upgrade_level"), count: setting("upgrade_count") };
}

function craft_targets() {
	const name = setting("craft_target");
	const targets = [{ name: PHOENIX_CRAFT }];
	return name && name !== PHOENIX_CRAFT ? targets.concat({ name }) : targets;
}

var CONFIG = {
	locations: {
		HOME: { map: "main", x: -87, y: -96 },
		BANK_LOCATION: { map: "bank", x: 0, y: -37 },
		POTION_SHOP: { map: "main", x: -87, y: -150 },
		FISHING_SPOT: { map: "main", x: -1116, y: -285 },
		MINING_SPOT: { map: "tunnel", x: 244, y: -153 },
	},
	party: {
		members: ["Ulric", "Myras", "Riva"],
		nearby_trigger_range: 200,
		action_range: 350,
	},
	delivery: {
		free_slots_threshold: 10,
		gold_threshold: 20000000,
	},
	upgrade_gold_threshold: 100000000,
	potions: {
		hp_threshold: 500,
		mp_threshold: 500,
	},
	do_not_bank: ["tracker", "computer", "hpot1", "mpot1", "verdantspore", "frostscale", "embercoal", "gloomfeather", "cipherdraught", "frostfang"],
	min_bank_free_space: 10,
	min_free_inventory_slots: 3,
	priorities: ["dead", "totem", "delivering", "banking", "cipher", "trick_or_treat", "lolipops", "pouchbows", "upgrading", "fishing", "mining", "crafting", "exchanging"],
};

var equipment_sets = {
	default: [
		{ slot: "mainhand", item_name: "broom", level: 9 },
		{ slot: "offhand", item_name: "wbookhs", level: 1 },
	],
	rod: [{ slot: "mainhand", item_name: "rod" }],
	pickaxe: [{ slot: "mainhand", item_name: "pickaxe" }],
};

var HOME = CONFIG.locations.HOME;
var BANK_LOCATION = CONFIG.locations.BANK_LOCATION;
var PARTY = CONFIG.party.members;

var merchant_task = "Idle";
var merchant_task_generation = 0;
var _task_yielded = false;

function set_task(label) {
	merchant_task = label;
}

function begin_task(label) {
	set_task(label);
	return merchant_task_generation;
}

function end_task(generation) {
	if (generation === merchant_task_generation) set_task("Idle");
}

async function run_task(label, body, on_error) {
	if (merchant_task !== "Idle") return;
	const generation = begin_task(label);
	_task_yielded = false;
	try {
		await body(() => _task_yielded || generation !== merchant_task_generation);
	} catch (e) {
		catcher(e, "task " + label);
		if (on_error) on_error(e);
	} finally {
		end_task(generation);
	}
}

function yield_task() {
	_task_yielded = true;
}

function abandon_task() {
	set_task("Idle");
	merchant_task_generation++;
}
