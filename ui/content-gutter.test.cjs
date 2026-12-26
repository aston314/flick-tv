const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const css = fs.readFileSync(require.resolve('./app.css'), 'utf8');
const person = fs.readFileSync(require.resolve('./catalog-person.css'), 'utf8');
test('top-level TV page and full-bleed details use one content edge with focus clearance', () => {
  assert.match(css, /--content-outer-gutter: 12px;/);
  assert.match(css, /--content-focus-gutter: 10px;/);
  assert.match(css, /--content-gutter: calc\(var\(--content-outer-gutter\) \+ var\(--content-focus-gutter\)\);/);
  assert.match(css, /--detail-gutter: var\(--content-gutter\);/);
  assert.match(css, /\.main-area \{[^}]*padding: 28px var\(--content-outer-gutter\) 0;/);
  assert.match(css, /\.topbar \{[^}]*padding: 0 var\(--content-focus-gutter\) 8px;/);
  assert.match(css, /\.page-content \{[^}]*padding: 20px var\(--content-focus-gutter\) 12px;/);
  assert.match(css, /\.catalog-browser \{ padding: 2px 0 20px; \}/);
  assert.match(css, /\.detail-mode \.main-area \{ padding: 0; \}/);
  assert.match(css, /\.detail-mode \.page-content \{ padding: 0; background: var\(--bg\); \}/);
  assert.match(css, /\.catalog-detail-hero \{[^}]*padding: 112px var\(--detail-gutter\) 28px;/);
  assert.match(css, /\.catalog-detail-sections \{[^}]*padding: 0 var\(--detail-gutter\); \}/);
  assert.match(css, /\.catalog-platform-page \{ padding: 28px var\(--detail-gutter\) 44px; \}/);
  assert.match(person, /\.person-hero \{[^}]*padding: 112px var\(--detail-gutter\) 40px;/);
  assert.match(person, /\.person-works \{ padding: 0 var\(--detail-gutter\); \}/);
  assert.match(css, /\.catalog-grid \{ grid-template-columns: repeat\(5,minmax\(0,1fr\)\); padding: 5px 5px 20px; margin: 0 -5px; gap: 18px; \}/);
  assert.match(css, /\.catalog-grid\[data-focus-columns="6"\] \{ grid-template-columns: repeat\(6,minmax\(0,1fr\)\); \}/);
  assert.match(css, /\.player-layer \{[^}]*left: var\(--sidebar-width\); top: 0; right: 0; bottom: 0;/);
});

test('Android detail hero and person top edge share the content gutter; desktop retains return toolbar space', () => {
  assert.match(css,/\.android-detail \.catalog-detail-hero \{ padding-top: var\(--detail-gutter\); \}/);
  assert.match(css,/\.android-detail \.catalog-detail-state \{ padding-top: var\(--detail-gutter\); \}/);
  assert.match(person,/\.android-detail \.person-hero \{ padding-top: var\(--detail-gutter\); \}/);
  const desktop=fs.readFileSync(require.resolve('./desktop-layout.css'),'utf8');
  assert.match(desktop,/\.desktop-host \.catalog-detail-hero, \.desktop-host \.person-hero \{ padding:68px var\(--detail-gutter\) 20px; \}/);
});
