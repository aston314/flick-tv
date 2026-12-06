const test = require('node:test');
const assert = require('node:assert/strict');

const presentation = require('./media-presentation.js');

test('TMDB movie uses localized title and poster metadata', () => {
  const item = {
    title: 'The Odyssey.2026.1080p.mkv',
    subtitleContext: {
      kind: 'movie',
      tmdbId: 123,
      title: 'The Odyssey',
      displayTitle: '奥德赛',
      posterUrl: 'https://image.tmdb.org/t/p/w342/poster.jpg'
    }
  };
  assert.equal(presentation.displayTitle(item), '奥德赛');
  assert.equal(presentation.poster(item), 'https://image.tmdb.org/t/p/w342/poster.jpg');
});

test('TMDB episode keeps series grouping and season episode label', () => {
  const item = {
    title: 'Lanterns.S01E02.1080p.mkv',
    subtitleContext: {
      kind: 'tv',
      tmdbId: 999,
      title: 'Lanterns',
      displayTitle: '灯塔',
      season: 1,
      episode: 2,
      episodeName: '第二集'
    }
  };
  assert.equal(presentation.groupKey(item), 'tmdb-tv-999');
  assert.equal(presentation.groupTitle(item), '灯塔');
  assert.equal(presentation.displayTitle(item), '灯塔 · 第 1 季 · 第 2 集 · 第二集');
  item.subtitleContext.episodeName = '第 2 集';
  assert.equal(presentation.displayTitle(item), '灯塔 · 第 1 季 · 第 2 集');
  item.subtitleContext.episodeName = 'S01E02';
  assert.equal(presentation.displayTitle(item), '灯塔 · 第 1 季 · 第 2 集');
});
