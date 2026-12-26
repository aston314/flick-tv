const assert=require('node:assert/strict'),test=require('node:test');
const {layout}=require('./desktop-layout');
test('desktop width is continuous, not a physical resolution or device pixel ratio',()=>{
 for(const icons of [false,true]){
  const small=layout(800,icons),medium=layout(1280,icons),large=layout(1920,icons);
  assert.equal(small.sidebar,icons?64:176);
  assert.ok(small.poster>=3&&small.poster<medium.poster&&medium.poster<large.poster);
  assert.ok(small.landscape<large.landscape);
  for(const width of [800,960,1280,1440,1920,2560]){
   const x=layout(width,icons);
   const w=(width-x.sidebar-32-(x.poster-1)*12)/x.poster;
   assert.ok(w>=146&&x.poster<=12,JSON.stringify({width,x,w}));
  }
 }
});
