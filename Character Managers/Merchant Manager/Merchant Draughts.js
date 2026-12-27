// --------------------------------------------------------------------------------------------------------------------------------- //
// MERCHANT DRAUGHTS — Cipher Draughts for Myras: brewed at the start of a delivery run that was happening anyway, handed over at the end
// --------------------------------------------------------------------------------------------------------------------------------- //

var DRAUGHT = "cipherdraught";
var DRAUGHT_POTION = "hpot0";
var DRAUGHT_DRINKER = "Myras";
var DRAUGHT_LOW = 10;
var DRAUGHT_STOCK = 50;
var DRAUGHT_INGREDIENT_FLOOR = 100;

function draughts_wanted() {
	const status = party_state(DRAUGHT_DRINKER);
	if (!status || status.rip || !(status.draughts <= DRAUGHT_LOW)) return 0;
	return DRAUGHT_STOCK - status.draughts;
}

function draughts_brewable() {
	const spare = cipher_ingredients().map(name => quantity(name) - DRAUGHT_INGREDIENT_FLOOR);
	return Math.max(0, Math.min(...spare, max_craftable_by_space(DRAUGHT)));
}

async function brew_draughts() {
	const count = Math.min(draughts_wanted() - quantity(DRAUGHT), draughts_brewable());
	if (count <= 0) return;
	try {
		await leave_bank();
		const potions = count - quantity(DRAUGHT_POTION);
		if (potions > 0) await buy(DRAUGHT_POTION, potions);
		const brewed = await craft_batch(DRAUGHT, count);
		log_msg("event", `🧪 Brewed ${brewed} of ${count} Cipher Draughts for ${DRAUGHT_DRINKER}`);
	} catch (e) {
		catcher(e, "brew_draughts");
	}
}

async function hand_over_draughts() {
	const count = Math.min(draughts_wanted(), quantity(DRAUGHT));
	if (count <= 0 || !member_within_range(DRAUGHT_DRINKER, MERCHANT_SEND_RANGE)) return;
	try {
		await send_item(DRAUGHT_DRINKER, locate_item(DRAUGHT), count);
		log_msg("event", `🧪 Sent ${count} Cipher Draughts to ${DRAUGHT_DRINKER}`);
	} catch (e) {
		log_msg("warn", `🧪 Cipher Draughts to ${DRAUGHT_DRINKER} failed: ${e?.reason || e?.response || e}`);
	}
}
