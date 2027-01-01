/* Localize static UI strings only; media data and identifiers remain untouched. */
var flickText = function (text) { return typeof window === "object" && window.FlickI18n ? window.FlickI18n.t(text) : text; };
(function () {
  'use strict';
  var complete = false;
  var failed = false;
  var host = window.FlickTVApp && typeof window.FlickTVApp.startupState === 'function' ? window.FlickTVApp : null;
  if (host) document.documentElement.classList.add('native-startup');
  function notify(state, message) { if (host) host.startupState(state, message || ''); }
  window.FlickStartup = {
    // These three local GETs are independent. Keep the native cover until all
    // have succeeded; commit the snapshot only once, in the caller's old order.
    readInitial: function (request, done) {
      var jobs = [
        ['settings', '/api/settings', flickText('设置读取失败，请重试')],
        ['capabilities', '/api/capabilities', flickText('服务尚未就绪，请重试')],
        ['library', '/api/library', flickText('媒体库读取失败，请重试')]
      ], pending = jobs.length, snapshot = {}, settled = false, claimed = {};
      jobs.forEach(function (job) {
        request(job[1], 'GET', null, function (error, value) {
          if (settled || claimed[job[0]]) return;
          claimed[job[0]] = true;
          if (error || !value || typeof value !== 'object') {
            settled = true;
            done(job[2]);
            return;
          }
          snapshot[job[0]] = value;
          if (--pending === 0) {
            settled = true;
            done(null, snapshot);
          }
        });
      });
    },
    ready: function () {
      if (complete || failed) return;
      complete = true;
      document.getElementById('startup').hidden = true;
      notify('ready');
    },
    fail: function (message) {
      if (complete) return;
      failed = true;
      var startup = document.getElementById('startup');
      if (startup) {
        startup.querySelector('.startup-status').textContent = message;
        startup.classList.add('is-error');
        var retry = startup.querySelector('[data-startup-retry]');
        retry.hidden = false;
        retry.onclick = function () { window.location.reload(); };
        if (!host) retry.focus();
      }
      notify('error', message);
    }
  };
  window.addEventListener('error', function (event) {
    if (event.error || (event.target && event.target.tagName === 'SCRIPT')) window.FlickStartup.fail(flickText('界面加载失败，请重试'));
  }, true);
}());
