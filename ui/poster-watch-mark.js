/* Visual marker for titles with actual playback history; never a control. */
(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.FlickPosterWatchMark=api;
}(typeof window==='object'?window:this,function(){
  'use strict';
  var glyph='<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M9 5.5v13l11-6.5z"/></svg>';
  function key(item){
    item=item||{};
    var ctx=item.subtitleContext||item,kind=ctx.kind||ctx.mediaType,id=Number(ctx.tmdbId);
    if(!kind){var legacy=/^online-(movie|tv)-\d+(?:-|$)/.exec(item.id||'');if(legacy)kind=legacy[1];}
    return (kind==='movie'||kind==='tv')&&isFinite(id)&&id>0&&id%1===0?'tmdb-'+kind+'-'+id:'';
  }
  function hasPlayback(item){
    return !!(item&&(item.started===true||Number(item.position)>0||item.completed===true));
  }
  // The watched collection is populated only by real playback; a resume
  // entry must itself prove playback, never mere download, browsing or saving.
  function index(watched,history){
    var set=Object.create(null);
    (watched||[]).forEach(function(item){var id=key(item);if(id)set[id]=true;});
    (history||[]).forEach(function(item){var id=key(item);if(id&&hasPlayback(item))set[id]=true;});
    return set;
  }
  function same(a,b){
    var keys=Object.keys(a||{}),other=Object.keys(b||{});
    return keys.length===other.length&&keys.every(function(id){return !!b[id];});
  }
  function markup(id,played){
    if(!/^tmdb-(movie|tv)-[1-9][0-9]*$/.test(id||''))return '';
    return '<span class="poster-watch-mark" data-watch-key="'+id+'" aria-hidden="true"'+(played?'':' hidden')+'>'+(played?glyph:'')+'</span>';
  }
  function paint(root,set){
    if(!root||!root.querySelectorAll)return;
    Array.prototype.forEach.call(root.querySelectorAll('[data-watch-key]'),function(node){
      var played=!!set[node.getAttribute('data-watch-key')];
      if(node.hidden===!played)return;
      node.hidden=!played;node.innerHTML=played?glyph:'';
    });
  }
  return {key:key,hasPlayback:hasPlayback,index:index,same:same,markup:markup,paint:paint};
}));
