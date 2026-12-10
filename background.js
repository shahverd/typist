'use strict';

chrome.action.onClicked.addListener(function () {
    let url = chrome.runtime.getURL("html/practice.html?ai");
    chrome.tabs.create({ url });
});

// After an update, open the "what's new" page once. Only a new major or minor
// version does this (4.0 → 4.1), so small bug-fix releases don't interrupt anyone.
chrome.runtime.onInstalled.addListener(function ({ reason, previousVersion }) {
    if (reason !== 'update' || !previousVersion) return;
    const release = v => v.split('.').slice(0, 2).join('.');
    if (release(previousVersion) === release(chrome.runtime.getManifest().version)) return;
    chrome.tabs.create({ url: chrome.runtime.getURL('html/whatsnew.html') });
});
