// rate.js — asks users, once they have really practiced, to rate the extension
// in the Chrome Web Store.
//
// How it works:
//   - Every finished practice line counts as one practice (practice.js calls
//     TypistRate.maybePrompt() when a line ends, a natural pause).
//   - After FIRST_ASK_AFTER practices the dialog appears, with three answers:
//       "I'll vote now"          → opens the review page, never asks again
//       "I haven't decided yet"  → asks again after RETRY_EVERY more practices,
//                                  and keeps doing so until a final answer
//       "I won't vote"           → never asks again
//   - Closing the dialog with Escape counts as "not decided yet". So does
//     closing the tab while it is open: the next ask is scheduled the moment
//     the dialog appears, and only a final answer cancels it.
//
// Its own state lives under its own localStorage key, so backup / import /
// "reset all" in settings never resurrects or erases it.

(function () {
    'use strict';

    const REVIEW_URL = 'https://chromewebstore.google.com/detail/lkdccdhdmdolnlhdebnmjfeieamofadf/reviews?hl=fa';
    const KEY = 'typist_rate';
    const FIRST_ASK_AFTER = 10;  // practices before the first ask
    const RETRY_EVERY = 50;      // practices to wait after "not decided yet"

    // state: { practices, nextAt, done }
    //   practices - finished practice lines counted so far
    //   nextAt    - ask once practices reaches this number
    //   done      - the user gave a final answer (voted / won't vote)
    function load() {
        let s = null;
        try { s = JSON.parse(window.localStorage.getItem(KEY)); } catch (e) { /* fall through */ }
        if (!s || typeof s !== 'object') s = {};
        if (typeof s.practices !== 'number') {
            // First run of this version (or of the extension). Pick up the
            // sessions already finished; someone the old version had already
            // asked and who said "later" waits a full round again.
            s.practices = sessionCount();
            s.nextAt = s.asks > 0 ? s.practices + RETRY_EVERY : FIRST_ASK_AFTER;
        }
        if (typeof s.nextAt !== 'number') s.nextAt = FIRST_ASK_AFTER;
        return { practices: s.practices, nextAt: s.nextAt, done: !!s.done };
    }
    function save(s) {
        try { window.localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* best effort */ }
    }

    function sessionCount() {
        try {
            return (typeof Storage !== 'undefined' && Storage.getOverallStats)
                ? Storage.getOverallStats().totalSessions : 0;
        } catch (e) { return 0; }
    }

    // Count one finished practice. Returns true when the dialog is due. In that
    // case the next ask is already scheduled; a final answer cancels it.
    function step() {
        let s = load();
        s.practices++;
        let ask = !s.done && s.practices >= s.nextAt;
        if (ask) s.nextAt = s.practices + RETRY_EVERY;
        save(s);
        return ask;
    }

    // 'rate' and 'never' are final. Anything else leaves the schedule as step() set it.
    function answer(outcome) {
        if (outcome !== 'rate' && outcome !== 'never') return;
        let s = load();
        s.done = true;
        save(s);
    }

    let dlg = null;
    let preview = false; // opened from DevTools: buttons must not save an answer

    // While the dialog is open, swallow keys before the typing handler sees them,
    // so pressing keys never advances (or ruins) the line behind it.
    function blockTyping(e) {
        if (dlg && dlg.open && e.key !== 'Tab' && e.key !== 'Enter' && e.key !== 'Escape') {
            e.stopPropagation();
        }
    }

    function close(outcome) {
        if (!preview) answer(outcome);
        if (dlg) dlg.close();
        window.removeEventListener('keydown', blockTyping, true);
    }

    function fa(n) {
        try { return Number(n).toLocaleString('fa-IR'); } catch (e) { return String(n); }
    }

    function build() {
        let d = document.createElement('dialog');
        d.id = 'rate_dialog';
        d.setAttribute('aria-labelledby', 'rate_title');
        d.innerHTML =
            '<h2 id="rate_title">از تایپیست راضی هستید؟</h2>' +
            '<div class="rate_stars" aria-hidden="true">★★★★★</div>' +
            '<p>تا اینجا <b id="rate_count"></b> دور تمرین کرده‌اید. اگر تایپیست به کارتان آمده، ' +
            'با ثبت نظر و امتیاز در وب‌استور کمک می‌کنید دیگران هم راحت‌تر آن را پیدا کنند، ' +
            'و برای من که این برنامه را می‌سازم دلگرمی بزرگی است. کمتر از یک دقیقه وقت می‌گیرد.</p>' +
            '<div class="rate_actions">' +
            '<a class="rate_primary" id="rate_go" href="' + REVIEW_URL + '" target="_blank" rel="noopener">☞ همین حالا رای می‌دهم</a>' +
            '<button type="button" id="rate_later">هنوز تصمیم نگرفته‌ام (' + fa(RETRY_EVERY) + ' دور دیگر بپرس)</button>' +
            '<button type="button" id="rate_never">رای نمی‌دهم، دیگر نپرس</button>' +
            '</div>';
        document.body.appendChild(d);
        d.querySelector('#rate_go').addEventListener('click', () => close('rate'));
        d.querySelector('#rate_later').addEventListener('click', () => close('later'));
        d.querySelector('#rate_never').addEventListener('click', () => close('never'));
        // Escape counts as "not decided yet".
        d.addEventListener('cancel', () => close('later'));
        return d;
    }

    function show(isPreview) {
        if ((dlg && dlg.open) || typeof HTMLDialogElement === 'undefined') return;
        preview = isPreview === true;
        if (!dlg) dlg = build();
        dlg.querySelector('#rate_count').textContent = fa(load().practices);
        window.addEventListener('keydown', blockTyping, true);
        dlg.showModal();
        dlg.querySelector('#rate_go').focus();
    }

    // For the developer: run showRateDialog() in the DevTools console to see the
    // dialog at any time. The user's practice count and schedule are untouched.
    window.showRateDialog = () => show(true);

    // Public hook: practice.js calls this when a line is finished (a natural pause).
    window.TypistRate = {
        maybePrompt: () => { if (step()) setTimeout(() => show(), 800); },
        // exposed for tests only
        _step: step,
        _answer: answer
    };
})();
