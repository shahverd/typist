// Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs');
const src = fs.readFileSync(__dirname + '/../assets/js/storage.js', 'utf8');

function loadRuntime() {
    const data = {};
    const localStorage = {
        getItem: k => data[k] ?? null, setItem: (k, v) => { data[k] = String(v); },
        removeItem: k => { delete data[k]; }, key: i => Object.keys(data)[i],
        get length() { return Object.keys(data).length; }
    };
    return new Function('window', src + '; return { Storage, simplifyPracticeText };')({ localStorage });
}

function load() {
    return loadRuntime().Storage;
}

function simplify(text, settings) {
    return loadRuntime().simplifyPracticeText(text, settings);
}

test('net WPM never goes below zero', () => {
    const s = load(); s.recordSession('ai', 20, 30, 100);
    assert.strictEqual(s.getLessonStats('ai').lastNetWpm, 0);
});
test('session total is not capped by the log; reset clears the log', () => {
    const s = load();
    for (let i = 0; i < 205; i++) s.recordSession('ai', 20, 0, 100);
    assert.strictEqual(s.getOverallStats().totalSessions, 205);
    s.resetLesson('ai');
    assert.strictEqual(s.getSessionLog().length, 0);
});
test('import coerces hostile values', () => {
    const s = load();
    s.importJSON(JSON.stringify({ version: 2, lessons: { ai: { bestWpm: '<img>', sessions: 1 } } }));
    assert.strictEqual(s.getLessonStats('ai').best, 0);
});

test('teh marbuta simplification is persisted and backfilled for older settings', () => {
    const s = load();
    assert.strictEqual(s.getSettings().simplifyTehMarbuta, false);
    for (const key of ['removeEzafeYeh', 'removeHalfSpace', 'removeTanwin', 'removeHarakat', 'removeStandaloneHamza']) {
        assert.strictEqual(s.getSettings()[key], false);
    }
    s.setSetting('simplifyTehMarbuta', true);
    assert.strictEqual(s.getSettings().simplifyTehMarbuta, true);

    const older = load();
    older.importJSON(JSON.stringify({ version: 2, settings: { simplifyAlefHamza: true } }));
    assert.strictEqual(older.getSettings().simplifyTehMarbuta, false);
});

test('practice text options remove only the selected marks and separators', () => {
    assert.strictEqual(simplify('دایرة‌المعارف', { simplifyTehMarbuta: true }), 'دایره‌المعارف');
    assert.strictEqual(simplify('می‌رود', { removeHalfSpace: true }), 'می رود');
    assert.strictEqual(simplify('تقریباً ٌٍ', { removeTanwin: true }), 'تقریبا ');
    assert.strictEqual(simplify('مُهِمّ', { removeHarakat: true }), 'مهمّ');
    assert.strictEqual(simplify('امضاء', { removeStandaloneHamza: true }), 'امضا');
    assert.strictEqual(simplify('لبه‌ی پنجره', { removeEzafeYeh: true }), 'لبه پنجره');
    assert.strictEqual(simplify('لبهٔ پنجره', { removeEzafeYeh: true }), 'لبه پنجره');
    assert.strictEqual(simplify('خانۀ من', { removeEzafeYeh: true }), 'خانه من');
    assert.strictEqual(simplify('می‌رود', {}), 'می‌رود');
    assert.strictEqual(simplify('مُهِمّ', {}), 'مُهِمّ');
});

test('finger stats credit each mistake to the finger that should type the char', () => {
    const s = load();
    for (let i = 0; i < 10; i++) s.recordKeystroke('ش', i < 4);   // left pinky: 6 errors / 10
    for (let i = 0; i < 10; i++) s.recordKeystroke('ا', true);    // right index: clean
    for (let i = 0; i < 5; i++)  s.recordKeystroke('\u2423', i < 4); // space → both thumbs
    s.recordKeystroke('ي', false);                                 // Arabic yeh counts as ی (left middle)
    s.recordKeystroke('q', false);                                 // unmapped char is ignored
    const f = Object.fromEntries(s.getFingerStats().map(x => [x.id, x]));
    assert.strictEqual(s.getFingerStats().length, 10);
    assert.strictEqual(f.lp.attempts, 10);
    assert.strictEqual(f.lp.errors, 6);
    assert.strictEqual(f.ri.errors, 0);
    assert.strictEqual(f.lm.errors, 1);
    assert.strictEqual(f.lt.attempts, 5);
    assert.strictEqual(f.rt.errors, f.lt.errors);
    assert.strictEqual(f.rp.hasData, false);
    assert.ok(f.lp.score > f.ri.score);
    assert.ok(f.lp.score < f.lp.errorRate);   // smoothed toward the overall rate
});
test('finger stats are empty-safe', () => {
    const f = load().getFingerStats();
    assert.ok(f.every(x => !x.hasData && x.score === 0));
});
