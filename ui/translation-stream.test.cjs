const test=require('node:test'),assert=require('node:assert/strict');
const {request}=require('./translation-stream.js');
function setup(){const outputs=[],done=[];const xhr={responseText:'',status:200,readyState:3,open(){},setRequestHeader(){},send(){},getResponseHeader(){return null;},abort(){this.aborted=true;}};request('/api/subtitles/translate',{},c=>outputs.push(c),(e,r)=>done.push({e,r}),()=>xhr);return{xhr,outputs,done,append(s){xhr.responseText+=s;xhr.onprogress();xhr.onreadystatechange();}};}
const line=x=>JSON.stringify(x)+'\n';

test('incremental XHR handles every character boundary and multiline Unicode captions before onload',()=>{
 const text=line({type:'start'})+line({type:'cue',cue:{id:'a',text:'第一行\n第二行 😀'}})+line({type:'cue',cue:{id:'b',text:'下一句'}})+line({type:'done'});
 for(let split=1;split<text.length;split++){
  const s=setup();s.append(text.slice(0,split));s.append(text.slice(split));
  assert.equal(s.outputs.length,2);assert.equal(s.done.length,0,'no onload needed for cue display');
  s.xhr.onload();assert.equal(s.done.length,1);assert.equal(s.done[0].e,null);assert.equal(s.done[0].r.cues[0].text,'第一行\n第二行 😀');
 }
});

test('disconnect retains closed cue delivery but never turns a partial tail or missing done into success',()=>{
 const s=setup();s.append(line({type:'cue',cue:{id:'a',text:'完整'}})+'{"type":"cue","cue":');
 assert.equal(s.outputs.length,1);s.xhr.onload();assert.ok(s.done[0].e);assert.equal(s.outputs.length,1);
 const stopped=setup();stopped.append(line({type:'cue',cue:{id:'a',text:'完整'}}));stopped.xhr.onerror();assert.ok(stopped.done[0].e);
});

test('streamed 429 and ordinary HTTP 429 share retry metadata; abort is classified and rejects late cues',()=>{
 const s=setup();s.append(line({type:'error',status:429,code:'rate_limited',retryAfter:15,error:'服务繁忙'}));assert.equal(s.done[0].e.retryAfter,15);assert.equal(s.done[0].e.status,429);
 const h=setup();h.xhr.status=429;h.xhr.responseText=JSON.stringify({error:'busy',code:'rate_limited',retryAfter:30});h.xhr.onload();assert.equal(h.done[0].e.retryAfter,30);
 let delivered=0,finished=[];const x={status:200,responseText:'',readyState:3,open(){},setRequestHeader(){},send(){},abort(){}};
 const r=request('/',{},()=>delivered++,(e)=>finished.push(e),()=>x);r.abort();x.responseText=line({type:'cue',cue:{id:'a',text:'late'}});x.onprogress();x.onload();assert.equal(delivered,0);assert.equal(finished.length,1);assert.equal(finished[0].name,'AbortError');assert.equal(finished[0].code,'aborted');
});

test('duplicate IDs, malformed events and oversized responses fail once without injecting content',()=>{
 for(const payload of [line({type:'cue',cue:{id:'a',text:'一'}})+line({type:'cue',cue:{id:'a',text:'重复'}}),'wrong\n','x'.repeat(512*1024+1)]){
  const s=setup();s.append(payload);assert.equal(s.done.length,1);assert.ok(s.done[0].e);s.xhr.onerror();assert.equal(s.done.length,1);
 }
});
