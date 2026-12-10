// Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs');
const src = fs.readFileSync(__dirname + '/../assets/js/rate.js', 'utf8');

// Loads rate.js against a fake localStorage that can be shared between loads,
// which is how a returning user (a new page load) is simulated.
function load(data = {}, sessions = 0) {
    const window = {
        localStorage: { getItem: k => data[k] ?? null, setItem: (k, v) => { data[k] = String(v); } }
    };
    const Storage = { getOverallStats: () => ({ totalSessions: sessions }) };
    new Function('window', 'Storage', src)(window, Storage);
    return { rate: window.TypistRate, data };
}

// Finish `n` practices; returns the 1-based practice numbers that asked.
function practice(rate, n, from = 1) {
    const asked = [];
    for (let i = 0; i < n; i++) if (rate._step()) asked.push(from + i);
    return asked;
}

test('first ask comes at the tenth practice, not before', () => {
    const { rate } = load();
    assert.deepStrictEqual(practice(rate, 9), []);
    assert.deepStrictEqual(practice(rate, 1, 10), [10]);
});

test('"not decided yet" (or Escape) asks again 50 practices later, and keeps doing so', () => {
    const { rate } = load();
    assert.deepStrictEqual(practice(rate, 200), [10, 60, 110, 160]);
});

test('voting now stops the asking for good', () => {
    const { rate } = load();
    practice(rate, 10);
    rate._answer('rate');
    assert.deepStrictEqual(practice(rate, 200, 11), []);
});

test('"I won\'t vote" stops the asking for good', () => {
    const { rate } = load();
    practice(rate, 10);
    rate._answer('never');
    assert.deepStrictEqual(practice(rate, 200, 11), []);
});

test('an undecided answer, or closing the tab, does not end the cycle', () => {
    const { rate } = load();
    practice(rate, 10);
    rate._answer('later');
    assert.deepStrictEqual(practice(rate, 49, 11), []);
    assert.deepStrictEqual(practice(rate, 1, 60), [60]);
});

test('progress survives reloading the page', () => {
    const first = load();
    practice(first.rate, 9);
    const again = load(first.data);                      // new page load, same storage
    assert.deepStrictEqual(practice(again.rate, 1, 10), [10]);
    again.rate._answer('never');
    assert.deepStrictEqual(practice(load(first.data).rate, 100, 11), []);
});

test('existing users with sessions already behind them are asked at their next practice', () => {
    const { rate } = load({}, 20);
    assert.deepStrictEqual(practice(rate, 1, 21), [21]);
});

test('a user the old version already asked waits a full round', () => {
    const old = { typist_rate: JSON.stringify({ firstSeen: 1, asks: 1, lastAsk: 5, done: false }) };
    const { rate } = load(old, 10);
    assert.deepStrictEqual(practice(rate, 100, 11), [60, 110]);
});

test('a user who already finished with the old version is not asked again', () => {
    const old = { typist_rate: JSON.stringify({ firstSeen: 1, asks: 1, lastAsk: 5, done: true }) };
    assert.deepStrictEqual(practice(load(old, 10).rate, 200, 11), []);
});

test('corrupt saved state is ignored', () => {
    const { rate } = load({ typist_rate: '{oops' });
    assert.deepStrictEqual(practice(rate, 10), [10]);
});
