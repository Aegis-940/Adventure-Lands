// --------------------------------------------------------------------------------------------------------------------------------- //
// EXPERIMENTS — a setting under test alternates its variants on the wall clock, and every record carries the variant that ran
// --------------------------------------------------------------------------------------------------------------------------------- //

const EXPERIMENT_BLOCK_MIN = 30;

var EXPERIMENTS = {
	warrior_standoff: { variants: { off: false, on: true }, block_min: 120 },
	odino_tail: {
		variants: {
			a_margin10: { bias: 0.1, swing_normals: false },
			b_margin5: { bias: 0.05, swing_normals: false },
			c_margin10_swing: { bias: 0.1, swing_normals: true },
			d_margin5_swing: { bias: 0.05, swing_normals: true },
		},
	},
};

function experiment_variant(name) {
	const e = EXPERIMENTS[name];
	const labels = Object.keys(e.variants).sort();
	const block = Math.floor(Date.now() / ((e.block_min || EXPERIMENT_BLOCK_MIN) * 60000));
	return labels[block % labels.length];
}

function experiment_value(name, fallback) {
	if (!(name in EXPERIMENTS)) return fallback;
	return EXPERIMENTS[name].variants[experiment_variant(name)];
}

function experiment_variants() {
	return Object.keys(EXPERIMENTS).sort().map(name => name + "=" + experiment_variant(name)).join(",");
}

console_api({
	experiment_variants: "the experiments running and the variant each is on now",
});
