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
  // Own only a fullscreen transition that playback itself requested.
  // Wails' native transitions are asynchronous on macOS; serialize rapid
  // open/close/open sequences and wait for the host state to settle.
  function PlaybackWindow(host,sleep){
    this.host=host; this.lease=null; this.chain=Promise.resolve();
    this.sleep=sleep||function(ms){return new Promise(function(resolve){setTimeout(resolve,ms);});};
  }
  PlaybackWindow.prototype.read=function(){
    var host=this.host;
    return new Promise(function(resolve){
      var timer=setTimeout(function(){resolve(null);},800);
      function finish(value){clearTimeout(timer);resolve(value===true?true:value===false?false:null);}
      try {
        if(!host||typeof host.WindowIsFullscreen!=='function'){finish(null);return;}
        Promise.resolve(host.WindowIsFullscreen()).then(finish,function(){finish(null);});
      } catch(_){finish(null);}
    });
  };
  PlaybackWindow.prototype.waitFor=function(wanted,remaining){
    var self=this;
    return this.read().then(function(state){
      if(state===wanted||state===null||remaining<=0)return state;
      return self.sleep(150).then(function(){return self.waitFor(wanted,remaining-1);});
    });
  };
  PlaybackWindow.prototype.enter=function(){
    if(this.lease)return this.chain;
    var self=this,lease={cancelled:false,owned:false};this.lease=lease;
    this.chain=this.chain.then(function(){
      if(lease.cancelled)return;
      return self.read().then(function(previous){
        if(lease.cancelled||previous!==false||!self.host||typeof self.host.WindowFullscreen!=='function')return;
        try{self.host.WindowFullscreen();lease.owned=true;}catch(_){return;}
        return self.waitFor(true,16);
      });
    });
    return this.chain;
  };
  PlaybackWindow.prototype.exit=function(){
    var self=this,lease=this.lease;
    if(!lease)return this.chain;
    lease.cancelled=true;this.lease=null;
    this.chain=this.chain.then(function(){
      if(!lease.owned||!self.host||typeof self.host.WindowUnfullscreen!=='function')return;
      function restore(){
        try{self.host.WindowUnfullscreen();}catch(_){return Promise.resolve(null);}
        return self.waitFor(false,16);
      }
      return self.read().then(function(state){
        if(state===false)return;
        // A fast escape may arrive during the macOS transition. Retry once
        // after the host has settled if the first restore was ignored.
        return restore().then(function(after){if(after===true)return restore();});
      });
    });
    return this.chain;
  };
  return {layout:layout,PlaybackWindow:PlaybackWindow};
}));
