(function () {
  'use strict';
  var complete = false;
  var failed = false;
  var host = window.FlickTVApp && typeof window.FlickTVApp.startupState === 'function' ? window.FlickTVApp : null;
  if (host) document.documentElement.classList.add('native-startup');
  function notify(state, message) { if (host) host.startupState(state, message || ''); }
  window.FlickStartup = {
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
    if (event.error || (event.target && event.target.tagName === 'SCRIPT')) window.FlickStartup.fail('界面加载失败，请重试');
  }, true);
}());
