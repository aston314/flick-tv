/* Incremental XHR transport: no Fetch/ReadableStream dependency on TV WebView. */
(function(root,factory){
 if(typeof module==='object'&&module.exports)module.exports=factory();
 else root.FlickTranslationStream=factory();
}(typeof window==='object'?window:this,function(){
 'use strict';
 function request(path,payload,onCue,done,makeXHR){
  var xhr=makeXHR?makeXHR():new XMLHttpRequest(),cursor=0,tail='',finished=false,ended=false,seen={},values=[];
  function finish(error,value){if(finished)return;finished=true;done(error,value);}
  function fail(message){var e=new Error(message);finish(e);xhr.abort();}
  function consume(){
   if(finished||xhr.status<200||xhr.status>=300)return;
   var chunk=xhr.responseText.slice(cursor);cursor=xhr.responseText.length;
   if(cursor>512*1024){fail('字幕翻译响应过大');return;}
   tail+=chunk;
   var index;
   while(!finished&&(index=tail.indexOf('\n'))>=0){
    var line=tail.slice(0,index);tail=tail.slice(index+1);if(!line.trim())continue;
    var event;try{event=JSON.parse(line);}catch(_){fail('字幕翻译响应不完整');return;}
    if(ended){fail('字幕翻译结束标记异常');return;}
    if(event.type==='start')continue;
    if(event.type==='cue'){
     var c=event.cue;
     if(!c||typeof c.id!=='string'||typeof c.text!=='string'||!c.text.trim()||seen['$'+c.id]){fail('字幕译文编号异常');return;}
     seen['$'+c.id]=true;values.push(c);if(onCue)onCue(c);
    }else if(event.type==='done'){ended=true;}
    else if(event.type==='error'){
     var error=new Error(event.error||'字幕翻译失败');error.code=event.code;error.status=event.status;error.retryAfter=Number(event.retryAfter)||0;
     finish(error);return;
    }else{fail('字幕翻译响应类型异常');return;}
   }
  }
  xhr.open('POST',path,true);xhr.timeout=75000;xhr.setRequestHeader('Content-Type','application/json');xhr.setRequestHeader('Accept','application/x-ndjson');
  xhr.onprogress=consume;
  xhr.onreadystatechange=function(){if(xhr.readyState===3)consume();};
  xhr.onload=function(){
   if(finished)return;
   if(xhr.status<200||xhr.status>=300){
    var data;try{data=JSON.parse(xhr.responseText);}catch(_){}
    var e=new Error(data&&data.error||'HTTP '+xhr.status);e.status=xhr.status;e.code=data&&data.code;e.retryAfter=Number(xhr.getResponseHeader('Retry-After')||(data&&data.retryAfter))||0;finish(e);return;
   }
   consume();if(finished)return;
   if(!ended||tail.trim()){finish(new Error('字幕翻译连接中断'));return;}
   finish(null,{cues:values});
  };
  xhr.onerror=function(){finish(new Error('字幕翻译连接失败'));};
  xhr.ontimeout=function(){finish(new Error('字幕翻译请求超时'));};
  xhr.send(JSON.stringify(payload));
  return {abort:function(){if(finished)return;finished=true;xhr.abort();}};
 }
 return {request:request};
}));
