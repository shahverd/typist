// Shows the installed version number (not available outside the extension).
if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getManifest) {
    const v = chrome.runtime.getManifest().version;
    document.getElementById('version').textContent =
        'نسخهٔ ' + v.replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
}
