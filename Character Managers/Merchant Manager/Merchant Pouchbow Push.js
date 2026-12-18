// --------------------------------------------------------------------------------------------------------------------------------- //
// POUCHBOW PUSH — pouchbows +9 → +10 on demand with scroll2: each roll takes the offering and the primling stack worth the most gold
// --------------------------------------------------------------------------------------------------------------------------------- //

var POUCHBOW_PUSH = {
	target: "pouchbow",
	level: 9,
	scroll: "scroll2",
	primling: "offeringp",
	essence: "offering",
	primling_value: 5000000,
	win_value: 2000000000,
	free_slots: 5,
};

var POUCHBOW_RUN_KEY = "AL_pouchbow_push";

var pouchbow_run = { active: false };

function save_pouchbow_run() {
	storage_write(POUCHBOW_RUN_KEY, pouchbow_run);
}

function pouchbow_push() {
	if (pouchbow_run.active) {
		log_msg("event", "🏹 Pouchbow push is already running.");
		return;
	}
	pouchbow_run = { active: true, rolls: 0, wins: 0, essences: 0, primlings: 0, stacked: 0 };
	save_pouchbow_run();
	log_msg("event", `🏹 Pouchbow push started: ${stock_of(POUCHBOW_PUSH.target, POUCHBOW_PUSH.level)} pouchbows at +9, `
		+ `${stock_of(POUCHBOW_PUSH.essence)} Primordial Essences, ${stock_of(POUCHBOW_PUSH.primling)} primlings.`);
}

function pouchbow_push_stop() {
	stop_pouchbow_push("stopped by hand");
}

function stop_pouchbow_push(reason) {
	pouchbow_run.active = false;
	save_pouchbow_run();
	log_msg("event", `🏹 Pouchbow push ended (${reason}). ${pouchbow_run.rolls} rolls → ${pouchbow_run.wins} at +10. `
		+ `${pouchbow_run.essences} essences and ${pouchbow_run.primlings} primlings rolled, ${pouchbow_run.stacked} primlings stacked.`);
}

function pouchbow_kit() {
	return [
		{ name: POUCHBOW_PUSH.scroll },
		{ name: POUCHBOW_PUSH.primling },
		{ name: POUCHBOW_PUSH.essence },
		{ name: POUCHBOW_PUSH.target, level: POUCHBOW_PUSH.level, fill: true },
	];
}

function pouchbow_kit_item(item) {
	return pouchbow_kit().some(it => it.name === item.name && (it.level === undefined || it.level === item.level));
}

async function stock_pouchbow_kit() {
	const in_bank = pouchbow_kit().filter(it => bag_slot(it.name, it.level) === null && stock_of(it.name, it.level) > 0);
	if (in_bank.length) {
		await bank_items(pouchbow_kit_item);
		for (const it of in_bank) {
			await withdraw_item(it.name, it.level, it.fill ? Math.max(1, character.esize - POUCHBOW_PUSH.free_slots) : null);
		}
		task_heartbeat();
	}

	if (simple_distance(character, HOME) > 10) {
		await smarter_move(HOME);
	}

	const bows = character.items.filter(it => it && it.name === POUCHBOW_PUSH.target && it.level === POUCHBOW_PUSH.level).length;
	if (bows > 0 && bag_slot(POUCHBOW_PUSH.scroll) === null) await buy_scrolls(POUCHBOW_PUSH.scroll, bows, "the pouchbow push");
	if (bows > 0 && bag_slot(POUCHBOW_PUSH.essence) === null) await buy_scrolls(POUCHBOW_PUSH.essence, 1, "the pouchbow push");

	const short = pouchbow_kit().filter(it => bag_slot(it.name, it.level) === null);
	if (short.length) {
		stop_pouchbow_push(`out of ${short.map(it => G.items[it.name].name).join(", ")}`);
		return false;
	}
	return true;
}

async function pouchbow_option(slot, offering, cost) {
	const kit = { scroll: POUCHBOW_PUSH.scroll, offering };
	const chance = await upgrade_chance(slot, kit);
	return { kit, chance, worth: chance * POUCHBOW_PUSH.win_value - cost };
}

async function best_pouchbow_option(slot) {
	const primling = await pouchbow_option(slot, POUCHBOW_PUSH.primling, POUCHBOW_PUSH.primling_value);
	const essence = await pouchbow_option(slot, POUCHBOW_PUSH.essence, G.items[POUCHBOW_PUSH.essence].g);
	return essence.worth > primling.worth ? essence : primling;
}

function stacked_primling_gain(item, option) {
	const base = G.upgrades[0][item.level + 1];
	const grace = 0.5 * (base / (item.level + 1) + 0.001);
	const step = option.kit.offering === POUCHBOW_PUSH.essence ? grace : grace / 3.2;
	return Math.min(step, upgrade_chance_cap(item, option.kit) - option.chance);
}

async function stack_pouchbow(slot) {
	let option = await best_pouchbow_option(slot);
	while (pouchbow_run.active && quantity(POUCHBOW_PUSH.primling) > 1
		&& stacked_primling_gain(character.items[slot], option) * POUCHBOW_PUSH.win_value > POUCHBOW_PUSH.primling_value) {
		await offer_grace(slot);
		pouchbow_run.stacked++;
		save_pouchbow_run();
		const next = await best_pouchbow_option(slot);
		if (next.chance <= option.chance) return next;
		option = next;
	}
	return option;
}

async function pouchbow_push_step() {
	if (stock_of(POUCHBOW_PUSH.target, POUCHBOW_PUSH.level) === 0) {
		stop_pouchbow_push("no pouchbows left at +9");
		return;
	}
	if (!await stock_pouchbow_kit()) return;

	const slot = bag_slot(POUCHBOW_PUSH.target, POUCHBOW_PUSH.level);
	const { kit, chance } = await stack_pouchbow(slot);
	if (!pouchbow_run.active) return;

	use_mass_production(POUCHBOW_PUSH.level);
	const result = await upgrade_in_lucky_slot(slot, inventory_slot(kit.scroll), inventory_slot(kit.offering));
	pouchbow_run.rolls++;
	pouchbow_run[kit.offering === POUCHBOW_PUSH.essence ? "essences" : "primlings"]++;
	if (result.success) pouchbow_run.wins++;
	save_pouchbow_run();
	log_msg("event", `${result.success ? "🎉 POUCHBOW +10!" : "❌ Pouchbow +9 lost"} at ${(chance * 100).toFixed(2)}% with ${G.items[kit.offering].name} `
		+ `(${pouchbow_run.wins} of ${pouchbow_run.rolls} so far).`);
	await restore_lucky_slot();
	task_heartbeat();
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// BOOT
// --------------------------------------------------------------------------------------------------------------------------------- //

on_boot("Merchant Pouchbow Push", () => {
	pouchbow_run = storage_read(POUCHBOW_RUN_KEY) || { active: false };
});

console_api({
	pouchbow_push: "roll every +9 pouchbow in stock for +10",
	pouchbow_push_stop: "stop the pouchbow push after the current roll",
});
