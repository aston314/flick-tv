const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(require.resolve('./app.js'),'utf8');
const helper=app.slice(app.indexOf('  function setSourceBackdropCovered('),app.indexOf('  function closeDialog('));
test('only visible torrent results are softened; clearing restores accessibility',()=>{
 const classes=new Set(),attrs=new Map(),layer={hidden:false,classList:{toggle(k,v){v?classes.add(k):classes.delete(k);}},setAttribute(k,v){attrs.set(k,v);},removeAttribute(k){attrs.delete(k);}};
 const catalog={sourceLayer:layer,sourceOpen:true,sourceSuspended:false,sourceMode:'torrent'};
 const cover=vm.runInNewContext(helper+'\nsetSourceBackdropCovered;', {catalog});
 cover(true);assert.ok(classes.has('is-covered-by-dialog'));assert.equal(attrs.get('aria-hidden'),'true');
 cover(false);assert.equal(classes.size,0);assert.equal(attrs.size,0);
 for(const [key,value] of [['sourceMode','online'],['sourceOpen',false],['sourceSuspended',true]]){
   const previous=catalog[key];catalog[key]=value;cover(true);assert.equal(classes.size,0);assert.equal(attrs.size,0);catalog[key]=previous;
 }
 layer.hidden=true;cover(true);assert.equal(classes.size,0);assert.equal(attrs.size,0);
});
