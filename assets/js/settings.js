// settings.js — binds the settings page controls to the Storage layer.
//
// Controls:
//   - sound (toggle)
//   - showKeyboard (toggle)
//   - speedMetric (gross | net radio group)
//   - practice text normalization options
//   - export (download the blob as JSON)
//   - import (replace the blob from a chosen JSON file)
//   - reset all (wipe the blob, optionally keeping settings)

(function () {
    'use strict';
    const $ = document.querySelector.bind(document);

    const els = {
        sound:      $("#set_sound"),
        keyboard:   $("#set_keyboard"),
        metricRadios: document.querySelectorAll('input[name="metric"]'),
        btnExport:  $("#btn_export"),
        textNormalization: {
            simplifyAlefHamza: $("#set_alef"),
            simplifyWawHamza:  $("#set_waw"),
            simplifyYehHamza:  $("#set_yeh"),
            simplifyTehMarbuta: $("#set_teh_marbuta"),
            removeEzafeYeh: $("#set_ezafe_yeh"),
            removeHalfSpace: $("#set_half_space"),
            removeTanwin: $("#set_tanwin"),
            removeHarakat: $("#set_harakat"),
            removeStandaloneHamza: $("#set_standalone_hamza")
        },
        btnImport:  $("#btn_import"),
        importFile: $("#import_file"),
        importStatus: $("#import_status"),
        btnReset:   $("#btn_reset"),
        resetStatus: $("#reset_status")
    };

    // --- load current settings into the controls ---
    function loadIntoControls() {
        let s = Storage.getSettings();
        els.sound.checked    = !!s.sound;
        els.keyboard.checked = !!s.showKeyboard;
        els.metricRadios.forEach(r => { r.checked = (r.value === s.speedMetric); });
        for (let key in els.textNormalization) els.textNormalization[key].checked = !!s[key];
    }

    // --- wire control changes back to storage ---
    els.sound.addEventListener("change", () => {
        Storage.setSetting("sound", els.sound.checked);
    });
    els.keyboard.addEventListener("change", () => {
        Storage.setSetting("showKeyboard", els.keyboard.checked);
    });
    els.metricRadios.forEach(r => {
        r.addEventListener("change", () => {
            if (r.checked) Storage.setSetting("speedMetric", r.value);
        });
    });

    for (let key in els.textNormalization) {
        els.textNormalization[key].addEventListener("change", () => {
            Storage.setSetting(key, els.textNormalization[key].checked);
        });
    }

    // --- export: download the blob as typist-backup-<timestamp>.json ---
    els.btnExport.addEventListener("click", () => {
        let json = Storage.exportJSON();
        let blob = new Blob([json], { type: "application/json" });
        let url = URL.createObjectURL(blob);
        let a = document.createElement("a");
        let ts = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
        a.href = url;
        a.download = "typist-backup-" + ts + ".json";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    });

    // --- import: pick a file, validate, replace the blob ---
    els.btnImport.addEventListener("click", () => els.importFile.click());
    els.importFile.addEventListener("change", () => {
        let file = els.importFile.files && els.importFile.files[0];
        if (!file) return;
        let reader = new FileReader();
        reader.onload = () => {
            try {
                Storage.importJSON(reader.result);
                showStatus(els.importStatus, "داده‌ها با موفقیت بازیابی شدند.", "ok");
                loadIntoControls(); // reflect imported settings
            } catch (e) {
                showStatus(els.importStatus, "خطا: " + (e.message || e), "err");
            }
        };
        reader.onerror = () => showStatus(els.importStatus, "خطا در خواندن فایل.", "err");
        reader.readAsText(file);
        // allow re-selecting the same file later
        els.importFile.value = "";
    });

    // --- reset all: confirm twice, then wipe ---
    els.btnReset.addEventListener("click", () => {
        let ok = window.confirm("همهٔ آمار، تاریخچه و تنظیمات پاک خواهد شد. ادامه می‌دهید؟");
        if (!ok) return;
        let ok2 = window.confirm("این عملیات قابل بازگشت نیست. آیا مطمئن هستید؟");
        if (!ok2) return;
        // keep settings so the user doesn't lose their UI prefs on a stats wipe
        Storage.resetAll(true);
        showStatus(els.resetStatus, "همهٔ داده‌ها پاک شد.", "ok");
        loadIntoControls();
    });

    function showStatus(el, msg, kind) {
        el.textContent = msg;
        el.className = kind || "";
    }

    // init
    loadIntoControls();
})();
