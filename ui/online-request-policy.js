/* Localize static UI strings only; media data and identifiers remain untouched. */
var flickText = function (text) { return typeof window === "object" && window.FlickI18n ? window.FlickI18n.t(text) : text; };
/* Whole-lookup budgets; no retry starts another full timeout window. ES5. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FlickOnlineRequestPolicy = factory();
}(typeof window === 'object' ? window : this, function () {
  'use strict';
  function budget(group) { return group === 'regional' ? 45000 : 30000; }
  function remaining(group, started, now) { return Math.max(0, budget(group) - Math.max(0, now - started)); }
  function retry(error, attempts, elapsed, group) {
    if (!error || attempts || Number(error.attempts) >= 2 || elapsed > 5000 || budget(group) - elapsed < 5000 || Number(error.retryAfter) > 0) return false;
    if (Number(error.status) === 404 || Number(error.upstreamStatus) === 404 || error.code === 'no_resource' || error.code === 'endpoint_unavailable' || error.code === 'playback_link_unavailable') return false;
    if (error.code === 'connection' || error.code === 'timeout') return true;
    return !error.code && error.status === 502 && /^(请求超时：|连接失败：)/.test(error.message || '');
  }
  function message(error, fallback) {
    if (error && error.code === 'no_resource') return flickText('当前视频源暂无对应资源');
    if (error && (error.code === 'endpoint_unavailable' || Number(error.status) === 404 && !error.code)) return flickText('当前视频源接口不可用，请切换视频源');
    if (error && error.code === 'playback_link_unavailable') return flickText('播放链接已失效，请重新获取播放资源');
    return error && error.message || fallback || flickText('暂时无法获取播放内容');
  }
  return { budget: budget, remaining: remaining, retry: retry, message: message, slowAfter: 5000 };
}));
