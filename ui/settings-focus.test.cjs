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
