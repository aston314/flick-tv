/* Desktop density is a function of CSS window width, never panel resolution or DPR. */
(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.FlickDesktopLayout=api;
}(typeof window==='object'?window:this,function(){
  'use strict';
  function columns(available,target,max){
    return Math.max(2,Math.min(max,Math.floor((available+12)/(target+12))));
  }
  function layout(width,icons,fullWidth){
    var sidebar=icons?64:176;
    // The ordinary and full-bleed detail gutters are both 16 CSS pixels.
    var available=Math.max(0,width-(fullWidth?0:sidebar)-32);
    return {sidebar:sidebar,poster:columns(available,146,12),landscape:columns(available,220,8)};
  }
  return {layout:layout};
}));
