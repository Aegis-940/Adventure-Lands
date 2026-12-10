// --------------------------------------------------------------------------------------------------------------------------------- //
// MAINTENANCE — potions, restocking, and the periodic tab reload
// --------------------------------------------------------------------------------------------------------------------------------- //

// --------------------------------------------------------------------------------------------------------------------------------- //
// POTIONS
// --------------------------------------------------------------------------------------------------------------------------------- //

const POTION_POLL_MS = 50;
const POTION_MARGIN_MS = 50;

let potions_drunk = { hp: 0, mp: 0 };
let _potion_sent = null;

function potion_gives(kind) {
	for (let i = character.items.length - 1; i >= 0; i--) {
		const item = character.items[i];
		const gives = item && (G.items[item.name].gives || []).find(g => g[0] === kind);
		if (gives) return gives[1];
	}
	return 0;
}

function potion_confirmed(data) {
	if (!_potion_sent || !String(data.code || data).startsWith("pot_timeout")) return;
	potions_drunk[_potion_sent.kind]++;
	bus_emit("potion", _potion_sent);
	_potion_sent = null;
}

function potion_loop() {
	on_socket("eval", "potion_confirmed", potion_confirmed);
	every("potion_loop", { ms: POTION_POLL_MS, kind: "safety" }, potion_tick);
}

async function potion_tick() {
	if (character.c.fishing || character.c.mining || town_channel_active()) {
		return 200;
	}

	const prefer_mp = CONFIG.potions.prefer_mp === true;
	const scare_short = panicking && character.mp < skill_mp_cost("scare");
	const hp_first = !prefer_mp && !scare_short && character.hp < character.max_hp * 0.5;

	const drink = (kind, missing, threshold) => {
		if (missing < threshold) return false;
		_potion_sent = { kind, amount: potion_gives(kind), room: missing };
		use(kind);
		return true;
	};
	const drink_mp = () => drink("mp", character.max_mp - character.mp, CONFIG.potions.mp_threshold);
	const drink_hp = () => drink("hp", character.max_hp - character.hp, CONFIG.potions.hp_threshold);

	const used_potion = hp_first ? (drink_hp() || drink_mp()) : (drink_mp() || drink_hp());

	return used_potion ? G.skills.use_hp.cooldown + POTION_MARGIN_MS : POTION_POLL_MS;
}

function auto_buy_potions() {
	if (quantity("hpot1") < CONFIG.potions.min_stock) buy("hpot1", CONFIG.potions.min_stock);
	if (quantity("mpot1") < CONFIG.potions.min_stock) buy("mpot1", CONFIG.potions.min_stock);
	if (quantity("xptome") < 1) buy("xptome", 1);
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// BOOSTERS
// --------------------------------------------------------------------------------------------------------------------------------- //

const BOOSTER_NAMES = ["xpbooster", "goldbooster", "luckbooster"];
const FORTUNE_BOOSTERS = ["luckbooster", "goldbooster"];
const BOOSTER_CHECK_MS = 3600000;
const BOOSTER_FOLLOWUP_MS = 10000;

let _booster_next = 0;

function booster_running(item) {
	if (!item) return false;
	const until = Date.parse(item.expires);
	return isFinite(until) && until > Date.now();
}

function fortune_booster_slot() {
	if (!CONFIG.looting.equip_gold_gear) return null;
	for (let i = 0; i < character.items.length; i++) {
		const item = character.items[i];
		if (item && FORTUNE_BOOSTERS.includes(item.name)) return i;
	}
	return null;
}

function xp_booster_slot() {
	const reserved = fortune_booster_slot();
	for (let i = 0; i < character.items.length; i++) {
		if (i === reserved) continue;
		const item = character.items[i];
		if (item && BOOSTER_NAMES.includes(item.name)) return i;
	}
	return null;
}

function maintain_xp_booster() {
	const now = Date.now();
	if (now < _booster_next) return;
	_booster_next = now + BOOSTER_FOLLOWUP_MS;

	const slot = xp_booster_slot();
	if (slot === null) {
		log_msg("event", "🧪 No xp booster held — buying one");
		buy("xpbooster", 1);
		return;
	}

	const item = character.items[slot];
	if (item.name !== "xpbooster") {
		log_msg("event", `🧪 Shifting the spare booster in slot ${slot} to xp`);
		shift(slot, "xpbooster");
		return;
	}

	_booster_next = now + BOOSTER_CHECK_MS;
	if (booster_running(item)) return;

	log_msg("event", `🧪 Activating the xp booster in slot ${slot}`);
	activate(slot);
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// PERIODIC RESET - Reload the game tab every N hours, five minutes before the hour
// --------------------------------------------------------------------------------------------------------------------------------- //

const RESET_INTERVAL_HOURS = 12;
const RESET_MINUTE = 55;
const RESET_WINDOW_MINUTES = 2;
let _last_reset_bucket = null;
let _reset_due_bucket = null;
let _suppress_periodic_reset = false;

function set_suppress_reset(val) { _suppress_periodic_reset = val; }

function in_reset_window(when) {
	const minutes = when.getMinutes();
	if (minutes < RESET_MINUTE || minutes >= RESET_MINUTE + RESET_WINDOW_MINUTES) return false;
	return (when.getHours() + 1) % RESET_INTERVAL_HOURS === 0;
}

function schedule_periodic_reset() {
	const boot = new Date();
	if (in_reset_window(boot)) {
		_last_reset_bucket = `${boot.toDateString()}-${boot.getHours()}`;
	}

	every("periodic reset", { ms: 60000, kind: "safety", fixed: true }, () => {
		if (_suppress_periodic_reset || character.cave) return;

		const now = new Date();
		const hour = now.getHours();
		const bucket = `${now.toDateString()}-${hour}`;

		if (in_reset_window(now) && _last_reset_bucket !== bucket) {
			_reset_due_bucket = bucket;
		}
		if (!_reset_due_bucket || _last_reset_bucket === _reset_due_bucket) return;

		_last_reset_bucket = _reset_due_bucket;
		_reset_due_bucket = null;

		log_msg("event", `[reset] Periodic reload at ${hour}:${String(now.getMinutes()).padStart(2, "0")}`);
		staggered_reload();
	});
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// BOOT
// --------------------------------------------------------------------------------------------------------------------------------- //

on_boot("Maintenance", () => {
	schedule_periodic_reset();
});
