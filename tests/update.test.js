// Run: node --test tests/
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs');
const src = fs.readFileSync(__dirname + '/../background.js', 'utf8');

function opened(details, version = '4.0.0') {
    let installed; const tabs = [];
    const chrome = {
        action: { onClicked: { addListener() {} } },
        runtime: {
            onInstalled: { addListener: f => { installed = f; } },
            getManifest: () => ({ version }), getURL: p => p
        },
        tabs: { create: t => tabs.push(t.url) }
    };
    new Function('chrome', src)(chrome);
    installed(details);
    return tabs;
}

test('update page opens only for a new major or minor version', () => {
    assert.deepStrictEqual(opened({ reason: 'update', previousVersion: '3.2.1' }), ['html/whatsnew.html']);
    assert.deepStrictEqual(opened({ reason: 'update', previousVersion: '4.0.0' }, '4.0.1'), []);
    assert.deepStrictEqual(opened({ reason: 'install' }), []);
});
