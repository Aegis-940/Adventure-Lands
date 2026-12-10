// World router check: routes between the party's usual places, timed, legs listed.
//   node "Tests/Route Bench.js"
const path = require("path");
const vm = require("vm");
const { boot, minimal_fixture } = require(path.resolve("Tests/Harness.js"));
const TRIPS = [
	["mforest", -56, 784, "main", 0, 0], ["main", 0, 0, "mforest", -56, 784], ["desertland", -660, -480, "mforest", -56, 784],
	["winterland", 0, 0, "halloween", 0, 0], ["main", -64, 660, "level2w", -300, 150], ["mforest", -56, 784, "desertland", 0, 0],
	["spookytown", 0, 0, "winterland", 0, -800], ["main", 0, 0, "bank", 0, -37], ["bank", 0, -37, "bank_b", -265, -344], ["cave", 0, 0, "mforest", -56, 784],
];
(async () => {
	const { ctx } = await boot(minimal_fixture("Riva"), {});
	ctx.__now = () => Number(process.hrtime.bigint()) / 1e6;
	for (const [m1, x1, y1, m2, x2, y2] of TRIPS) {
		ctx.__trip = { from: { map: m1, x: x1, y: y1 }, to: { map: m2, x: x2, y: y2 } };
		for (const town of [false, true]) {
			ctx.__town = town;
			const r = vm.runInContext(`(function(){ character.speed = 70; const t = __now(); const r = nav_route(__trip.from, __trip.to, { town: __town }); return { ms: __now() - t, r }; })()`, ctx);
			const legs = r.r ? r.r.legs.map(l => l.type === "walk" ? "walk" : `${l.type}>${l.to}`).join(" ") : "NO ROUTE";
			console.log(`${m1}->${m2} town=${town ? 1 : 0} ${r.r ? r.r.seconds.toFixed(1) + "s" : ""} ${r.ms.toFixed(1)}ms  ${legs}`);
		}
	}
})();
