// --------------------------------------------------------------------------------------------------------------------------------- //
// TOTEM SWAP (temporary) — the banked Paleclaw Totem +1 to Ulric, and the +0 he takes off to Riva
// --------------------------------------------------------------------------------------------------------------------------------- //

var TOTEM_SWAP = {
	key: "AL_totem_swap",
	item: "paleclaw",
	retry_ms: 60000,
	wait_ms: 20000,
};

var _totem_swap_retry_at = 0;

function totem_swap_done() {
	return !!storage_read(TOTEM_SWAP.key)?.done;
}

function wears_totem(name, level) {
	const worn = get_player(name)?.slots.amulet;
	return !!worn && worn.name === TOTEM_SWAP.item && (worn.level || 0) === level;
}

function holds_totem(level) {
	return gear_bag_slot(TOTEM_SWAP.item, level) !== -1;
}

function should_run_totem_swap() {
	return merchant_task === "Idle"
		&& !totem_swap_done()
		&& Date.now() >= _totem_swap_retry_at
		&& ["Ulric", "Riva"].every(delivery_alive);
}

async function fetch_totem() {
	await go_to_bank_floor("bank");
	await bank_items(item => item.name === TOTEM_SWAP.item);
	await go_to_bank_floor("bank");
	await withdraw_item(TOTEM_SWAP.item, 1, 1);
	await wait_until(() => holds_totem(1), 3000, 100);
}

async function totem_to_ulric() {
	await go_to_member("Ulric");
	if (holds_totem(1)) await give_item("Ulric", TOTEM_SWAP.item, 1);
	await wait_until(() => holds_totem(0), TOTEM_SWAP.wait_ms, 250);
}

async function totem_to_riva() {
	await go_to_member("Riva");
	await give_item("Riva", TOTEM_SWAP.item, 0);
	await wait_until(() => wears_totem("Riva", 0), TOTEM_SWAP.wait_ms, 250);
}

function handle_totem_swap_state() {
	return run_task("Totem Swap", async () => {
		try {
			if (!holds_totem(0) && !holds_totem(1)) await fetch_totem();
			if (!holds_totem(0)) await totem_to_ulric();
			if (holds_totem(0)) await totem_to_riva();
			if (wears_totem("Ulric", 1) && wears_totem("Riva", 0)) {
				storage_write(TOTEM_SWAP.key, { done: true });
				log_msg("event", "🐾 Totem swap done: Ulric wears the +1, Riva the +0.");
			}
		} finally {
			_totem_swap_retry_at = Date.now() + TOTEM_SWAP.retry_ms;
		}
	});
}
