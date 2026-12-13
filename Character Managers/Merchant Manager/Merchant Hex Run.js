// --------------------------------------------------------------------------------------------------------------------------------- //
// HEX RUN — one-off: rabbit's foot +2 to Myras, crypt earring +3 to Ulric, three Mummy's Hex +0 compounded to +1 for Ulric
// --------------------------------------------------------------------------------------------------------------------------------- //

var HEX_RUN = {
	foot: { name: "rabbitsfoot", level: 2, to: "Myras" },
	earring: { name: "cearring", level: 3, to: "Ulric" },
	hex: { name: "mummyhex", level: 0, from: "Ulric" },
	scroll: "cscroll2",
	primling: "offeringp",
	essence: "offering",
	odds: 0.9999,
	free_slots: 8,
	reach_ms: 10 * 60 * 1000,
	give_wait_ms: 20000,
};

var hex_run = { active: false, essence: false };

function hex_upgrade_run(options) {
	if (hex_run.active) {
		log_msg("event", "💍 Hex run is already going.");
		return;
	}
	hex_run = { active: true, essence: !!(options && options.essence) };
	log_msg("event", `💍 Hex run started${hex_run.essence ? " (an Essence may be used)" : ""}.`);
}

function hex_upgrade_stop() {
	end_hex_run("stopped by hand");
}

function end_hex_run(reason) {
	hex_run.active = false;
	log_msg("event", `💍 Hex run ended: ${reason}.`);
}

function bag_count(name, level) {
	return character.items.filter(it => it && it.name === name && (it.level || 0) === level).length;
}

function bank_count(name, level) {
	return stock_of(name, level) - bag_count(name, level);
}

function hex_kit_item(item) {
	return [HEX_RUN.foot, HEX_RUN.earring, HEX_RUN.hex].some(want => item.name === want.name && (item.level || 0) === want.level)
		|| (item.name === HEX_RUN.hex.name && item.level === 1)
		|| [HEX_RUN.scroll, HEX_RUN.primling, HEX_RUN.essence].includes(item.name);
}

async function stock_hex_kit() {
	const wanted = [
		{ name: HEX_RUN.foot.name, level: HEX_RUN.foot.level, n: 1 - bag_count(HEX_RUN.foot.name, HEX_RUN.foot.level) },
		{ name: HEX_RUN.earring.name, level: HEX_RUN.earring.level, n: 1 - bag_count(HEX_RUN.earring.name, HEX_RUN.earring.level) },
		{ name: HEX_RUN.hex.name, level: HEX_RUN.hex.level, n: bag_count(HEX_RUN.hex.name, 1) ? 0 : 3 - bag_count(HEX_RUN.hex.name, HEX_RUN.hex.level) },
		{ name: HEX_RUN.scroll, level: null, n: inventory_slot(HEX_RUN.scroll) === null ? 1 : 0 },
		{ name: HEX_RUN.primling, level: null, n: inventory_slot(HEX_RUN.primling) === null ? 1 : 0 },
		{ name: HEX_RUN.essence, level: null, n: hex_run.essence && inventory_slot(HEX_RUN.essence) === null ? 1 : 0 },
	].map(w => ({ ...w, n: Math.min(w.n, w.level === null ? stock_of(w.name) - quantity(w.name) : bank_count(w.name, w.level)) }))
		.filter(w => w.n > 0);
	if (!wanted.length) return;

	if (character.esize < HEX_RUN.free_slots) await bank_items(hex_kit_item);
	for (const w of wanted) {
		await withdraw_item(w.name, w.level, w.n);
		task_heartbeat();
	}
}

async function reach_member(name, abandoned) {
	const deadline = Date.now() + HEX_RUN.reach_ms;
	let last = null;
	while (!member_within_range(name) && Date.now() < deadline && !abandoned()) {
		const status = party_state(name);
		if (status && !status.rip && (!last || last.map !== status.map || Math.hypot(status.x - last.x, status.y - last.y) > 160)) {
			last = { map: status.map, x: status.x, y: status.y };
			smarter_move(last).catch(e => {
				if (e?.reason !== "interrupted") catcher(e, "reach_member: smarter_move to " + name);
			});
		}
		task_heartbeat();
		await sleep(3000);
	}
	if (member_within_range(name)) return true;
	end_hex_run(`couldn't reach ${name}; run it again to carry on`);
	return false;
}

async function give_to(want) {
	const num = character.items.findIndex(it => it && it.name === want.name && (it.level || 0) === want.level);
	if (num === -1) {
		log_msg("info", `💍 No ${want.name}+${want.level} in my bag for ${want.to}, skipping.`);
		return;
	}
	await send_item(want.to, num, 1);
	log_msg("event", `💍 Sent ${want.name}+${want.level} to ${want.to}`);
}

async function take_hex_from_ulric(abandoned) {
	const short = 3 - bag_count(HEX_RUN.hex.name, HEX_RUN.hex.level);
	if (short <= 0 || bag_count(HEX_RUN.hex.name, 1)) return true;
	if (short > 1) {
		end_hex_run(`only ${3 - short} ${HEX_RUN.hex.name}+0 in hand, Ulric's would make ${4 - short}`);
		return false;
	}
	if (!await reach_member(HEX_RUN.hex.from, abandoned)) return false;
	send_cm(HEX_RUN.hex.from, { type: "give_item", item: HEX_RUN.hex.name, level: HEX_RUN.hex.level });
	const got = await wait_until(() => bag_count(HEX_RUN.hex.name, HEX_RUN.hex.level) >= 3, HEX_RUN.give_wait_ms, 250);
	if (!got) end_hex_run(`${HEX_RUN.hex.from} didn't send his ${HEX_RUN.hex.name}+0`);
	return got;
}

async function compound_chance(slots, scroll, offering) {
	const reply = await compound(slots[0], slots[1], slots[2], scroll, offering, true);
	return reply.chance;
}

async function compound_hexes() {
	if (bag_count(HEX_RUN.hex.name, 1)) return true;

	if (simple_distance(character, HOME) > 10) await smarter_move(HOME);
	if (inventory_slot(HEX_RUN.scroll) === null && !await buy_scrolls(HEX_RUN.scroll, 1, "the hex compound")) {
		end_hex_run(`no ${HEX_RUN.scroll}`);
		return false;
	}

	const slots = character.items.map((it, i) => it && it.name === HEX_RUN.hex.name && (it.level || 0) === 0 ? i : -1)
		.filter(i => i !== -1).slice(0, 3);
	for (const i of slots) {
		if (character.items[i].l) await unlock_item(i);
	}

	const scroll = inventory_slot(HEX_RUN.scroll);
	const offerings = [null, HEX_RUN.primling].concat(hex_run.essence ? [HEX_RUN.essence] : []);
	const odds = [];
	let pick = undefined;
	for (const name of offerings) {
		const slot = name === null ? null : inventory_slot(name);
		if (name !== null && slot === null) continue;
		const chance = await compound_chance(slots, scroll, slot);
		odds.push(`${name || "no offering"} ${(chance * 100).toFixed(2)}%`);
		if (chance >= HEX_RUN.odds) {
			pick = slot;
			break;
		}
	}
	log_msg("event", `💍 Hex compound odds: ${odds.join(", ")}`);
	if (pick === undefined) {
		end_hex_run(`no kit reaches ${HEX_RUN.odds * 100}%; hex_upgrade_run({ essence: true }) adds an Essence (100%)`);
		return false;
	}

	use_mass_production(0);
	const result = await compound(slots[0], slots[1], slots[2], scroll, pick);
	task_heartbeat();
	if (!result || !result.success) {
		end_hex_run("the compound failed");
		return false;
	}
	log_msg("event", "💍 Mummy's Hex +1!");
	return true;
}

async function hex_run_task(abandoned) {
	await stock_hex_kit();

	if (bag_count(HEX_RUN.foot.name, HEX_RUN.foot.level)) {
		if (!await reach_member(HEX_RUN.foot.to, abandoned)) return;
		await give_to(HEX_RUN.foot);
	}
	if (!await take_hex_from_ulric(abandoned)) return;
	if (bag_count(HEX_RUN.earring.name, HEX_RUN.earring.level)) {
		if (!await reach_member(HEX_RUN.earring.to, abandoned)) return;
		await give_to(HEX_RUN.earring);
	}
	if (!await compound_hexes()) return;

	if (!await reach_member(HEX_RUN.hex.from, abandoned)) return;
	await give_to({ name: HEX_RUN.hex.name, level: 1, to: HEX_RUN.hex.from });
	end_hex_run("done");
}

function should_run_hex_run() {
	return hex_run.active && merchant_task === "Idle";
}

function handle_hex_run_state() {
	return run_task("Hex Run", hex_run_task, () => end_hex_run("a step threw, see the error above"));
}

console_api({
	hex_upgrade_run: "one-off: rabbitsfoot+2 to Myras, cearring+3 to Ulric, his mummyhex+0 and two from the bank compounded to +1 for him (primling only if needed for 99.99%; { essence: true } allows an Essence)",
	hex_upgrade_stop: "stop the hex run after the current step",
});
