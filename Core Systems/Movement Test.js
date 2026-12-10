// --------------------------------------------------------------------------------------------------------------------------------- //
// MOVEMENT TEST — move_test() walks the party round a tour of stops: doors, every transporter, mtunnel, long walks round walls
// --------------------------------------------------------------------------------------------------------------------------------- //

const MOVE_TEST_KEY = "AL_move_test";
const MOVE_TEST_RADIUS = 40;
const MOVE_TEST_DWELL_MS = 5000;
const MOVE_TEST_TOUR = [
	{ map: "halloween", x: -400, y: -216, name: "halloween, through the mforest door" },
	{ map: "desertland", x: 260, y: -800, name: "fireroamers, by Aria" },
	{ map: "main", x: 1300, y: -300, name: "main east, by the desertland transporter and mtunnel" },
	{ map: "main", x: -300, y: 300, name: "main west, back through mtunnel" },
	{ map: "winterland", x: 0, y: -800, name: "winterland, by main's transporter" },
	{ map: "halloween", x: 900, y: -100, name: "halloween east, by winterland's transporter" },
	{ map: "mforest", x: -52, y: 756, name: "the odinos" },
];

function move_test_goal() {
	if (character.name !== MOVEMENT_LEADER) return null;
	const test = storage_read(MOVE_TEST_KEY);
	if (!test) return null;
	const stop = test.stops[test.i];
	const now = Date.now();
	const there = character.map === stop.map && Math.hypot(character.x - stop.x, character.y - stop.y) <= MOVE_TEST_RADIUS;
	if (there && !test.arrived_at) {
		test.arrived_at = now;
		const took = Math.round((now - test.leg_at) / 1000);
		test.legs.push(took);
		storage_write(MOVE_TEST_KEY, test);
		errlog_timeline("move_test", `stop ${test.i + 1}/${test.stops.length} ${stop.name} reached in ${took}s`);
		log_msg("event", `🧪 Move test ${test.i + 1}/${test.stops.length}: ${stop.name} in ${took}s`);
	}
	if (test.arrived_at && now - test.arrived_at >= MOVE_TEST_DWELL_MS) {
		if (test.i + 1 >= test.stops.length) {
			move_test_finish(test);
			return null;
		}
		test.i++;
		test.arrived_at = 0;
		test.leg_at = now;
		storage_write(MOVE_TEST_KEY, test);
		return move_test_goal();
	}
	if (test.arrived_at) return { local: "keep", label: "move-test", disengage: true };
	return { label: "move-test", map: stop.map, x: stop.x, y: stop.y, radius: MOVE_TEST_RADIUS / 2, disengage: true };
}

function move_test_finish(test) {
	storage_remove(MOVE_TEST_KEY);
	const total = test.legs.reduce((a, b) => a + b, 0);
	const summary = test.stops.map((s, i) => `${i + 1} ${s.name} ${test.legs[i]}s`).join(", ");
	errlog_timeline("move_test", `done in ${total}s: ${summary}`);
	log_msg("event", `🧪 Move test done: ${total}s of travel over ${test.stops.length} stops`);
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// CONSOLE
// --------------------------------------------------------------------------------------------------------------------------------- //

function move_test(stops) {
	const tour = stops || MOVE_TEST_TOUR;
	storage_write(MOVE_TEST_KEY, { stops: tour, i: 0, started: Date.now(), leg_at: Date.now(), arrived_at: 0, legs: [] });
	return `move test started: ${tour.length} stops, ${MOVEMENT_LEADER} leads and the party follows; move_test_stop() ends it`;
}

function move_test_stop() {
	const test = storage_read(MOVE_TEST_KEY);
	storage_remove(MOVE_TEST_KEY);
	return test ? `move test stopped at stop ${test.i + 1}/${test.stops.length}` : "no move test running";
}

console_api({
	move_test: "walk the party round a tour of stops (doors, every transporter, mtunnel, long walks); pass your own [{ map, x, y, name }] to change it",
	move_test_stop: "end the move test; the party goes back to what it was doing",
});
