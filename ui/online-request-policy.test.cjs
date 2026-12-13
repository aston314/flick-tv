const test=require('node:test'),assert=require('node:assert/strict');
const P=require('./online-request-policy.js');
test('one fast transport failure can retry within the original lookup budget',()=>{
 for(const code of ['connection','timeout']){
  assert.equal(P.retry({code},0,1000,'online'),true);
  assert.equal(P.retry({code},1,1200,'online'),false);
  assert.equal(P.retry({code},0,25000,'online'),false);
 }
 assert.equal(P.remaining('online',1000,2500),28500);
 assert.equal(P.remaining('regional',1000,2500),43500);
 assert.equal(P.remaining('online',1000,40000),0);
});
test('HTTP failures, throttling, cancellation and invalid results do not auto retry',()=>{
 for(const error of [{code:'upstream_http',status:502},{code:'upstream_http',status:502,upstreamStatus:429},{code:'cancelled'},{code:'invalid_response'},{code:'budget_exhausted'},{code:'timeout',retryAfter:5},{status:502,message:'暂无资源'}])assert.equal(P.retry(error,0,500,'online'),false);
 assert.equal(P.retry({code:'timeout',attempts:2},0,500,'online'),false);
 assert.equal(P.retry({status:502,message:'请求超时：Hexa，请重试'},0,500,'online'),true);
});
test('404 failures never retry and lookup, endpoint and playback errors keep separate copy',()=>{
 for(const error of [{code:'no_resource'},{code:'endpoint_unavailable'},{code:'playback_link_unavailable'},{status:404},{code:'timeout',upstreamStatus:404}])assert.equal(P.retry(error,0,50,'online'),false);
 assert.equal(P.message({code:'no_resource',message:'old error'}),'当前视频源暂无对应资源');
 assert.match(P.message({code:'endpoint_unavailable'}),/接口不可用/);
 assert.match(P.message({status:404,message:'404 page not found'}),/接口不可用/);
 assert.match(P.message({code:'playback_link_unavailable'}),/播放链接已失效/);
 assert.equal(P.message({code:'timeout',message:'请求超时'}),'请求超时');
});
