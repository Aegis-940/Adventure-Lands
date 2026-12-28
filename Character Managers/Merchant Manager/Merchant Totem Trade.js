// --------------------------------------------------------------------------------------------------------------------------------- //
// MERCHANT TOTEM TRADE — one errand: the first frostfang the party hands him goes to sichi for a Paleclaw Totem, then he comes home
// --------------------------------------------------------------------------------------------------------------------------------- //

var TOTEM_TRADE = {
	give: "frostfang",
	take: "paleclaw",
	take_level: 1,
	seller: "sichi",
	server: { region: "US", id: "IV" },
	spot: { map: "main", x: 135, y: 5 },
};

var TOTEM_TRADE_KEY = "AL_totem_trade";
var TOTEM_LISTING_URL = "https://aldata.earthiverse.ca/merchants";
var TOTEM_LISTING_MS = 60 * 1000;
var TOTEM_LISTING_TIMEOUT_MS = 8000;
var TOTEM_SWITCH_GAP_MS = 60 * 1000;
var TOTEM_TRIP_MAX_MS = 20 * 60 * 1000;
var TOTEM_WAIT_MS = 10 * 60 * 1000;
var TOTEM_RETRY_MS = 30 * 60 * 1000;
var TOTEM_REACH = 100;
var TOTEM_STEP_MS = 1000;
var TOTEM_REPLY_MS = 5000;
var TOTEM_YIELDING_TASKS = ["Upgrading", "Crafting", "Witch's Cipher", "Trick or Treat"];

var totem_run = { phase: "watching" };
var _totem_listing_at = 0;

function save_totem_run() {
	storage_write(TOTEM_TRADE_KEY, totem_run);
}

function totem_here() {
	return { region: parent.server_region, id: parent.server_identifier };
}

function totem_at(server) {
	return parent.server_region === server.region && parent.server_identifier === server.id;
}

function totem_server_name(server) {
	return `${server.region} ${server.id}`;
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// THE OFFER — sichi's slot that gives a Paleclaw +1 or better for a frostfang he holds; no other seller, item or price counts
// --------------------------------------------------------------------------------------------------------------------------------- //

function totem_takes(want, item) {
	return item.name === want.name
		&& (item.level || 0) >= (want.level || 0)
		&& (!want.p || item.p === want.p)
		&& (want.q || 1) === 1;
}

function totem_offer_slot(slots) {
	return Object.keys(slots).find(slot => {
		const offer = slots[slot];
		return slot.startsWith("trade") && !!offer && offer.name === TOTEM_TRADE.take && (offer.level || 0) >= TOTEM_TRADE.take_level
			&& !!offer.want && offer.want.name === TOTEM_TRADE.give && (offer.want.q || 1) === 1;
	}) || null;
}

function totem_fang(want) {
	let best = null;
	character.items.forEach((item, num) => {
		if (!item || item.name !== TOTEM_TRADE.give || item.l || item.b || item.v || item.acl) return;
		if (want && !totem_takes(want, item)) return;
		if (best === null || (item.level || 0) < (character.items[best].level || 0)) best = num;
	});
	return best;
}

function totems_held() {
	return character.items.filter(it => it && it.name === TOTEM_TRADE.take && (it.level || 0) >= TOTEM_TRADE.take_level).length;
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// THE LISTING — where sichi was last seen with the offer up; without an answer he goes to the last place known
// --------------------------------------------------------------------------------------------------------------------------------- //

async function totem_listing() {
	_totem_listing_at = Date.now();
	try {
		const reply = await Promise.race([
			fetch(TOTEM_LISTING_URL).then(response => response.json()),
			sleep(TOTEM_LISTING_TIMEOUT_MS).then(() => { throw new Error("no answer"); }),
		]);
		const seller = reply.find(m => m.id === TOTEM_TRADE.seller && m.serverIdentifier !== "PVP" && totem_offer_slot(m.slots));
		if (!seller) return {};
		return {
			server: { region: seller.serverRegion, id: seller.serverIdentifier },
			spot: { map: seller.map, x: seller.x, y: seller.y },
			seen: Date.parse(seller.lastSeen),
		};
	} catch (e) {
		log_msg("warn", `🐾 Merchant listing: ${e.message}`);
		return { down: true };
	}
}

async function refresh_totem_listing() {
	if (Date.now() - _totem_listing_at < TOTEM_LISTING_MS) return;
	const listing = await totem_listing();
	if (!listing.server || totem_run.phase !== "trading") return;
	totem_run.server = listing.server;
	totem_run.spot = listing.spot;
	save_totem_run();
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// THE ERRAND — watching → trading (switch, find sichi, trade) → returning → done, or back to watching when the offer wasn't there
// --------------------------------------------------------------------------------------------------------------------------------- //

function totem_errand_on() {
	return totem_run.phase === "trading" || totem_run.phase === "returning";
}

function totem_pickup_wanted(status) {
	return totem_run.phase === "watching" && status.frostfangs > 0 && totem_fang() === null;
}

function totem_errand_waiting() {
	return totem_errand_on() || PARTY.some(name => delivery_alive(name) && totem_pickup_wanted(party_state(name)));
}

function begin_totem_trip(listing) {
	totem_run = {
		phase: "trading",
		origin: totem_here(),
		server: listing.server || TOTEM_TRADE.server,
		spot: listing.spot || TOTEM_TRADE.spot,
		held: totems_held(),
		started_at: Date.now(),
		arrived_at: 0,
		switched_at: 0,
		traded: false,
	};
	save_totem_run();
	log_msg("event", `🐾 Frostfang in the bag: going to ${TOTEM_TRADE.seller} on ${totem_server_name(totem_run.server)}, `
		+ `then back to ${totem_server_name(totem_run.origin)}`);
}

function end_totem_trip(traded, reason) {
	totem_run.phase = "returning";
	totem_run.traded = traded;
	totem_run.failed_at = traded ? 0 : Date.now();
	save_totem_run();
	log_msg(traded ? "event" : "warn", traded
		? `🎉 PALECLAW TOTEM +${TOTEM_TRADE.take_level}! Traded with ${TOTEM_TRADE.seller}, heading back.`
		: `🐾 No totem this trip (${reason}); keeping the frostfang, heading back.`);
}

function finish_totem_return() {
	totem_run.phase = totem_run.traded ? "done" : "watching";
	save_totem_run();
	log_msg("event", totem_run.traded ? "🐾 Totem errand done, back to normal." : "🐾 Back; trying again as soon as the offer is listed again.");
}

function switch_totem_server(server) {
	if (character.q.upgrade || character.q.compound || character.q.exchange) return;
	if (Date.now() - totem_run.switched_at < TOTEM_SWITCH_GAP_MS) return;
	totem_run.switched_at = Date.now();
	save_totem_run();
	log_msg("event", `🐾 Switching to ${totem_server_name(server)}`);
	parent.location.href = parent.page.url.replace(/\/in\/[^/]+\/[^/]+\//, `/in/${server.region}/${server.id}/`);
}

async function watch_for_frostfang() {
	if (totem_fang() === null) return;
	if (!totem_run.failed_at) return begin_totem_trip(await totem_listing());
	if (Date.now() - _totem_listing_at < TOTEM_LISTING_MS) return;
	const listing = await totem_listing();
	const listed_again = listing.server && listing.seen > totem_run.failed_at;
	const blind_retry = listing.down && Date.now() - totem_run.failed_at > TOTEM_RETRY_MS;
	if (listed_again || blind_retry) begin_totem_trip(listing);
}

async function totem_tick() {
	if (!automation_enabled() || character.rip) return;
	if (totem_run.phase === "watching") await watch_for_frostfang();

	if (totem_errand_waiting() && TOTEM_YIELDING_TASKS.includes(merchant_task)) yield_task();

	if (totem_run.phase === "trading") {
		if (totem_at(totem_run.server)) return;
		if (Date.now() - totem_run.started_at > TOTEM_TRIP_MAX_MS) end_totem_trip(false, "the trip took too long");
		else switch_totem_server(totem_run.server);
	} else if (totem_run.phase === "returning") {
		if (totem_at(totem_run.origin)) finish_totem_return();
		else switch_totem_server(totem_run.origin);
	}
}

function totem_trade_loop() {
	every("totem_trade_loop", { ms: TOTEM_STEP_MS, kind: "automation" }, totem_tick);
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// THE TASK — on sichi's server: walk up to him, check the offer in game, trade, and count the totem before calling it done
// --------------------------------------------------------------------------------------------------------------------------------- //

function should_run_totem_trade() {
	return totem_errand_on() && merchant_task === "Idle";
}

async function totem_trade_step() {
	if (totem_run.phase !== "trading" || !totem_at(totem_run.server)) return sleep(TOTEM_STEP_MS);

	if (totems_held() > totem_run.held) return end_totem_trip(true);
	if (totem_fang() === null) return end_totem_trip(false, "no tradable frostfang in the bag");

	if (!totem_run.arrived_at) {
		totem_run.arrived_at = Date.now();
		save_totem_run();
	}
	if (Date.now() - totem_run.arrived_at > TOTEM_WAIT_MS) return end_totem_trip(false, `${TOTEM_TRADE.seller}'s offer never showed`);

	const seller = get_player(TOTEM_TRADE.seller);
	if (!seller) {
		await refresh_totem_listing();
		if (totem_at(totem_run.server) && simple_distance(character, totem_run.spot) > TOTEM_REACH) {
			await smarter_move(totem_run.spot, null, { radius: TOTEM_REACH });
		}
		return sleep(TOTEM_STEP_MS);
	}

	const slot = totem_offer_slot(seller.slots);
	const num = slot && totem_fang(seller.slots[slot].want);
	if (!slot || num === null) {
		await refresh_totem_listing();
		return sleep(TOTEM_STEP_MS);
	}
	if (distance(character, seller) > TOTEM_REACH) {
		await smarter_move({ map: character.map, x: seller.x, y: seller.y }, null, { radius: TOTEM_REACH - 20 });
		return;
	}

	log_msg("event", `🐾 Offering ${TOTEM_TRADE.seller} the frostfang+${character.items[num].level || 0} for ${TOTEM_TRADE.take}+${seller.slots[slot].level}`);
	trade_swap(seller, slot, num).catch(e => log_msg("warn", `🐾 The trade was refused: ${e.reason || e.response || e}`));
	if (await wait_until(() => totems_held() > totem_run.held, TOTEM_REPLY_MS, 250)) end_totem_trip(true);
}

function handle_totem_state() {
	return run_task("Totem Trade", async () => {
		await totem_trade_step();
		task_heartbeat();
	});
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// BOOT
// --------------------------------------------------------------------------------------------------------------------------------- //

function totem_status() {
	return Object.assign({ here: totem_server_name(totem_here()), frostfang_slot: totem_fang() }, totem_run);
}

function totem_stop() {
	if (totem_errand_on()) return end_totem_trip(false, "stopped by hand");
	totem_run = { phase: "done" };
	save_totem_run();
	log_msg("event", "🐾 Totem watch off.");
}

function totem_watch() {
	totem_run = { phase: "watching" };
	save_totem_run();
	log_msg("event", "🐾 Totem watch on.");
}

on_boot("Merchant Totem Trade", () => {
	totem_run = storage_read(TOTEM_TRADE_KEY) || totem_run;
});

console_api({
	totem_status: "the frostfang → Paleclaw errand: its phase, servers and times",
	totem_stop: "stop the errand; mid-trip he comes home first, call it again there to turn the watch off",
	totem_watch: "watch for a frostfang again",
});
