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
        lease.originalFullscreen=previous;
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
      if(lease.miniGeometry)return self.restoreMini(lease,false);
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
  // Keep the same native window and player surface: mini playback is only a
  // window-state change, never a second player or a new playback request.
  var miniMethods=['WindowIsFullscreen','WindowGetSize','WindowGetPosition','WindowSetSize','WindowSetPosition','WindowSetMinSize',
    'WindowSetAlwaysOnTop','WindowIsMaximised','WindowMaximise','WindowUnmaximise','WindowFullscreen','WindowUnfullscreen'];
  function supportsMini(host){return !!host&&miniMethods.every(function(name){return typeof host[name]==='function';});}
  function miniSize(aspect){
    aspect=Number(aspect);if(!isFinite(aspect)||aspect<=0)aspect=16/9;
    var w=Math.round(Math.max(360,Math.min(560,360*aspect))),h=Math.round(w/aspect);
    if(h>520){h=520;w=Math.max(300,Math.round(h*aspect));}
    return {w:w,h:Math.max(200,h)};
  }
  function bounded(promise){
    return new Promise(function(resolve,reject){
      var timer=setTimeout(function(){reject(Error('window timeout'));},1800);
      Promise.resolve(promise).then(function(value){clearTimeout(timer);resolve(value);},function(error){clearTimeout(timer);reject(error);});
    });
  }
  PlaybackWindow.prototype.miniActive=function(){return !!(this.lease&&this.lease.miniGeometry);};
  PlaybackWindow.prototype.setMini=function(enabled,aspect){
    var self=this,lease=this.lease,host=this.host;
    if(!lease||!supportsMini(host))return Promise.resolve(false);
    var task=this.chain.then(function(){
      if(lease.cancelled)return false;
      if(!enabled)return lease.miniGeometry?self.restoreMini(lease,true):true;
      if(lease.miniGeometry)return true;
      var state=null,maximised=false;
      // Wait until the operating system has really left fullscreen before
      // reading normal geometry (macOS Spaces transitions are asynchronous).
      return self.read().then(function(value){
        state=value;
        if(state===null||lease.originalFullscreen==null)throw Error('unknown window state');
        if(state){host.WindowUnfullscreen();return self.waitFor(false,20).then(function(after){if(after!==false)throw Error('fullscreen transition');});}
      }).then(function(){
        return bounded(host.WindowIsMaximised());
      }).then(function(value){
        maximised=value===true;
        if(maximised){host.WindowUnmaximise();return self.sleep(180);}
      }).then(function(){
        return Promise.all([bounded(host.WindowGetSize()),bounded(host.WindowGetPosition())]);
      }).then(function(geometry){
        var size=geometry[0],pos=geometry[1];
        if(!size||!pos||!(size.w>0&&size.h>0)||!isFinite(pos.x)||!isFinite(pos.y))throw Error('invalid geometry');
        lease.miniGeometry={w:size.w,h:size.h,x:pos.x,y:pos.y,maximised:maximised};
        if(lease.cancelled)return false; // exit owns the captured geometry
        var mini=miniSize(aspect);
        host.WindowSetMinSize(300,200);
        host.WindowSetSize(mini.w,mini.h);
        host.WindowSetPosition(pos.x+Math.max(0,size.w-mini.w-24),pos.y+Math.max(0,Math.min(24,size.h-mini.h)));
        host.WindowSetAlwaysOnTop(true);
        return self.waitMiniSize(mini,6).then(function(ready){
          if(!ready)throw Error('mini size not applied');
          return !lease.cancelled;
        });
      }).catch(function(){
        if(lease.miniGeometry)return self.restoreMini(lease,!lease.cancelled).then(function(){return false;});
        try{
          if(maximised)host.WindowMaximise();
          if(state===true&&!lease.cancelled){host.WindowFullscreen();return self.waitFor(true,20).then(function(){return false;});}
          if(lease.cancelled&&lease.originalFullscreen){host.WindowFullscreen();return self.waitFor(true,20).then(function(){return false;});}
        }catch(_){}
        return false;
      });
    });
    this.chain=task.then(function(){},function(){});
    return task;
  };
  PlaybackWindow.prototype.waitMiniSize=function(wanted,remaining){
    var self=this;
    return bounded(this.host.WindowGetSize()).then(function(size){
      if(size&&Math.abs(size.w-wanted.w)<=32&&Math.abs(size.h-wanted.h)<=32)return true;
      if(remaining<=0)return false;
      return self.sleep(150).then(function(){return self.waitMiniSize(wanted,remaining-1);});
    });
  };
  PlaybackWindow.prototype.restoreMini=function(lease,playback){
    var self=this,host=this.host,g=lease.miniGeometry;
    if(!g)return Promise.resolve(true);
    // Never leave a browsing window small/always-on-top after playback ends.
    try{
      host.WindowSetAlwaysOnTop(false);
      host.WindowSetMinSize(800,450);
      host.WindowSetSize(g.w,g.h);
      host.WindowSetPosition(g.x,g.y);
      if(g.maximised)host.WindowMaximise();
    }catch(_){return Promise.resolve(false);}
    lease.miniGeometry=null;
    return this.sleep(180).then(function(){
      if(!playback&&!lease.originalFullscreen)return true;
      try{host.WindowFullscreen();return self.waitFor(true,20).then(function(state){return state===true;});}
      catch(_){return false;}
    });
  };
  return {layout:layout,PlaybackWindow:PlaybackWindow,supportsMini:supportsMini,miniSize:miniSize};
}));
