/* Whole-lookup budgets; no retry starts another full timeout window. ES5. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FlickOnlineRequestPolicy = factory();
}(typeof window === 'object' ? window : this, function () {
  'use strict';
  function budget(group) { return group === 'regional' ? 45000 : 30000; }
  function remaining(group, started, now) { return Math.max(0, budget(group) - Math.max(0, now - started)); }
  function retry(error, attempts, elapsed, group) {
    if (!error || attempts || elapsed > 5000 || budget(group) - elapsed < 5000 || Number(error.retryAfter) > 0) return false;
    if (error.code === 'connection' || error.code === 'timeout') return true;
    return !error.code && error.status === 502 && /^(请求超时：|连接失败：)/.test(error.message || '');
  }
  return { budget: budget, remaining: remaining, retry: retry, slowAfter: 5000 };
}));
