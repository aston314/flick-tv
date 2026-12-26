const test=require('node:test'),assert=require('node:assert/strict');
const css=require('node:fs').readFileSync(require.resolve('./app.css'),'utf8');

test('settings rail selection retains its tint while focus suppresses only the redundant inner border',()=>{
 const selection=css.match(/\.settings-category\[aria-pressed="true"\]\s*\{([^}]+)\}/);
 const focus=css.match(/\.settings-category:focus, \.settings-category\.is-focused\s*\{([^}]+)\}/);
 assert.ok(selection&&focus);
 assert.match(selection[1],/border-color:\s*var\(--cyan\)/);
 assert.match(selection[1],/background:/);
 assert.match(selection[1],/color:\s*var\(--cyan\)/);
 assert.ok(focus.index>selection.index);
 assert.equal(focus[1].trim(),'border-color:transparent;','do not alter shared outer focus ring or selection semantics');
});

test('shared focus ring controls suppress their duplicate border without changing selection styles',()=>{
 const group=css.match(/\.catalog-button\.focusable:focus, \.catalog-button\.focusable\.is-focused,([\s\S]*?)\{\s*border-color: transparent;\s*\}/);
 assert.ok(group);
 for(const cls of ['catalog-search-toggle','settings-option','regional-option','transfer-row','player-button','settings-choice']){
  assert.match(group[0],new RegExp('\\.'+cls+'[^,\\n]*:focus'));
  assert.match(group[0],new RegExp('\\.'+cls+'[^,\\n]*\\.is-focused'));
 }
 assert.match(css,/\.catalog-button\[aria-pressed="true"\]\s*\{[^}]*background:/);
 assert.match(css,/\.regional-option\[aria-selected="true"\]\s*\{[^}]*background:/);
 assert.match(css,/\.source-resume-item:focus, \.source-resume-item\.is-focused\s*\{[^}]*border-color: transparent/);
 assert.match(css,/\.source-card-download:focus, \.source-card-download\.is-focused\s*\{[^}]*border-color: transparent/);
 assert.match(css,/\.downloader-endpoint:focus-within input\.focusable:focus,[^{}]*\{[^}]*box-shadow: none/);
 assert.match(css,/\.library-title-card\.is-selected:focus \.catalog-poster:before,[^{}]*\{ content: none; \}/);
 assert.match(css,/\.library-grid \.media-card\.is-selected:focus \.poster,[^{}]*\{ box-shadow: none; \}/);
});

test('focus rings and border suppression switch immediately without lingering on the previous row',()=>{
 assert.match(css,/\.media-card\s*\{ border-color: var\(--line\); transition: transform \.16s ease; \}/);
 assert.match(css,/\.transfer-row\s*\{ transition: background \.15s ease; \}/);
});
