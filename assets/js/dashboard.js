// dashboard.js — renders the practice dashboard from the Storage layer.
//
// Panels:
//   1. summary cards: total sessions, avg wpm, best wpm, avg accuracy
//   2. WPM trend: inline SVG line+area chart from the session log
//   3. lessons table: per-lesson best / avg / count / last accuracy + link
//   4. hardest characters: horizontal difficulty bars (top 10)
//   5. fingers: ten fingers drawn from assets/images/fingers.svg, each filled
//      with "ink" in proportion to how often it makes mistakes
//
// All SVG is built with createElementNS so it renders correctly; no chart
// library is used, keeping the extension self-contained.

(function () {
    'use strict';
    const $ = document.querySelector.bind(document);
    const SVG_NS = "http://www.w3.org/2000/svg";

    function svgEl(name, attrs) {
        let el = document.createElementNS(SVG_NS, name);
        if (attrs) for (let k in attrs) el.setAttribute(k, attrs[k]);
        return el;
    }

    // --- 1. summary cards ---
    function renderCards() {
        let s = Storage.getOverallStats();
        let cards = [
            { k: "جلسات تمرین",         v: s.totalSessions },
            { k: "میانگین سرعت (WPM)",  v: s.avgWpm },
            { k: "بهترین سرعت (WPM)",   v: s.bestWpm },
            { k: "میانگین دقت (٪)",     v: s.avgAccuracy || 0 }
        ];
        // Same typeset table as the stats on the practice page.
        let html = '<table class="stats_table">'
            + '<thead><tr class="rule heavy" aria-hidden="true"><td colspan="4"></td></tr>'
            + '<tr>' + cards.map(c => '<th>' + c.k + '</th>').join("") + '</tr>'
            + '<tr class="rule thin" aria-hidden="true"><td colspan="4"></td></tr></thead>'
            + '<tbody><tr>' + cards.map(c => '<td>' + escapeHtml(c.v) + '</td>').join("") + '</tr></tbody>'
            + '<tfoot><tr class="rule heavy" aria-hidden="true"><td colspan="4"></td></tr></tfoot></table>';
        $("#summary_cards").innerHTML = html;
    }

    // --- 2. WPM trend chart ---
    function renderTrend() {
        let log = Storage.getSessionLog();
        let svg = $("#trend_svg");
        // clear
        while (svg.firstChild) svg.removeChild(svg.firstChild);

        if (log.length === 0) {
            let t = svgEl("text", { x: 300, y: 85, "text-anchor": "middle" });
            t.textContent = "هنوز داده‌ای ثبت نشده است. یک تمرین کامل کنید.";
            svg.appendChild(t);
            return;
        }

        // layout
        const W = 600, H = 160, padL = 34, padR = 10, padT = 12, padB = 22;
        const plotW = W - padL - padR, plotH = H - padT - padB;

        // y scale from 0 to max wpm (rounded up to nearest 10)
        let maxWpm = 10;
        for (let s of log) if (s.wpm > maxWpm) maxWpm = s.wpm;
        maxWpm = Math.ceil(maxWpm / 10) * 10;
        const n = log.length;
        const xOf = (i) => n === 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW;
        const yOf = (v) => padT + plotH - (v / maxWpm) * plotH;

        // horizontal gridlines + y labels (4 steps)
        for (let g = 0; g <= 4; g++) {
            let val = (maxWpm / 4) * g;
            let y = yOf(val);
            svg.appendChild(svgEl("line", { class: "grid", x1: padL, y1: y, x2: W - padR, y2: y }));
            let lbl = svgEl("text", { x: padL - 6, y: y + 4, "text-anchor": "end" });
            lbl.textContent = Math.round(val);
            svg.appendChild(lbl);
        }

        // x axis baseline
        svg.appendChild(svgEl("line", { class: "axis", x1: padL, y1: padT + plotH, x2: W - padR, y2: padT + plotH }));

        // area + line path
        let linePts = [], areaPts = [];
        for (let i = 0; i < n; i++) {
            linePts.push(xOf(i) + "," + yOf(log[i].wpm));
        }
        let baseline = padT + plotH;
        areaPts.push(xOf(0) + "," + baseline);
        areaPts = areaPts.concat(linePts);
        areaPts.push(xOf(n - 1) + "," + baseline);

        svg.appendChild(svgEl("polygon", { class: "area", points: areaPts.join(" ") }));
        svg.appendChild(svgEl("polyline", { class: "line", points: linePts.join(" ") }));

        // dots
        for (let i = 0; i < n; i++) {
            svg.appendChild(svgEl("circle", { class: "dot", cx: xOf(i), cy: yOf(log[i].wpm), r: 2.5 }));
        }

        // x labels: first, middle, last (session indices)
        let xLabels = [0, Math.floor((n - 1) / 2), n - 1];
        xLabels.forEach(i => {
            let lbl = svgEl("text", { x: xOf(i), y: H - 6, "text-anchor": "middle" });
            lbl.textContent = "#" + (i + 1);
            svg.appendChild(lbl);
        });
    }

    // --- 3. lessons table ---
    function renderLessons() {
        let rows = Storage.getAllLessonStats();
        let tbody = $("#lessons_tbody");
        if (rows.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" class="empty">هنوز تمرینی ثبت نشده است.</td></tr>';
            return;
        }
        let html = rows.map(r => {
            let acc = r.lastAccuracy ? (r.lastAccuracy + "٪") : "—";
            return '<tr>'
                + '<td class="name">' + escapeHtml(r.name) + '</td>'
                + '<td>' + r.best + '</td>'
                + '<td>' + r.average + '</td>'
                + '<td>' + r.count + '</td>'
                + '<td>' + acc + '</td>'
                + '<td class="link"><a href="practice.html?' + encodeURIComponent(r.lesson) + '">تمرین</a></td>'
                + '</tr>';
        }).join("");
        tbody.innerHTML = html;
    }

    // --- 4. hardest characters ---
    function renderChars() {
        let stats = Storage.getCharStats(10);
        let wrap = $("#char_bars");
        if (stats.length === 0) {
            wrap.innerHTML = '<div class="empty">هنوز نویسه‌ای تمرین نشده است.</div>';
            return;
        }
        let html = stats.map(s => {
            // scale difficulty (0..1) to a percentage for the bar width
            let pct = Math.round(s.difficulty * 100);
            // The bar itself is typeset by fitBars(): block characters, one run.
            return '<div class="char_row">'
                + '<span class="ch">' + escapeHtml(s.char) + '</span>'
                + '<span class="bar" aria-hidden="true" data-d="' + Math.max(0, Math.min(1, s.difficulty)) + '"></span>'
                + '<span class="pct">' + s.errors + '/' + s.attempts + ' (٪' + Math.round(s.errorRate * 100) + ')</span>'
                + '</div>';
        }).join("");
        wrap.innerHTML = html;
        fitBars();
    }

    // Progress bars made of block characters: "▇" for the filled part, one
    // stepped block ("▂▃▄▅▆") for the fraction, "▁" for the rest. The number of
    // cells and the letter-spacing are fitted so the run spans the whole row.
    const BLOCK_STEPS = "▂▃▄▅▆";
    function fitBars() {
        let bars = document.querySelectorAll("#char_bars .bar");
        if (!bars.length) return;
        let probe = document.createElement("span");
        probe.textContent = "▇";
        probe.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap";
        bars[0].appendChild(probe);
        let glyphW = probe.getBoundingClientRect().width || 10;
        bars[0].removeChild(probe);
        bars.forEach(bar => {
            let width = bar.clientWidth;
            let cells = Math.max(10, Math.floor(width / glyphW));
            bar.style.letterSpacing = ((width - cells * glyphW) / cells) + "px";
            let fill = parseFloat(bar.dataset.d) * cells;
            let full = Math.floor(fill), frac = fill - full;
            let step = frac >= 0.1 ? BLOCK_STEPS[Math.min(4, Math.floor(frac * 5))] : "";
            let rest = cells - full - (step ? 1 : 0);
            bar.innerHTML = '<span class="on">' + "▇".repeat(full) + step + '</span><span class="off">' + "▁".repeat(Math.max(0, rest)) + '</span>';
        });
    }
    window.addEventListener("resize", () => { if ($("#char_bars .bar")) renderChars(); });

    // --- 5. fingers ---
    // Each finger is a glass tube; the more mistakes it makes, the higher the
    // red ink rises in it. Strong fingers stay nearly empty.
    const FINGER_SVG_URL = "../assets/images/fingers.svg";
    const MIN_FINGER_ATTEMPTS = 30;   // below this a finger isn't ranked
    const MIN_INK_SCALE = 0.10;       // a 10% error rate fills a finger completely
    let fingerSvgText = null;

    function fmtPct(rate) {
        let p = rate * 100;
        return (p < 10 ? (Math.round(p * 10) / 10) : Math.round(p)) + "٪";
    }

    function fingerTitle(f) {
        if (!f.hasData) return f.name + " — هنوز داده‌ای ندارد";
        return f.name + " — " + f.errors + " اشتباه از " + f.attempts + " (٪" + Math.round(f.errorRate * 100) + ")"
            + (f.chars.length ? "\nبیشترین اشتباه: " + f.chars.slice(0, 5).map(charWord).join(" ") : "");
    }

    // the space bar is recorded as "␣"; say it in words
    const charWord = (c) => c === "\u2423" ? "فاصله" : c;

    function fingerName(f) {
        return (f.id === "lt" || f.id === "rt") ? "شست‌ها (فاصله)" : f.name;
    }

    function paintFingers(host, fingers) {
        // Ink scale: relative to the weakest finger, but never finer than
        // MIN_INK_SCALE, so a clean typist isn't shown a wall of red.
        let top = 0;
        fingers.forEach(f => { if (f.score > top) top = f.score; });
        let scale = Math.max(MIN_INK_SCALE, top);

        fingers.forEach(f => {
            let g = host.querySelector('.finger[data-finger="' + f.id + '"]');
            let lab = host.querySelector('.flabel[data-finger="' + f.id + '"]');
            if (!g || !lab) return;
            let h = parseFloat(g.getAttribute("data-h"));
            let ink = g.querySelector(".ink");
            let tip = fingerTitle(f);
            [g, lab].forEach(el => {
                let t = svgEl("title");
                t.textContent = tip;
                el.insertBefore(t, el.firstChild);
                el.classList.toggle("nodata", !f.hasData);
            });
            lab.querySelector(".fpct").textContent = f.hasData ? fmtPct(f.score) : "—";
            if (f.hasData && f.score > 0) {
                let pad = parseFloat(g.getAttribute("data-pad")) || 0;   // part hidden by the thumb's clip
                let ih = pad + Math.max(h * 0.06, Math.min(1, f.score / scale) * h);
                ink.setAttribute("y", -ih);
                ink.setAttribute("height", ih);
            }
        });
    }

    // A ♦ over the weakest finger, a ❦ over the strongest.
    function markFingers(host, weak, strong) {
        let layer = host.querySelector("#marks");
        if (!layer) return;
        [[weak, "♦", "mark"], [strong, "❦", "mark best"]].forEach(m => {
            if (!m[0]) return;
            let g = host.querySelector('.finger[data-finger="' + m[0].id + '"]');
            let tip = g && g.getAttribute("data-tip");
            if (!tip) return;
            let xy = tip.split(",");
            let t = svgEl("text", { class: m[2], x: xy[0], y: xy[1], "text-anchor": "middle" });
            t.textContent = m[1];
            layer.appendChild(t);
            // the right thumb mirrors the left one; mark it too
            if (m[0].id === "lt") {
                let g2 = host.querySelector('.finger[data-finger="rt"]');
                let xy2 = g2 && g2.getAttribute("data-tip");
                if (xy2) {
                    xy2 = xy2.split(",");
                    let t2 = svgEl("text", { class: m[2], x: xy2[0], y: xy2[1], "text-anchor": "middle" });
                    t2.textContent = m[1];
                    layer.appendChild(t2);
                }
            }
        });
    }

    function fingerSummary(weak, strong) {
        if (!weak || !strong || weak.score - strong.score < 0.005) {
            return "هنوز تفاوت روشنی میان انگشت‌های شما دیده نمی‌شود.";
        }
        let line = f => "<b>" + escapeHtml(fingerName(f)) + "</b> (" + fmtPct(f.score) + ")";
        let worst = weak.chars.length ? "؛ بیشتر روی " + escapeHtml(weak.chars.slice(0, 4).map(charWord).join(" ")) : "";
        return '<span class="weak">♦ ضعیف‌ترین: ' + line(weak) + worst + '</span>'
            + '<span class="strong">❦ قوی‌ترین: ' + line(strong) + '</span>';
    }

    function renderFingers() {
        let wrap = $("#finger_map");
        let fingers = Storage.getFingerStats();
        if (!fingers.some(f => f.hasData)) {
            wrap.innerHTML = '<div class="empty">هنوز داده‌ای برای انگشت‌ها ثبت نشده است.</div>';
            return;
        }

        // The thumbs share one number, so rank each finger once (skip "rt").
        let ranked = fingers.filter(f => f.id !== "rt" && f.attempts >= MIN_FINGER_ATTEMPTS);
        let weak = null, strong = null;
        if (ranked.length >= 2) {
            weak = ranked.reduce((a, b) => b.score > a.score ? b : a);
            strong = ranked.reduce((a, b) => b.score < a.score ? b : a);
        }

        let note = '<p class="finger_note">هرچه جوهر یک انگشت بالاتر باشد، همان انگشت بیشتر اشتباه کرده است. '
            + 'هر اشتباه به انگشتی نسبت داده می‌شود که باید آن کلید را می‌زد؛ فاصله با شست‌ها حساب می‌شود. '
            + 'درصدها با توجه به تعداد تمرینِ هر انگشت تعدیل شده‌اند.</p>'
            + '<p class="finger_note summary">' + fingerSummary(weak, strong) + '</p>';

        function draw() {
            wrap.innerHTML = '<div class="finger_svg">' + fingerSvgText + '</div>' + note;
            let host = wrap.querySelector("svg");
            paintFingers(host, fingers);
            markFingers(host, weak, strong);
        }

        if (fingerSvgText) return draw();
        fetch(FINGER_SVG_URL)
            .then(r => { if (!r.ok) throw new Error(r.status); return r.text(); })
            .then(t => { fingerSvgText = t; draw(); })
            .catch(() => { wrap.innerHTML = note; });   // still show the summary
    }

    function escapeHtml(v) {
        return String(v)
            .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    }

    // render everything
    renderCards();
    renderTrend();
    renderLessons();
    renderChars();
    renderFingers();
})();
