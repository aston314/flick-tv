/* Localize static UI strings only; media data and identifiers remain untouched. */
var flickText = function (text) { return typeof window === "object" && window.FlickI18n ? window.FlickI18n.t(text) : text; };
/* Durable history writes and single-flight transfer polling; ES5 for TV WebView. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlickReliability = api;
}(typeof window === 'object' ? window : this, function () {
  'use strict';
  var HISTORY_LIMIT = 64, STORAGE_LIMIT = 512 * 1024, MAX_SEQUENCE = 9007199254740991;
  var HISTORY_KEY = 'flick-pending-history-v1';
  function copy(value) { return JSON.parse(JSON.stringify(value)); }
  function validWriter(value) { return typeof value === 'string' && /^[0-9a-f]{32}$/.test(value); }
  function validSequence(value) { return typeof value === 'number' && value > 0 && value <= MAX_SEQUENCE && Math.floor(value) === value; }
  function newWriter() {
    var value = '';
    for (var i = 0; i < 32; i++) value += Math.floor(Math.random() * 16).toString(16);
    return value;
  }
  function historyStorage(win) {
    return {
      read: function () {
        var bridge = win.FlickTVApp;
        if (bridge && bridge.getPendingHistory && bridge.setPendingHistory) return bridge.getPendingHistory();
        return win.localStorage.getItem(HISTORY_KEY) || '';
      },
      write: function (value) {
        var bridge = win.FlickTVApp;
        if (bridge && bridge.getPendingHistory && bridge.setPendingHistory) return bridge.setPendingHistory(value) === true;
        win.localStorage.setItem(HISTORY_KEY, value);
        return true;
      }
    };
  }
  function deletedMatcher(ids, torrents) {
    ids = ids || []; torrents = torrents || [];
    var exact = Object.create(null), tasks = Object.create(null);
    ids.forEach(function (id) { exact[id] = true; });
    torrents.forEach(function (id) { tasks[id] = true; });
    return function (id) {
      return !!(exact[id] || tasks[id] || tasks[String(id).split(':')[0]]);
    };
  }
  function HistoryJournal(options) {
    this.options = options;
    this.items = Object.create(null);
    this.sequence = 0; this.writer = ''; this.active = null; this.paused = false;
    this.loaded = false; this.storageError = false; this.retryTimer = null;
  }
  HistoryJournal.prototype.now = function () { return this.options.now ? this.options.now() : Date.now(); };
  HistoryJournal.prototype.warn = function (message) { if (this.options.warn) this.options.warn(message); };
  HistoryJournal.prototype.load = function () {
    if (this.loaded) return;
    this.loaded = true;
    try {
      var raw = this.options.storage.read();
      if (raw == null || raw.length > STORAGE_LIMIT) throw new Error('history storage unavailable');
      if (raw) {
        var saved = JSON.parse(raw);
        if (!validWriter(saved.writer) || !validSequence(saved.sequence) || !Array.isArray(saved.entries) || saved.entries.length > HISTORY_LIMIT) throw new Error('invalid history journal');
        this.writer = saved.writer; this.sequence = saved.sequence;
        var self = this;
        saved.entries.forEach(function (entry) {
          if (!entry || typeof entry.id !== 'string' || !entry.id || entry.clientWriter !== self.writer || !validSequence(entry.clientSequence) || entry.clientSequence > self.sequence) throw new Error('invalid history entry');
          self.items[entry.id] = { payload: entry, failures: 0, due: 0, restored: true };
        });
      } else {
        this.writer = newWriter();
        this.sequence = Math.max(1, Math.floor(this.now() * 1024));
        if (!this.persist()) throw new Error('history storage unavailable');
      }
    } catch (_) {
      // Never overwrite an unread journal. Volatile writes still reach the core.
      this.items = Object.create(null); this.writer = newWriter();
      this.sequence = Math.max(1, Math.floor(this.now() * 1024));
      this.unreadable = true;
      this.storageWarning();
    }
  };
  HistoryJournal.prototype.storageWarning = function () {
    if (!this.storageError) this.warn(flickText('播放进度待保存记录无法持久保存，请勿立即退出'));
    this.storageError = true;
  };
  HistoryJournal.prototype.persist = function () {
    if (this.unreadable) return false;
    try {
      var self = this, entries = Object.keys(this.items).map(function (id) { return self.items[id].payload; });
      var value = JSON.stringify({ writer: this.writer, sequence: this.sequence, entries: entries });
      if (value.length > STORAGE_LIMIT || !this.options.storage.write(value)) throw new Error('history storage write failed');
      this.storageError = false;
      return true;
    } catch (_) {
      this.storageWarning();
      return false;
    }
  };
  HistoryJournal.prototype.next = function () {
    this.sequence = Math.max(this.sequence + 1, Math.floor(this.now() * 1024));
    return this.sequence;
  };
  HistoryJournal.prototype.enqueue = function (entry) {
    this.load();
    if (!entry || typeof entry.id !== 'string' || !entry.id) return false;
    var payload = copy(entry), id = payload.id, previous = this.items[id];
    // Never evict an unconfirmed entry just to fit the queue.
    if (!previous && Object.keys(this.items).length >= HISTORY_LIMIT) {
      this.warn(flickText('待保存的观看记录过多，请等待自动重试后再播放其他视频'));
      this.drain();
      return false;
    }
    payload.clientWriter = this.writer; payload.clientSequence = this.next();
    if (JSON.stringify(payload).length > 8192 || !validSequence(payload.clientSequence)) {
      this.warn(flickText('当前播放进度过大，未能保存'));
      return false;
    }
    this.items[id] = { payload: payload, failures: previous && isFinite(previous.due) ? previous.failures : 0, due: previous && isFinite(previous.due) ? previous.due : 0 };
    this.persist();
    this.drain();
    return true;
  };
  HistoryJournal.prototype.applyPending = function (library) {
    var self = this;
    (library || []).forEach(function (item) {
      var pending = self.items[item.id];
      if (!pending || pending.restored || (self.deleting && self.deleting(item.id))) return;
      var p = pending.payload;
      item.position = p.position; item.duration = p.duration; item.completed = p.completed;
      item.progress = p.duration > 0 ? p.position / p.duration : 0;
      if(p.clientSequence)item.updatedAt=Math.max(Number(item.updatedAt)||0,p.clientSequence/1024/1000);
      if (p.playbackSource) item.playbackSource = p.playbackSource;
    });
  };
  HistoryJournal.prototype.pending = function () { return Object.keys(this.items).length > 0; };
  HistoryJournal.prototype.drain = function () {
    var self = this;
    this.load();
    if (this.active || this.paused) return;
    if (this.retryTimer != null) { this.options.clearTimer(this.retryTimer); this.retryTimer = null; }
    var keys = Object.keys(this.items);
    if (!keys.length) { this.reconcile(); return; }
    var now = this.now(), selected = null, soonest = Infinity;
    keys.forEach(function (key) {
      var row = self.items[key];
      if (row.due <= now && (!selected || row.payload.clientSequence < selected.payload.clientSequence)) selected = row;
      if (row.due < soonest) soonest = row.due;
    });
    if (!selected) {
      this.reconcile();
      if (isFinite(soonest) && (!this.options.visible || this.options.visible())) this.retryTimer = this.options.setTimer(function () { self.retryTimer = null; self.drain(); }, Math.max(0, soonest - now));
      return;
    }
    var sent = selected.payload, token = {};
    this.active = token;
    this.options.request('/api/history', 'PUT', sent, function (error, response) {
      if (self.active !== token) return;
      self.active = null;
      var current = self.items[sent.id];
      var fenced = error && error.status === 409 && error.code === 'history_fenced';
      // A newer sequence from this same writer acknowledges that the sent write was superseded.
      if (!error && (!response || response.id !== sent.id || response.clientWriter !== sent.clientWriter || !validSequence(response.clientSequence) || response.clientSequence < sent.clientSequence)) error = new Error('history write not confirmed');
      if ((!error || fenced) && current && current.payload.clientSequence === sent.clientSequence) {
        if (current.restored) self.reconcileNeeded = true;
        delete self.items[sent.id];
        self.persist();
      } else if (error && !fenced && current) {
        // A newer snapshot of the same item inherits the failed transport's backoff.
        current.failures = Math.min(7, current.failures + 1);
        var permanent = error.status === 400 || error.status === 403 || error.status === 413;
        current.due = permanent ? Infinity : self.now() + Math.min(60000, 1000 * Math.pow(2, current.failures - 1));
        if (current.failures === 1) self.warn(permanent ? flickText('播放进度暂未保存，待下次进度更新后重试') : flickText('播放进度暂未保存，将自动重试'));
      }
      if (!error && self.options.confirm) self.options.confirm(response);
      self.drain();
      if (!self.active && !self.paused && !self.pending() && self.options.idle) self.options.idle();
    });
  };
  HistoryJournal.prototype.reconcile = function () {
    if (!this.reconcileNeeded) return;
    this.reconcileNeeded = false;
    if (this.options.reconcile) this.options.reconcile();
  };
  HistoryJournal.prototype.tick = function () {
    if (!this.active && this.retryTimer == null && this.pending()) this.drain();
  };
  HistoryJournal.prototype.defer = function () {
    if (this.retryTimer != null) { this.options.clearTimer(this.retryTimer); this.retryTimer = null; }
  };
  // Deletion is ordered against stale HTTP writes by a durable writer cutoff.
  // Keep targets on their pre-delete sequence until success; if the response
  // is lost, the server fence safely discards their old replay after restart.
  HistoryJournal.prototype.beforeDelete = function (matches) {
    this.load();
    if (this.paused || this.unreadable) return null;
    var before = this.items, cutoff = this.sequence, next = Object.create(null), self = this;
    Object.keys(before).forEach(function (id) {
      var row = before[id];
      if (matches(id)) { next[id] = row; return; }
      var payload = copy(row.payload);
      payload.clientSequence = self.next();
      next[id] = { payload: payload, failures: row.failures, due: row.due, restored: row.restored };
    });
    this.items = next;
    if (!this.persist()) { this.items = before; return null; }
    this.paused = true; this.deleting = matches; this.defer();
    return { historyWriter: this.writer, historyCutoff: cutoff };
  };
  HistoryJournal.prototype.afterDelete = function (error) {
    var matches = this.deleting, self = this;
    if (!matches) return;
    if (!error) Object.keys(this.items).forEach(function (id) { if (matches(id)) delete self.items[id]; });
    this.persist();
    this.deleting = null; this.paused = false;
    this.drain();
  };

  function TransferPoll(options) {
    this.options = options; this.active = null; this.due = 0; this.failures = 0;
  }
  TransferPoll.prototype.now = function () { return this.options.now ? this.options.now() : Date.now(); };
  TransferPoll.prototype.refresh = function (done, explicit) {
    var self = this;
    if (this.active) {
      if (done) this.active.waiters.push(done);
      if (explicit) this.active.explicit = true;
      return;
    }
    var token = { waiters: done ? [done] : [], explicit: !!explicit, handle: null, context: this.options.context ? this.options.context() : null };
    this.active = token;
    token.handle = this.options.request('/api/transfers', 'GET', null, function (error, response) {
      if (self.active !== token) return;
      self.active = null;
      if (!error && (!response || !Array.isArray(response.items))) error = new Error(flickText('无效的种子任务响应'));
      if (error) {
        self.failures = Math.min(5, self.failures + 1);
        self.due = self.now() + Math.min(30000, 3000 * Math.pow(2, self.failures));
        if (self.failures === 1 && !token.waiters.length && self.options.error) self.options.error(error);
      } else {
        self.failures = 0; self.due = self.now() + 3000;
        self.options.update(response, token.context);
      }
      token.waiters.forEach(function (waiter) { waiter(error, response); });
    });
  };
  TransferPoll.prototype.invalidate = function () {
    var token = this.active;
    this.active = null; this.due = 0; this.failures = 0;
    if (!token) return;
    if (token.handle && token.handle.abort) token.handle.abort();
    var error = new Error(flickText('请求已取消')); error.code = 'cancelled';
    token.waiters.forEach(function (waiter) { waiter(error); });
  };
  TransferPoll.prototype.tick = function (needed) {
    if (!needed) {
      if (this.active && !this.active.explicit) this.invalidate();
      return;
    }
    if (!this.active && this.now() >= this.due) this.refresh(null, false);
  };

  return { HistoryJournal: HistoryJournal, TransferPoll: TransferPoll, historyStorage: historyStorage, deletedMatcher: deletedMatcher };
}));
