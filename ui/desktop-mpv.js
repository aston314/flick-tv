/* Localize static UI strings only; media data and identifiers remain untouched. */
var flickText = function (text) { return typeof window === "object" && window.FlickI18n ? window.FlickI18n.t(text) : text; };
/* Desktop-only native torrent adapter. Wails calls are serialized across
   sessions; HTML online playback never touches this bridge. */
(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.FlickDesktopMPV=api;
}(typeof window==='object'?window:this,function(){
  'use strict';
  function useNative(desktop,item,androidBridge){
    return desktop ? !!(item&&item.torrentId) : !!(androidBridge&&androidBridge.openSourceSession);
  }
  function Coordinator(host,emit,release){
    this.host=host;this.emit=emit;this.release=release;
    this.tail=Promise.resolve();
  }
  Coordinator.prototype.enqueue=function(task,onError){
    this.tail=this.tail.then(task).catch(function(error){if(onError)onError(error);});
    return this.tail;
  };
  Coordinator.prototype.bridge=function(session){
    var self=this,opened=false,id=String(session),host=this.host;
    function fail(error){self.emit('failed',flickText('桌面种子播放失败：')+String(error&&flickText(error.message)||error||flickText('libmpv 不可用')),id);}
    function commandError(){self.emit('command-error',flickText('播放器操作未完成，请重试'),id);}
    function close(releaseHash){
      self.enqueue(function(){
        if(opened&&host&&host.DesktopMPVClose)return host.DesktopMPVClose(id,releaseHash||'');
        if(releaseHash&&self.release)self.release(releaseHash);
      },commandError);
    }
    return {
      openSourceSession:function(source,title,sessionID,at){
        self.enqueue(function(){
          if(!host||typeof host.DesktopMPVOpen!=='function')throw Error(flickText('当前安装包缺少桌面 libmpv'));
          return Promise.resolve(host.DesktopMPVOpen(source,id,at)).then(function(){opened=true;});
        },fail);
      },
      playerCommand:function(name,value){
        self.enqueue(function(){if(opened&&host.DesktopMPVCommand)return host.DesktopMPVCommand(id,name,value);},commandError);
      },
      toggleSource:function(){this.playerCommand('toggle','null');},
      closeSource:function(){close('');},
      closeSourceAndRelease:function(hash){close(hash);}
      // Native host surfaces follow the full Wails content rectangle.
    };
  };
  return {useNative:useNative,Coordinator:Coordinator};
}));
