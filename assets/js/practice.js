'use strict';

const $ = document.querySelector.bind(document);
const $$ = document.querySelectorAll.bind(document);

const DOM_to_type     = $("#to_type");
const DOM_typed       = $("#typed");
const DOM_res_div     = $("#res_div");
const DOM_keyboard    = $("#keyboard_practice");
const DOM_result      = $("#result");
const DOM_mistakes    = $("#mistakes");
const DOM_text_length = $("#text_length");
const DOM_repeat      = $("#repeat");
const DOM_result_best = $("#best");
const DOM_accuracy    = $("#accuracy"); // may be null on pages without the span

const COLOR_TYPED_MISTAKE  = "rgb(138, 31, 23)";
const COLOR_TYPED_CORRECT  = "grey";
const COLOR_TYPED_ACCEPTED = "rgb(150, 105, 20)";

const COLORED_KEY_FORGROUND     = "white";
const COLORED_KEY_MOST_MISTAKES = "#640a0a";

const CHAR_SPACE = '␣';

const NUMBER_OF_WORDS_PER_PRACTICE = 35;

const KEY_MAP = {
    "-": "Minus",
    ".": "Period",
    "«": "KeyL",
    "»": "KeyK",
    "\\": "Backslash",
    "/": "Slash",
    " ": "Space",
    "۰": "Digit0",
    "۱": "Digit1",
    "۲": "Digit2",
    "۳": "Digit3",
    "۴": "Digit4",
    "۵": "Digit5",
    "۶": "Digit6",
    "۷": "Digit7",
    "۸": "Digit8",
    "۹": "Digit9",
    "=": "Equal",
    "ش": "KeyA",
    "ذ": "KeyB",
    "ز": "KeyC",
    "ژ": "KeyC",
    "ی": "KeyD",
    "ث": "KeyE",
    "ب": "KeyF",
    "ل": "KeyG",
    "ا": "KeyH",
    "آ": "KeyH",
    "ه": "KeyI",
    "ت": "KeyJ",
    "ن": "KeyK",
    "م": "KeyL",
    "پ": "KeyM",
    "د": "KeyN",
    "خ": "KeyO",
    "ح": "KeyP",
    "ض": "KeyQ",
    "ق": "KeyR",
    "س": "KeyS",
    "ئ": "KeyS",
    "ؤ": "KeyA",
    "أ": "KeyG",
    "ف": "KeyT",
    "ع": "KeyU",
    "ر": "KeyV",
    "ص": "KeyW",
    "ط": "KeyX",
    "غ": "KeyY",
    "ظ": "KeyZ",
    "ک": "Semicolon",
    "گ": "Quote",
    "ج": "BracketLeft",
    "چ": "BracketRight",
    "و": "Comma",
};

// Persian/Arabic character normalization for tolerant comparison.
// Some texts and some inputs use the Arabic Yeh (ي) and Kaf (ك) instead of
// the Persian Yeh (ی) and Kaf (ک). We treat them as equivalent when checking
// the typed character against the expected one, so a mismatch in variant
// alone is no longer counted as a mistake.
function normalizePersianChar(ch) {
    if (ch === 'ي') return 'ی';
    if (ch === 'ك') return 'ک';
    return ch;
}

// Hamza letters the user chose to replace with their plainer Persian forms.
const HAMZA_REPLACEMENTS = hamzaReplacements(Storage.getSettings());

function simplifyHamza(text) {
    return HAMZA_REPLACEMENTS.reduce((out, [from, to]) => out.split(from).join(to), text);
}

// Fisher–Yates shuffle (unbiased). Returns a new array.
// The previous `sort(() => Math.random() - 0.5)` produces a biased,
// non-uniform shuffle.
function shuffle(array) {
    let arr = array.slice();
    for (let i = arr.length - 1; i > 0; i--) {
        let j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

// The words richest in the given letters: ranked by the share of each word's
// letters that belong to the set, keeping only words that use at least one.
function focusedWords(words, letters, limit) {
    const wanted = new Set(letters);
    return words.map(word => {
        const chars = Array.from(word).filter(c => /[آ-ی]/.test(c));
        const hits = chars.filter(c => wanted.has(c)).length;
        return { word, score: chars.length > 1 ? hits / chars.length : 0 };
    }).filter(w => w.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map(w => w.word);
}

// Prevent the default behavior of the space key (scrolling the page).
// Bound to keydown (not the deprecated keypress) to match the typing handler.
window.addEventListener('keydown', function (e) {
    if ((e.key === ' ' || e.code === 'Space') && e.target == document.body) {
        e.preventDefault();
    }
});

// Text typed with a Persian layout only: unify Arabic variants, drop diacritics
// and unsupported characters, collapse whitespace.
function cleanCustomText(text) {
    return text.replace(/ي/g, 'ی').replace(/ك/g, 'ک')
        .replace(/[\u064B-\u0652]/g, '')
        .replace(/[^آ-یءأؤإئۀة۰-۹\u200C\s.،؛؟!:()«»\-]/g, '')
        .replace(/\s+/g, ' ').trim();
}

const CUSTOM_TEXT = cleanCustomText(window.localStorage.getItem('typist_custom') || '');

// Unknown slugs (and custom with no text) fall back to adaptive practice.
const WORDS_COLLECTION_NAME = (() => {
    const slug = window.location.search.slice(1);
    if (slug === 'custom' && CUSTOM_TEXT) return slug;
    const letters = LESSON_LETTERS[slug];
    // a lesson whose only letter is being replaced has nothing to drill
    if (letters && !HAMZA_REPLACEMENTS.some(r => letters.length === 1 && r[0] === letters[0])) return slug;
    return /^ai(1?[0-9])?$/.test(slug) ? slug : 'ai';
})();

$("#lesson_name").textContent = LESSON_NAMES[WORDS_COLLECTION_NAME];

function beep(st) {
    // Respect the user's sound setting; no-op when disabled.
    if (Storage.getSettings().sound === false) return;

    let url = {
        "correct":  "../assets/sounds/keystroke.mp3",
        "wrong":    "../assets/sounds/error.wav",
        "finished": "../assets/sounds/finish.wav"
    };

    new Audio(url[st]).play().catch(() => {}); // autoplay may be blocked
}


class Practice {
    constructor() {
        this.choosenWords = [];
        this.mistakeFlag  = false;
        this.mistakeCount = 0;
        this.start_time   = null;

        this.init();
    }

    init() {
        let structured_chosen_words = this.chooseWords();  // from ai.js file
        DOM_typed.innerHTML = null;
        DOM_to_type.innerHTML = structured_chosen_words;
        DOM_to_type.firstChild.className = "blnk"; // blink on startup

        // Honor the "show keyboard" setting. When hidden, the on-screen
        // keyboard collapses but the footer underneath stays visible.
        if (DOM_keyboard) {
            DOM_keyboard.style.display = (Storage.getSettings().showKeyboard === false) ? "none" : "";
        }

        window.scrollTo({ top: 0, behavior: 'smooth' });

        this.updateKeyboardColor();
        this.showLastStats();
    }

    updateKeyboardColor() {
        // Highlight the top-3 hardest characters (by weighted difficulty) in
        // red, so the user can see at a glance where to focus. The old code
        // used a fragile "worse than the 3rd-worst percentage" threshold that
        // broke on the lexicographic sort bug; now we read a ranked list from
        // the storage layer.
        // Replaced letters are no longer practiced, so they don't take a slot.
        let replaced = new Set(HAMZA_REPLACEMENTS.map(r => r[0]));
        let hardest = Storage.topHardestChars(Infinity).filter(c => !replaced.has(c)).slice(0, 3);
        let hardestSet = new Set(hardest);

        // A key can carry two characters (e.g. ش and ؤ), so decide once per
        // key: color it if any of its characters is among the hardest, and
        // otherwise reset it.
        $$("#keyboard_practice .KeyboardKey").forEach((key) => {
            let texts = Array.from(key.querySelectorAll('text'));
            let isHard = texts.some(t => hardestSet.has(t.textContent.trim()));

            key.querySelector("rect").style.fill = isHard ? COLORED_KEY_MOST_MISTAKES : "";
            texts.forEach(t => t.style.fill = isHard ? COLORED_KEY_FORGROUND : "");
        });
    }

    chooseWords() {
        // WORD_LIST is a global variable from ai.js
        let words;

        if (WORDS_COLLECTION_NAME === 'custom') {
            words = simplifyHamza(CUSTOM_TEXT);
        } else {
            let totalwords = simplifyHamza(WORD_LIST).split("|");

            words = totalwords;

            const letters = LESSON_LETTERS[WORDS_COLLECTION_NAME];

            if (letters) {
                words = focusedWords(totalwords, letters, NUMBER_OF_WORDS_PER_PRACTICE * 2);
                // rare letters have few words: repeat them to fill a full line
                const pool = words;
                while (words.length < NUMBER_OF_WORDS_PER_PRACTICE) words = words.concat(pool);
            } else if (WORDS_COLLECTION_NAME !== "ai") {
                let collectionNumber = parseInt(WORDS_COLLECTION_NAME.slice(2));

                // proportional bounds, so no words are lost to rounding
                const bound = (n) => Math.floor(n * totalwords.length / 20);
                words = words.slice(bound(collectionNumber), bound(collectionNumber + 1));
            } else {
                // Adaptive selection: prefer words whose characters the user
                // struggles with. Score each word by the AVERAGE weighted
                // difficulty of its characters (D(c) = 0.5·E + 0.3·R + 0.2·U),
                // then subtract a small spaced-repetition penalty for words
                // practiced very recently, so the same words don't repeat
                // back-to-back across sessions.
                let now = Date.now();
                words = words.map(word => {
                    let chars     = word.split("");
                    let grade_sum = chars.reduce((sum, chr) => sum + (Storage.attemptCount(chr) ? Storage.getCharDifficulty(chr) : 0.2), 0);
                    let grade     = chars.length ? grade_sum / chars.length : 0;

                    // SR penalty: words seen in the last ~10 minutes are
                    // pushed down. Older practice is a mild positive (we want
                    // to revisit words we haven't seen in a while).
                    let lastSeen = Storage.wordLastSeen(word);
                    let ageMin   = lastSeen ? (now - lastSeen) / 60000 : Infinity;
                    let sr = 0;
                    if (ageMin < 10)       sr = -0.3;        // just practiced, suppress
                    else if (ageMin < 60)  sr = -0.1;        // recently practiced, mild suppress

                    return { word: word, grade: grade + sr };
                });

                // Take a pool of the hardest words, then shuffle for variety.
                words = words.sort((a, b) => b.grade - a.grade)
                    .slice(0, NUMBER_OF_WORDS_PER_PRACTICE * 2)
                    .map(item => item.word);
            }

            // Unbiased shuffle (was: biased `sort(() => Math.random() - 0.5)`)
            words = shuffle(words);
            words = words.slice(0, NUMBER_OF_WORDS_PER_PRACTICE);
            words = words.join(" ");
        }

        this.choosenWords = words;

        words = words.split("");
        words = words.map(item => {
            if (item === ' ') {
                item = '␣&#8203;';
            }
            return '<span>' + item + '</span>';
        });

        return words.join('');
    }

    moveCursorForward() {
        DOM_to_type.firstChild.className = "";
        DOM_typed.appendChild(DOM_to_type.firstChild);

        if (DOM_typed.lastChild.style.color === COLOR_TYPED_MISTAKE) {
            DOM_typed.lastChild.style.color = COLOR_TYPED_ACCEPTED;
        }

        // When a space is consumed, the word just completed is finished —
        // record it for spaced-repetition tracking.
        if (DOM_typed.lastChild && DOM_typed.lastChild.textContent.startsWith(CHAR_SPACE)) {
            this.__recordCompletedWord();
        }

        if (DOM_to_type.firstChild !== null) {
            DOM_to_type.firstChild.className = "blnk";
        }

        if (!DOM_to_type.innerText) {
            beep('finished');
            // record the final word (no trailing space to trigger it above)
            this.__recordCompletedWord();
            this.updateStats(performance.now());
            this.updateKeyboardColor();
            this.reinitTotypeLine();
            return;
        }
    }

    // Records the most recently completed word for spaced-repetition tracking.
    // Reconstructs the word from the #typed spans up to the last space.
    __recordCompletedWord() {
        if (!DOM_typed.innerText) return;
        let typed = DOM_typed.textContent.replace(/\u200B/g, '').replace(/␣/g, ' ').trimEnd();
        // take the text after the last space
        let lastSpace = typed.lastIndexOf(' ');
        let word = typed.slice(lastSpace + 1);
        if (word && word.trim()) {
            Storage.recordWordSeen(word.trim());
        }
    }

    insertKeyHistory(char, value) {
        // Delegated to the versioned storage layer. `value` is "1" (correct)
        // or "0" (wrong), matching the legacy encoding.
        Storage.recordKeystroke(char, value === "1");
    }

    markFirstCharOfTotypeAsWrong() {
        DOM_to_type.firstChild.style.color = COLOR_TYPED_MISTAKE;
    }

    updateStats(finish_time) {
        let num_chars = this.choosenWords.length;
        let num_words = num_chars / 5;  // As a standard value, each word is considered to be 5 chars

        let elapsed_minutes = (finish_time - this.start_time) / 60000;
        let gross_wpm        = num_words / elapsed_minutes;
        let final_res        = Math.round(gross_wpm * 10) / 10; // gross WPM (kept as the headline speed)

        // Persist the whole session through the storage layer (it computes
        // accuracy + mistakePct internally and updates best/avg/sessions).
        Storage.recordSession(WORDS_COLLECTION_NAME, final_res, this.mistakeCount, num_chars);

        this.showLastStats();

        // A line was just finished: a natural moment to (rarely) ask for a review.
        if (window.TypistRate) window.TypistRate.maybePrompt();
    }

    showLastStats() {
        let s = Storage.getLessonStats(WORDS_COLLECTION_NAME);
        let metric = Storage.getSettings().speedMetric;

        // Headline speed: gross (default) or net, per the user's setting.
        // "best" always shows the gross personal record so it doesn't appear
        // to drop when the user switches metrics.
        let headline = (metric === "net") ? (s.lastNetWpm || 0) : (s.lastWpm || 0);

        DOM_result.innerHTML      = headline;
        DOM_mistakes.innerHTML    = (s.lastMistakes || 0) + " بار، " + (s.lastMistakePct || 0) + " درصد";
        DOM_result_best.innerHTML = (s.best || 0);

        if (DOM_accuracy) {
            DOM_accuracy.innerHTML = (s.lastAccuracy || 0) + "٪";
        }
    }

    reinitTotypeLine() {
        this.mistakeFlag  = false;
        this.mistakeCount = 0;
        this.start_time   = null;
        this.init();
    }

    animateKeyOnKeyboard(pressed_key) {
        let key = KEY_MAP[pressed_key];

        if (!key) {
            return; // unmapped key (e.g. a Latin char) — nothing to animate
        }

        let key_elem = $('[data-key="' + key + '"]');

        try {
            key_elem.querySelector('rect').style.filter = "url(#removeshadow)"; // defined in SVG keyboard --> html

            setTimeout((e) => {
                key_elem.querySelector('rect').style.filter = "url(#dropshadow)"; // defined in SVG keyboard --> html
            }, 50);
        } catch (e) {
            // probably english char was typed...
        }
    }

    processKeypress(evt) {
        // Ignore modifier combos so browser shortcuts (Ctrl+C, etc.) still work.
        if (evt.ctrlKey || evt.metaKey || evt.altKey) {
            return;
        }

        if (evt.key === 'Escape') { // restart with a fresh text
            this.reinitTotypeLine();
            return;
        }

        // Only handle single-character keys (letters, digits, punctuation,
        // space). This filters out Shift/Control/Alt/Enter/Tab/Backspace/
        // arrows/etc. Backspace handling can be added later.
        if (typeof evt.key !== 'string' || evt.key.length !== 1) {
            return;
        }

        if (this.start_time === null) { // this is our first letter to type, init timer...
            this.start_time = performance.now();
        }

        let current_expected_key = DOM_to_type.innerText[0];
        if (current_expected_key === undefined) {
            // Nothing left to type (race between finish and this event); skip.
            return;
        }

        let current_pressed_key = evt.key;

        this.animateKeyOnKeyboard(current_pressed_key);

        if (current_pressed_key === ' ') {
            current_pressed_key = CHAR_SPACE;
        }

        // Tolerant comparison: treat Persian/Arabic Yeh and Kaf as equivalent.
        let expected = normalizePersianChar(current_expected_key);
        let pressed  = normalizePersianChar(current_pressed_key);

        if (expected === pressed) {
            this.mistakeFlag = false;
            beep("correct");

            this.insertKeyHistory(current_expected_key, "1"); // 1 means correct and 0 mean wrong
            this.moveCursorForward();
        } else {
            beep("wrong");
            if (!this.mistakeFlag) {
                this.markFirstCharOfTotypeAsWrong();
                this.insertKeyHistory(current_expected_key, "0"); // 1 means correct and 0 mean wrong
                this.mistakeCount++;
            }

            this.mistakeFlag = true;
        }
    }
}

const practice = new Practice();

// Use keydown instead of the deprecated keypress. keydown gives more
// predictable behavior for special keys and is a prerequisite for adding
// Backspace and other control-key handling later.
document.addEventListener('keydown', (evt) => practice.processKeypress(evt));

// Reading light toggle. It never takes focus, so Space cannot trigger it
// by accident while typing.
const lightToggle = $('#light_toggle');
function applyLight() {
    const soft = Storage.getSettings().softLight;
    document.body.classList.toggle('bright', !soft);
    lightToggle.textContent = soft ? '☾ نور ملایم' : '☼ نور روشن';
    lightToggle.setAttribute('aria-pressed', String(soft));
}
lightToggle.addEventListener('mousedown', (e) => e.preventDefault());
lightToggle.addEventListener('click', () => {
    Storage.setSetting('softLight', !Storage.getSettings().softLight);
    lightToggle.blur();
    applyLight();
});
applyLight();
