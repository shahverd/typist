'use strict';

// storage.js — versioned, timestamped storage layer for Typist.
//
// Replaces the old flat localStorage keys (key_<char>, <lesson>_max, <lesson>_avg,
// <lesson>_count, <lesson>_last_*) with a single versioned JSON blob stored
// under STORAGE_KEY. On first load, any old keys present are migrated into the
// blob and then removed, so existing users keep their stats.
//
// The blob schema (version 2):
// {
//   "version": 2,
//   "characters": {
//     "ش": { "events": [[<msEpoch>, 1], [<msEpoch>, 0], ...] }  // 1 = correct, 0 = wrong
//   },
//   "lessons": {
//     "ai": {
//       "bestWpm": 45.5, "avgWpm": 32.4, "sessions": 15,
//       "last": { "wpm": 40.1, "netWpm": 38.5, "mistakes": 3, "mistakePct": 4, "accuracy": 96.0 }
//     }
//   },
//   "sessionLog": [ { "ts": <msEpoch>, "lesson": "ai", "wpm": 40.1, "netWpm": 38.5,
//                     "mistakes": 3, "totalChars": 75, "accuracy": 96.0 }, ... ],   // capped at SESSION_LOG_MAX
//   "words": {
//     "فعالیت": { "lastSeen": <msEpoch>, "seen": 5 }
//   },
//   "settings": {
//     "sound": true, "showKeyboard": true, "speedMetric": "gross"
//   }
// }
//
// The timestamped per-character events unlock the weighted difficulty formula
// D(c) = 0.5·E(c) + 0.3·R(c) + 0.2·U(c), where E is the raw error rate over the
// rolling window, R is a recency-weighted error rate (exponential decay, ~24h
// half-life), and U is the uncertainty from insufficient practice.

const STORAGE_KEY = "typist_v2";
const SCHEMA_VERSION = 2;

// Rolling window for per-character history. Kept generous (100) because
// timestamps let us discount old entries via the recency weight, so we no
// longer need to artificially cap at 20 to keep the signal "recent".
const CHAR_WINDOW = 100;

// Below this many attempts, a character's error rate is treated as uncertain
// and the U term inflates its difficulty so it gets practiced more.
const MIN_SAMPLES = 15;

// Recency decay: errors in the last ~24h weigh fully, older ones fade out.
// We use an exponential with this half-life (in ms).
const RECENCY_HALF_LIFE_MS = 24 * 60 * 60 * 1000; // 24 hours

// How many recent sessions to keep in the session log (for the WPM trend
// chart on the dashboard). Older sessions are dropped FIFO.
const SESSION_LOG_MAX = 200;

// Default settings for a new or pre-settings blob. Existing v2 blobs created
// before settings existed are upgraded with these defaults on first access.
const DEFAULT_SETTINGS = {
    sound: true,            // play keystroke / error / finish sounds
    softLight: true,        // dimmed practice page, easier on the eyes
    showKeyboard: true,     // show the on-screen keyboard on the practice page
    speedMetric: "gross",   // "gross" or "net" — which WPM to show as the headline
    simplifyAlefHamza: true, // practice texts: أ becomes ا
    simplifyWawHamza: true,  // practice texts: ؤ becomes و
    simplifyYehHamza: false, // practice texts: ئ becomes ی
    simplifyTehMarbuta: false, // practice texts: ة becomes ه
    removeEzafeYeh: false,   // practice texts: ه‌ی / هٔ becomes ه
    removeHalfSpace: false,  // practice texts: ZWNJ becomes a regular space
    removeTanwin: false,     // practice texts: remove tanwin marks
    removeHarakat: false,    // practice texts: remove fatha, kasra, damma
    removeStandaloneHamza: false // practice texts: ء is removed
};

// Human-readable Persian names for the known lesson slugs, mirroring the
// naming logic in lessons.js / practice.js so the dashboard can label rows
// without depending on those scripts being loaded.
const LESSON_NAMES = {
    ai:    "یادگیری هوشمند",
    edari: "واژگان پرکاربرد اداری",
    custom: "متن دلخواه"
};
// ai0..ai19 → "پرکاربردترین‌های N"
for (let i = 0; i < 20; i++) {
    LESSON_NAMES["ai" + i] = "پرکاربردترین‌های " + (i + 1);
}

// --- fingers ----------------------------------------------------------------
// Which finger types each character on the standard Persian layout. Ids read
// "<hand><finger>": l/r = left/right, p = pinky, r = ring, m = middle,
// i = index, t = thumb. Order here is the order shown on the dashboard
// (left pinky → left thumb → right thumb → right pinky, as on the desk).
const FINGERS = [
    { id: "lp", name: "انگشت کوچک چپ" },
    { id: "lr", name: "انگشتری چپ" },
    { id: "lm", name: "انگشت میانی چپ" },
    { id: "li", name: "انگشت اشاره چپ" },
    { id: "lt", name: "شست چپ" },
    { id: "rt", name: "شست راست" },
    { id: "ri", name: "انگشت اشاره راست" },
    { id: "rm", name: "انگشت میانی راست" },
    { id: "rr", name: "انگشتری راست" },
    { id: "rp", name: "انگشت کوچک راست" }
];

const FINGER_CHARS = {
    lp: "ش ؤ ض ظ ۱",
    lr: "س ئ ص ط ۲",
    lm: "ی ث ز ژ ۳",
    li: "ب ل أ ف ق ر ذ ۴ ۵",
    ri: "ا آ ت ن د پ ع غ ۶ ۷",
    rm: "ه و ۸ »",
    rr: "م خ ۹ « .",
    rp: "ح ک گ ج چ ۰ - = / \\"
};
// The space bar is typed with a thumb; which one is up to the typist, so both
// thumbs share the same numbers (see getFingerStats).
const THUMB_CHAR = "\u2423"; // ␣, the symbol practice.js records for a space

const CHAR_FINGER = {};
for (let id in FINGER_CHARS) {
    FINGER_CHARS[id].split(" ").forEach(ch => { if (ch) CHAR_FINGER[ch] = id; });
}
CHAR_FINGER[THUMB_CHAR] = "t";

// Focused lessons: slug → the letters it drills. One per letter
// ("key-<code point>") and one per finger ("finger-<id>").
const LESSON_LETTERS = {};
Array.from("اآبپتثجچحخدذرزژسشصضطظعغفقکگلمنوهیأؤئ").forEach(ch => {
    const slug = "key-" + ch.charCodeAt(0).toString(16);
    LESSON_LETTERS[slug] = [ch];
    LESSON_NAMES[slug] = "حرف «" + ch + "»";
});
FINGERS.forEach(f => {
    const letters = (FINGER_CHARS[f.id] || "").split(" ").filter(c => /^[آ-ی]$/.test(c));
    if (!letters.length) return; // thumbs only type the space
    LESSON_LETTERS["finger-" + f.id] = letters;
    LESSON_NAMES["finger-" + f.id] = f.name;
});

// [from, to] pairs for the text normalization options.
function practiceTextReplacements(s) {
    return [
        [s.simplifyAlefHamza, "أ", "ا"],
        [s.simplifyWawHamza,  "ؤ", "و"],
        [s.simplifyYehHamza,  "ئ", "ی"],
        [s.simplifyTehMarbuta, "ة", "ه"],
        [s.removeEzafeYeh, "ه‌ی", "ه"],
        [s.removeEzafeYeh, "هٔ", "ه"],
        [s.removeEzafeYeh, "ۀ", "ه"],
        [s.removeHalfSpace, "\u200c", " "],
        [s.removeTanwin, "ً", ""],
        [s.removeTanwin, "ٌ", ""],
        [s.removeTanwin, "ٍ", ""],
        [s.removeHarakat, "َ", ""],
        [s.removeHarakat, "ِ", ""],
        [s.removeHarakat, "ُ", ""],
        [s.removeStandaloneHamza, "ء", ""]
    ].filter(r => r[0]).map(r => [r[1], r[2]]);
}

function simplifyPracticeText(text, settings) {
    return practiceTextReplacements(settings).reduce(
        (out, [from, to]) => out.split(from).join(to), text
    );
}

// Pseudo-attempts used to pull a finger's error rate toward the overall rate
// when it has little data (a finger with 2 attempts and 1 error is not "50%
// weak"). Larger = more cautious.
const FINGER_PRIOR_ATTEMPTS = 20;

// --- internal: load/save the whole blob -------------------------------------

function loadBlob() {
    try {
        let raw = window.localStorage.getItem(STORAGE_KEY);
        if (!raw) return null;
        let parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || parsed.version !== SCHEMA_VERSION) {
            return null;
        }
        return parsed;
    } catch (e) {
        console.warn("storage: failed to parse blob, starting fresh", e);
        return null;
    }
}

function saveBlob(blob) {
    try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(blob));
    } catch (e) {
        console.warn("storage: failed to save blob", e);
    }
}

function freshBlob() {
    return {
        version: SCHEMA_VERSION,
        characters: {},
        lessons: {},
        words: {},
        sessionLog: [],
        settings: Object.assign({}, DEFAULT_SETTINGS)
    };
}

// Upgrade an existing blob (loaded from disk) so it has every sub-field the
// current code expects. This lets additive schema changes (sessionLog,
// settings) roll out without a version bump: old blobs get the missing
// pieces filled in with defaults on first access.
function ensureSubfields(blob) {
    if (!blob.characters) blob.characters = {};
    if (!blob.lessons)    blob.lessons    = {};
    if (!blob.words)      blob.words      = {};
    if (!Array.isArray(blob.sessionLog)) blob.sessionLog = [];
    if (!blob.settings || typeof blob.settings !== "object") {
        blob.settings = Object.assign({}, DEFAULT_SETTINGS);
    } else {
        // backfill any new setting key missing from an older settings object
        for (let k in DEFAULT_SETTINGS) {
            if (!(k in blob.settings)) blob.settings[k] = DEFAULT_SETTINGS[k];
        }
    }
    return blob;
}

// --- migration from the old flat keys ---------------------------------------

function migrateOldKeys(blob) {
    let migrated = 0;

    for (let i = 0; i < window.localStorage.length; i++) {
        let key = window.localStorage.key(i);
        if (key === STORAGE_KEY) continue;

        // Per-character history: "key_<char>" = "01101..." (1 = correct, 0 = wrong)
        // Old code had no timestamps, so we synthesize evenly-spaced fake
        // timestamps receding into the past from "now". This is only an
        // approximation, but it preserves the error-rate signal and degrades
        // gracefully: migrated entries fade out of the recency weight over
        // ~24h, after which fresh real timestamps take over.
        let charMatch = key.match(/^key_(.+)$/);
        if (charMatch) {
            let ch = charMatch[1];
            let history = window.localStorage.getItem(key) || "";
            if (history && !blob.characters[ch]) {
                let now = Date.now();
                let events = [];
                for (let j = 0; j < history.length; j++) {
                    // spread the synthesized timestamps across the last ~6h
                    let t = now - (history.length - j) * (6 * 60 * 60 * 1000 / Math.max(history.length, 1));
                    events.push([Math.round(t), history[j] === "1" ? 1 : 0]);
                }
                blob.characters[ch] = { events: events };
                migrated++;
            }
            continue;
        }

        // Per-lesson stats: "<lesson>_<field>"
        let lessonMatch = key.match(/^(.+?)_(max|avg|count|last_result|last_mistake_count|last_mistake_precentage|last_accuracy)$/);
        if (lessonMatch) {
            let lesson = lessonMatch[1];
            let field = lessonMatch[2];
            let val = window.localStorage.getItem(key);
            if (!blob.lessons[lesson]) {
                blob.lessons[lesson] = { bestWpm: 0, avgWpm: 0, sessions: 0, last: {} };
            }
            let L = blob.lessons[lesson];
            switch (field) {
                case "max":                 L.bestWpm        = parseFloat(val) || 0; break;
                case "avg":                 L.avgWpm         = parseFloat(val) || 0; break;
                case "count":               L.sessions       = parseInt(val, 10) || 0; break;
                case "last_result":         L.last.wpm       = parseFloat(val) || 0; break;
                case "last_mistake_count":  L.last.mistakes  = parseInt(val, 10) || 0; break;
                case "last_mistake_precentage": L.last.mistakePct = parseInt(val, 10) || 0; break;
                case "last_accuracy":       L.last.accuracy  = parseFloat(val) || 0; break;
            }
            migrated++;
        }
    }

    return migrated;
}

// Remove the old flat keys now that they are safely inside the blob. Safe to
// call multiple times; no-op if nothing matches.
function cleanupOldKeys() {
    try {
        let toRemove = [];
        for (let i = 0; i < window.localStorage.length; i++) {
            let key = window.localStorage.key(i);
            if (key === STORAGE_KEY) continue;
            if (/^key_/.test(key) || /^(.+?)_(max|avg|count|last_result|last_mistake_count|last_mistake_precentage|last_accuracy)$/.test(key)) {
                toRemove.push(key);
            }
        }
        toRemove.forEach(k => window.localStorage.removeItem(k));
    } catch (e) {
        console.warn("storage: old-key cleanup failed (blob still saved)", e);
    }
}

// --- public API -------------------------------------------------------------

const Storage = (function () {
    let blob = loadBlob();

    if (!blob) {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (raw) window.localStorage.setItem(STORAGE_KEY + "_backup", raw);
        blob = freshBlob();
        let migrated = migrateOldKeys(blob);
        if (migrated > 0) {
            saveBlob(blob);
            cleanupOldKeys();
            console.log("storage: migrated " + migrated + " old key(s) into typist_v2");
        } else {
            saveBlob(blob);
        }
    } else {
        // Existing v2 blob: upgrade it with any sub-fields added since it was
        // written (e.g. sessionLog/settings, added in Phase 3).
        let changed = false;
        if (!blob.sessionLog || !blob.settings) changed = true;
        ensureSubfields(blob);
        if (changed) saveBlob(blob);
    }

    // Stay in sync with other open tabs, so a stale copy never overwrites them.
    if (window.addEventListener) window.addEventListener("storage", (e) => {
        if (e.key === STORAGE_KEY) blob = ensureSubfields(loadBlob() || freshBlob());
    });

    // --- characters / keystrokes ---

    function recordKeystroke(char, correct, timestamp) {
        if (!blob.characters[char]) {
            blob.characters[char] = { events: [] };
        }
        let events = blob.characters[char].events;
        events.push([Math.round(timestamp || Date.now()), correct ? 1 : 0]);
        // Keep only the most recent CHAR_WINDOW entries.
        if (events.length > CHAR_WINDOW) {
            blob.characters[char].events = events.slice(events.length - CHAR_WINDOW);
        }
        saveBlob(blob);
    }

    // Raw error rate E(c) over the rolling window, in [0, 1].
    // Returns -1 if there is no history at all (so the caller can treat
    // unseen characters distinctly from "no mistakes" characters).
    function errorRate(char) {
        let c = blob.characters[char];
        if (!c || c.events.length === 0) return -1;
        let wrong = 0;
        for (let i = 0; i < c.events.length; i++) {
            if (c.events[i][1] === 0) wrong++;
        }
        return wrong / c.events.length;
    }

    function attemptCount(char) {
        let c = blob.characters[char];
        return c ? c.events.length : 0;
    }

    // Recency-weighted error rate R(c): each wrong keystroke contributes,
    // weighted by how recent it is (exponential decay, 24h half-life).
    // Normalized to [0, 1] by the sum of all recency weights. Returns 0 if
    // no history.
    function recencyWeightedErrorRate(char) {
        let c = blob.characters[char];
        if (!c || c.events.length === 0) return 0;
        let now = Date.now();
        let decay = Math.LN2 / RECENCY_HALF_LIFE_MS;
        let wrongWeight = 0, totalWeight = 0;
        for (let i = 0; i < c.events.length; i++) {
            let age = now - c.events[i][0];
            let w = Math.exp(-decay * age);
            totalWeight += w;
            if (c.events[i][1] === 0) wrongWeight += w;
        }
        return totalWeight === 0 ? 0 : wrongWeight / totalWeight;
    }

    // Weighted difficulty score D(c) = 0.5·E + 0.3·R + 0.2·U, in [0, 1].
    // E: error rate over the window
    // R: recency-weighted error rate
    // U: uncertainty from insufficient practice (1 − attempts/MIN_SAMPLES,
    //    clamped to [0, 1]); inflates difficulty for under-practiced chars so
    //    they get shown more until we have enough data.
    // Returns 0 for a never-seen character (it will be picked up by the U term
    // only after it has been attempted at least once; brand-new chars are
    // surfaced by the word selector's fallback fill instead).
    function getCharDifficulty(char) {
        let attempts = attemptCount(char);
        if (attempts === 0) return 0;
        let E = errorRate(char);
        if (E < 0) E = 0;
        let R = recencyWeightedErrorRate(char);
        let U = Math.max(0, 1 - attempts / MIN_SAMPLES);
        return 0.5 * E + 0.3 * R + 0.2 * U;
    }

    // --- keyboard highlighting support ---

    // Returns the top-N hardest characters by difficulty, for keyboard coloring.
    function topHardestChars(n) {
        let entries = Object.keys(blob.characters)
            .map(ch => ({ char: ch, difficulty: getCharDifficulty(ch) }))
            .filter(e => e.difficulty > 0)
            .sort((a, b) => b.difficulty - a.difficulty);
        return entries.slice(0, n).map(e => e.char);
    }

    // Per-character difficulty, exposed for the keyboard view's threshold check.
    function charDifficulty(char) {
        return getCharDifficulty(char);
    }

    // --- sessions / lesson stats ---

    function recordSession(lesson, wpm, mistakes, totalChars) {
        if (!blob.lessons[lesson]) {
            blob.lessons[lesson] = { bestWpm: 0, avgWpm: 0, sessions: 0, last: {} };
        }
        let L = blob.lessons[lesson];

        // Net WPM = gross WPM adjusted for mistakes. Derived from the inputs
        // we already have (gross wpm, mistakes, totalChars) without needing
        // the elapsed time:  net = gross * (words − mistakes) / words, where
        // words = totalChars/5.
        let words = totalChars / 5;
        let netWpm = (words > 0)
            ? Math.max(0, Math.round(wpm * (words - mistakes) / words * 10) / 10)
            : wpm;

        let prevAvg = L.avgWpm || 0;
        let prevCount = L.sessions || 0;
        let newCount = prevCount + 1;
        L.avgWpm   = Math.round(((prevAvg * prevCount + wpm) / newCount) * 10) / 10;
        L.sessions = newCount;
        if (wpm > (L.bestWpm || 0)) L.bestWpm = wpm;
        L.last = {
            wpm:        wpm,
            netWpm:     netWpm,
            mistakes:   mistakes,
            mistakePct: totalChars === 0 ? 0 : Math.round(mistakes / totalChars * 100),
            accuracy:   totalChars === 0 ? 100 : Math.round((1 - mistakes / totalChars) * 1000) / 10
        };

        // Append to the capped session log for the dashboard trend chart.
        blob.sessionLog.push({
            ts:         Date.now(),
            lesson:     lesson,
            wpm:        wpm,
            netWpm:     netWpm,
            mistakes:   mistakes,
            totalChars: totalChars,
            accuracy:   L.last.accuracy
        });
        if (blob.sessionLog.length > SESSION_LOG_MAX) {
            blob.sessionLog = blob.sessionLog.slice(blob.sessionLog.length - SESSION_LOG_MAX);
        }

        saveBlob(blob);
    }

    function getLessonStats(lesson) {
        let L = blob.lessons[lesson];
        if (!L) {
            return { best: 0, average: 0, count: 0, lastWpm: 0, lastNetWpm: 0, lastMistakes: 0, lastMistakePct: 0, lastAccuracy: 0 };
        }
        return {
            best:            L.bestWpm || 0,
            average:         L.avgWpm || 0,
            count:           L.sessions || 0,
            lastWpm:         (L.last && L.last.wpm) || 0,
            lastNetWpm:      (L.last && L.last.netWpm) || 0,
            lastMistakes:    (L.last && L.last.mistakes) || 0,
            lastMistakePct:  (L.last && L.last.mistakePct) || 0,
            lastAccuracy:    (L.last && L.last.accuracy) || 0
        };
    }

    function resetLesson(lesson) {
        if (blob.lessons[lesson]) {
            blob.lessons[lesson] = { bestWpm: 0, avgWpm: 0, sessions: 0, last: {} };
            blob.sessionLog = blob.sessionLog.filter(s => s.lesson !== lesson);
            saveBlob(blob);
        }
    }

    // --- word-level spaced repetition ---

    // Record that a word was practiced. lastSeen feeds a small SR penalty so
    // the same words don't repeat back-to-back across sessions.
    function recordWordSeen(word, timestamp) {
        if (!blob.words[word]) blob.words[word] = { lastSeen: 0, seen: 0 };
        blob.words[word].lastSeen = Math.round(timestamp || Date.now());
        blob.words[word].seen = (blob.words[word].seen || 0) + 1;
    }

    // Returns the ms-epoch the word was last practiced, or 0 if never.
    function wordLastSeen(word) {
        let w = blob.words[word];
        return w ? (w.lastSeen || 0) : 0;
    }

    // --- settings ---

    function getSettings() {
        // Always return a fresh copy so callers can't mutate the blob's
        // settings object directly.
        return Object.assign({}, DEFAULT_SETTINGS, blob.settings || {});
    }

    function setSetting(key, value) {
        if (!(key in DEFAULT_SETTINGS)) {
            console.warn("storage: ignoring unknown setting", key);
            return;
        }
        blob.settings = blob.settings || {};
        blob.settings[key] = value;
        saveBlob(blob);
    }

    // --- session log (dashboard trend chart) ---

    function getSessionLog() {
        return (blob.sessionLog || []).slice();
    }

    // --- aggregate stats for the dashboard ---

    // Returns an array of { lesson, name, best, average, count, lastWpm, lastNetWpm,
    // lastAccuracy } for every lesson that has any history, sorted by best wpm desc.
    function getAllLessonStats() {
        let out = [];
        for (let slug in blob.lessons) {
            let s = getLessonStats(slug);
            if (s.count > 0 || s.best > 0) {
                out.push(Object.assign({ lesson: slug, name: LESSON_NAMES[slug] || slug }, s));
            }
        }
        out.sort((a, b) => b.best - a.best);
        return out;
    }

    // Per-character raw stats for the dashboard's "hardest characters" view.
    // Returns [{ char, attempts, errors, errorRate, difficulty }] sorted by
    // difficulty desc, limited to `limit` entries.
    function getCharStats(limit) {
        let out = [];
        for (let ch in blob.characters) {
            let events = blob.characters[ch].events || [];
            if (events.length === 0) continue;
            let wrong = 0;
            for (let i = 0; i < events.length; i++) if (events[i][1] === 0) wrong++;
            out.push({
                char:       ch,
                attempts:   events.length,
                errors:     wrong,
                errorRate:  wrong / events.length,
                difficulty: getCharDifficulty(ch)
            });
        }
        out.sort((a, b) => b.difficulty - a.difficulty);
        return typeof limit === "number" ? out.slice(0, limit) : out;
    }

    // Per-finger stats for the dashboard's finger map. Every keystroke is
    // credited to the finger that should have pressed the expected character,
    // so a mistake counts against the finger that was supposed to reach the key.
    // Returns one entry per finger, in FINGERS order:
    //   { id, name, chars, attempts, errors, errorRate, score, hasData }
    // `errorRate` is the raw errors/attempts. `score` is the same rate smoothed
    // toward the overall error rate (Bayesian shrinkage), which is what the
    // ink level and the weakest/strongest ranking use, so a finger with only a
    // few attempts can't look extreme.
    function getFingerStats() {
        let tally = {};
        FINGERS.forEach(f => { tally[f.id] = { attempts: 0, errors: 0, perChar: {} }; });

        for (let ch in blob.characters) {
            let id = CHAR_FINGER[ch === "\u064A" ? "\u06CC" : ch === "\u0643" ? "\u06A9" : ch];
            if (!id) continue; // unmapped (Latin letters, ء, ...) — skipped
            let events = blob.characters[ch].events || [];
            let wrong = 0;
            for (let i = 0; i < events.length; i++) if (events[i][1] === 0) wrong++;
            let targets = id === "t" ? ["lt", "rt"] : [id];
            targets.forEach(t => {
                tally[t].attempts += events.length;
                tally[t].errors   += wrong;
                if (wrong > 0) tally[t].perChar[ch] = wrong;
            });
        }

        // overall rate over the real keystrokes (thumbs would be counted twice)
        let allAttempts = 0, allErrors = 0;
        FINGERS.forEach(f => {
            if (f.id === "rt") return;
            allAttempts += tally[f.id].attempts;
            allErrors   += tally[f.id].errors;
        });
        let prior = allAttempts ? allErrors / allAttempts : 0;

        return FINGERS.map(f => {
            let t = tally[f.id];
            let chars = Object.keys(t.perChar).sort((a, b) => t.perChar[b] - t.perChar[a]);
            return {
                id:        f.id,
                name:      f.name,
                chars:     chars,                       // mistyped chars, worst first
                attempts:  t.attempts,
                errors:    t.errors,
                errorRate: t.attempts ? t.errors / t.attempts : 0,
                score:     t.attempts ? (t.errors + FINGER_PRIOR_ATTEMPTS * prior) / (t.attempts + FINGER_PRIOR_ATTEMPTS) : 0,
                hasData:   t.attempts > 0
            };
        });
    }

    // Overall aggregates across all sessions in the log: total sessions,
    // average wpm, best wpm, average accuracy.
    function getOverallStats() {
        let log = blob.sessionLog || [];
        if (log.length === 0) {
            // fall back to per-lesson aggregates if no log yet
            let all = getAllLessonStats();
            let totalSessions = 0, bestWpm = 0, wpmSum = 0;
            for (let s of all) {
                totalSessions += s.count;
                if (s.best > bestWpm) bestWpm = s.best;
                wpmSum += s.average * s.count;
            }
            return {
                totalSessions: totalSessions,
                avgWpm:        totalSessions ? Math.round(wpmSum / totalSessions * 10) / 10 : 0,
                bestWpm:       bestWpm,
                avgAccuracy:   0
            };
        }
        let wpmSum = 0, accSum = 0, bestWpm = 0;
        for (let s of log) {
            wpmSum += s.wpm;
            accSum += s.accuracy;
            if (s.wpm > bestWpm) bestWpm = s.wpm;
        }
        return {
            totalSessions: Math.max(log.length, getAllLessonStats().reduce((n, s) => n + s.count, 0)),
            avgWpm:        Math.round(wpmSum / log.length * 10) / 10,
            bestWpm:       bestWpm,
            avgAccuracy:   Math.round(accSum / log.length * 10) / 10
        };
    }

    // --- backup / restore / reset ---

    // Returns the full blob as a JSON string, for download/backup.
    function exportJSON() {
        return JSON.stringify(blob, null, 2);
    }

    // Replaces the blob with the parsed `jsonString`. Validates version and
    // sub-fields. Throws on invalid input; returns true on success.
    function importJSON(jsonString) {
        let parsed;
        try {
            parsed = JSON.parse(jsonString);
        } catch (e) {
            throw new Error("فایل انتخابی یک JSON معتبر نیست.");
        }
        if (!parsed || typeof parsed !== "object" || parsed.version !== SCHEMA_VERSION) {
            throw new Error("نسخهٔ داده‌های واردشده با نسخهٔ فعلی سازگار نیست (v" + SCHEMA_VERSION + ").");
        }
        // Coerce types: these values reach innerHTML and arithmetic.
        const num = (v) => Number(v) || 0;
        const clean = (o) => { for (const k in o) if (k !== "lesson") o[k] = num(o[k]); return o; };
        ensureSubfields(parsed);
        for (const ch in parsed.characters) {
            if (!Array.isArray((parsed.characters[ch] || {}).events)) delete parsed.characters[ch];
        }
        for (const k in parsed.lessons) {
            const l = Object(parsed.lessons[k]);
            parsed.lessons[k] = { bestWpm: num(l.bestWpm), avgWpm: num(l.avgWpm),
                                  sessions: num(l.sessions), last: clean(Object(l.last)) };
        }
        parsed.sessionLog = parsed.sessionLog.filter(s => s && typeof s === "object").map(clean);
        blob = parsed;
        saveBlob(blob);
        return true;
    }

    // Wipes ALL stats, settings, session log and per-char history. The
    // settings can optionally be preserved.
    function resetAll(keepSettings) {
        let settings = keepSettings ? getSettings() : null;
        blob = freshBlob();
        if (keepSettings && settings) blob.settings = settings;
        saveBlob(blob);
    }

    return {
        // keystrokes / difficulty
        recordKeystroke:          recordKeystroke,
        errorRate:                errorRate,
        attemptCount:             attemptCount,
        recencyWeightedErrorRate: recencyWeightedErrorRate,
        getCharDifficulty:        getCharDifficulty,
        charDifficulty:           charDifficulty,
        topHardestChars:          topHardestChars,
        // sessions / lesson stats
        recordSession:            recordSession,
        getLessonStats:           getLessonStats,
        resetLesson:              resetLesson,
        getAllLessonStats:        getAllLessonStats,
        getOverallStats:          getOverallStats,
        getCharStats:             getCharStats,
        getFingerStats:           getFingerStats,
        getSessionLog:            getSessionLog,
        // word spaced repetition
        recordWordSeen:           recordWordSeen,
        wordLastSeen:             wordLastSeen,
        // settings
        getSettings:              getSettings,
        setSetting:               setSetting,
        // backup / restore / reset
        exportJSON:               exportJSON,
        importJSON:               importJSON,
        resetAll:                 resetAll,
        // exposed for debugging / tests only
        _blob:                    () => blob,
        _reload:                  () => {
            // Re-read the blob from disk, then always run migration so any old
            // flat keys that appeared since the last load get merged in (idempotent:
            // migrateOldKeys skips chars/lessons already present in the blob).
            let existed = !!loadBlob();
            blob = loadBlob() || freshBlob();
            ensureSubfields(blob);
            let migrated = migrateOldKeys(blob);
            if (migrated > 0) {
                saveBlob(blob);
                cleanupOldKeys();
                console.log("storage: migrated " + migrated + " old key(s) into typist_v2");
            } else if (!existed) {
                // brand-new blob with nothing to migrate: persist it so later
                // loads see it exists.
                saveBlob(blob);
            }
        }
    };
})();
