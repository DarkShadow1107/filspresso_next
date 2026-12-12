import assert from "node:assert/strict";
import { test } from "node:test";
import { getWeatherDescription, getWeatherIcon } from "../../src/lib/weather";

test("WMO codes map to the matching icon instead of lumping overcast into partly cloudy", () => {
	assert.equal(getWeatherIcon(0, true), "clear-day");
	assert.equal(getWeatherIcon(0, false), "clear-night");
	assert.equal(getWeatherIcon(1, true), "clear-day");
	assert.equal(getWeatherIcon(2, true), "partly-cloudy-day");
	assert.equal(getWeatherIcon(3, true), "cloudy");
	assert.equal(getWeatherIcon(45, true), "fog");
	assert.equal(getWeatherIcon(61, true), "rain");
	assert.equal(getWeatherIcon(95, true), "thunderstorm");
	assert.equal(getWeatherDescription(3), "Overcast");
});
