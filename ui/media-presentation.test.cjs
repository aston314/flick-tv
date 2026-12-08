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

test('continue-watching art uses a w300 horizontal TMDB backdrop before portrait artwork', () => {
  const item = {
    posterUrl: '/api/posters?id=movie:0',
    subtitleContext: {
      kind: 'movie',
      tmdbId: 123,
      posterUrl: 'https://image.tmdb.org/t/p/w342/poster.jpg',
      backdropThumbnailUrl: 'https://image.tmdb.org/t/p/w780/backdrop.jpg'
    }
  };
  assert.equal(presentation.poster(item), 'https://image.tmdb.org/t/p/w300/backdrop.jpg');
  delete item.subtitleContext.backdropThumbnailUrl;
  assert.equal(presentation.poster(item), '/api/posters?id=movie:0');
  delete item.posterUrl;
  assert.equal(presentation.poster(item), 'https://image.tmdb.org/t/p/w342/poster.jpg');
});

test('recently watched and all-media cards prefer portrait poster artwork', () => {
  const item = {
    posterUrl: 'https://image.tmdb.org/t/p/w342/poster.jpg',
    backdropThumbnailUrl: 'https://image.tmdb.org/t/p/w780/backdrop.jpg',
    subtitleContext: { posterUrl: 'https://image.tmdb.org/t/p/w342/context-poster.jpg' }
  };
  assert.equal(presentation.portraitPoster(item), 'https://image.tmdb.org/t/p/w342/poster.jpg');
  delete item.posterUrl;
  assert.equal(presentation.portraitPoster(item), 'https://image.tmdb.org/t/p/w342/context-poster.jpg');
});

test('playback preparation prefers the TMDB poster and requests a moderate image size', () => {
  const item = {
    posterUrl: '/api/posters?id=movie:0',
    subtitleContext: {
      posterUrl: 'https://image.tmdb.org/t/p/w342/poster.jpg'
    }
  };
  assert.equal(presentation.preparationPoster(item), 'https://image.tmdb.org/t/p/w500/poster.jpg');
});

test('playback preparation keeps non-TMDB poster URLs and upgrades TMDB sizes', () => {
  assert.equal(
    presentation.preparationPoster({ posterUrl: '/api/posters?id=movie:0' }),
    '/api/posters?id=movie:0'
  );
  assert.equal(
    presentation.preparationPoster({ subtitleContext: { posterUrl: 'https://image.tmdb.org/t/p/w780/poster.jpg' } }),
    'https://image.tmdb.org/t/p/w500/poster.jpg'
  );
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
