'use strict';

const $ = document.querySelector.bind(document);
const $$ = document.querySelectorAll.bind(document);


class ContentList {
    constructor() {
        // 'edari' is hidden until it has words
        this.lessons = {};
        for (const [slug, name] of Object.entries(LESSON_NAMES)) {
            if (slug !== 'edari' && !/^key-/.test(slug) && (slug !== 'custom' || window.localStorage.getItem('typist_custom'))) this.lessons[slug] = { name };
        }

        this.__load_lessons_stats();
        this.__create_and_append_lessons_list();
    }

    __load_lessons_stats() {
        const lesson_slugs = Object.keys(this.lessons);

        for (let lesson_slug of lesson_slugs) {
            this.lessons[lesson_slug].stats = this.__getStatsForLesson(lesson_slug);
        }
    }

    __create_and_append_lessons_list() {
        let template = $("#content_list li");

        Object.keys(this.lessons).forEach((key) => {
            let list_elem = template.cloneNode(true);
            list_elem.classList.remove('template');

            list_elem.querySelector(".name").parentNode.href = "practice.html?" + key;

            list_elem.querySelector(".name").textContent = this.lessons[key].name;

            if (this.lessons[key].stats.best !== 0) { // if it has a history ...
                list_elem.querySelector(".max").innerHTML = this.lessons[key].stats.best;
                list_elem.querySelector(".avg").innerHTML = this.lessons[key].stats.average;
                list_elem.querySelector(".count").innerHTML = this.lessons[key].stats.count;

                list_elem.querySelector('.reset_stats').onclick = () => {
                    if (!window.confirm('آمار این تمرین پاک شود؟')) return;
                    Storage.resetLesson(key);
                    window.location.reload();
                };
            } else { // hide stat_line
                list_elem.querySelector(".stat_line").textContent = "—";
                list_elem.querySelector(".reset_stats").style.display = "none";
            }

            $(key.startsWith('finger-') ? "#finger_list" : "#content_list").appendChild(list_elem);
            if (LESSON_LETTERS[key]) {
                list_elem.querySelector(".name").textContent += " (" + LESSON_LETTERS[key].filter(c => !practiceTextReplacements(Storage.getSettings()).some(r => r[0] === c)).join(" ") + ")";
            }
        });
    }

    __getStatsForLesson(lesson) {
        let s = Storage.getLessonStats(lesson);
        return {
            best:    s.best,
            average: s.average,
            count:   s.count
        };
    }
}

new ContentList();

// Letter lessons: a type case of single letters; practiced ones turn red,
// ones replaced by the settings are shown switched off. Stats appear on hover.
const replaced = new Set(practiceTextReplacements(Storage.getSettings()).map(r => r[0]));
for (const [slug, letters] of Object.entries(LESSON_LETTERS)) {
    if (!slug.startsWith('key-')) continue;
    const link = document.createElement('a');
    const stats = Storage.getLessonStats(slug);
    link.textContent = letters[0];
    if (replaced.has(letters[0])) {
        link.className = 'off';
        link.setAttribute('aria-disabled', 'true');
        link.title = LESSON_NAMES[slug] + ': از تنظیمات خاموش شده است';
    } else {
        link.href = 'practice.html?' + slug;
        if (stats.count) link.className = 'done';
        link.title = LESSON_NAMES[slug] + (stats.count
            ? '\nمیانگین ' + stats.average + ' · بهترین ' + stats.best + ' · ' + stats.count + ' بار'
            : '\nهنوز تمرین نشده');
    }
    link.setAttribute('aria-label', link.title);
    $('#letter_list').appendChild(link);
}

const customInput = $('#custom_text');
customInput.value = window.localStorage.getItem('typist_custom') || '';
$('#custom_start').onclick = () => {
    if (!customInput.value.trim()) return customInput.focus();
    window.localStorage.setItem('typist_custom', customInput.value);
    window.location.href = 'practice.html?custom';
};
