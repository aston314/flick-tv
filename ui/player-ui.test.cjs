const test = require('node:test');
const assert = require('node:assert/strict');
const Model = require('./player-model.js');

global.window = { FlickPlayerModel: Model };
global.document = {};
require('./player.js');
const Player = window.FlickPlayer;

test('icon controls retain accessible names and do not render text labels at rest', () => {
  const html = Player.prototype.button.call({}, 'player-toggle', '暂停', 'toggle');
  assert.match(html, /aria-label="暂停"/);
  assert.match(html, /<svg viewBox=/);
  assert.match(html, /player-control-hint/);
});

test('the explicit playback focus route connects the timeline and control row', () => {
  let focused = '';
  const make = id => ({ disabled: false, offsetWidth: 1, offsetHeight: 1, getAttribute: () => id });
  const rewind = make('player-rewind'), toggle = make('player-toggle'), forward = make('player-forward');
  const seek = make('player-seek'), close = make('player-close');
  const controls = { contains: node => [rewind, toggle, forward].includes(node), querySelectorAll: () => [rewind, toggle, forward] };
  const root = { querySelector: selector => ({ '.player-seek': seek, '.player-controls': controls, '[data-focus="player-close"]': close, '.player-error': null })[selector] };
  const player = { root, menu: '', options: { focus: id => { focused = id; return true; } } };
  Player.prototype.moveFocus.call(player, toggle, 'right');
  assert.equal(focused, 'player-forward');
  Player.prototype.moveFocus.call(player, forward, 'up');
  assert.equal(focused, 'player-seek');
  Player.prototype.moveFocus.call(player, seek, 'down');
  assert.equal(focused, 'player-toggle');
});

test('PGS selection requests native image rendering and can be turned off', () => {
  const commands = [];
  const player = Object.assign(Object.create(Player.prototype), {
    subtitleTracks: [{ id: 7, image: true, language: 'eng' }],
    overlay: { clear() {}, configure() {} },
    command: (name, value) => commands.push([name, value]),
    options: { preferences: () => ({ subtitleSize: 28 }) },
    closeMenu() {}, render() {}
  });
  Player.prototype.menuAction.call(player, 'embedded-subtitle-7');
  assert.deepEqual(commands.pop(), ['subtitle', { id: 7, image: true }]);
  assert.equal(player.activeImageSubtitleId, 7);
  assert.equal(player.subtitleName, 'eng · PGS');
  Player.prototype.menuAction.call(player, 'embedded-subtitle-off');
  assert.deepEqual(commands.pop(), ['subtitle', { id: -1, image: false }]);
  assert.equal(player.activeImageSubtitleId, null);
});
