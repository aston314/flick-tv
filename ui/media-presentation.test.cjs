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

test('playback preparation prefers the TMDB poster and requests a compact image size', () => {
  const item = {
    posterUrl: '/api/posters?id=movie:0',
    subtitleContext: {
      posterUrl: 'https://image.tmdb.org/t/p/w342/poster.jpg'
    }
  };
  assert.equal(presentation.preparationPoster(item), 'https://image.tmdb.org/t/p/w300/poster.jpg');
});

test('playback preparation keeps non-TMDB poster URLs and upgrades TMDB sizes', () => {
  assert.equal(
    presentation.preparationPoster({ posterUrl: '/api/posters?id=movie:0' }),
    '/api/posters?id=movie:0'
  );
  assert.equal(
    presentation.preparationPoster({ subtitleContext: { posterUrl: 'https://image.tmdb.org/t/p/w780/poster.jpg' } }),
    'https://image.tmdb.org/t/p/w300/poster.jpg'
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

test('torrent summaries use the selected file size and retain only identifiable release details', () => {
  const source = presentation.playbackSource({
    id:'a'.repeat(40)+':2',torrentId:'a'.repeat(40),
    filename:'Example.S01E03.2160p.WEB-DL.DDP5.1.H.265-NTb.mkv',sizeBytes:8.6*1073741824,
    torrentRelease:{title:'Example Season 1',sizeBytes:120*1073741824}
  });
  assert.deepEqual(source,{type:'torrent',quality:'2160p',sizeBytes:8.6*1073741824,release:'WEB-DL',group:'NTb'});
  assert.equal(presentation.sourceSummary(source),'2160p · 8.6 GB · WEB-DL · NTb');
  const pack = presentation.playbackSource({torrentId:'hash',filename:'Episode.mkv',torrentRelease:{filename:'Example.S01.1080p.BluRay.x264-GROUP',sizeBytes:99*1073741824}});
  assert.equal(pack.sizeBytes,0,'the season pack size must not be treated as the selected file size');
  assert.equal(presentation.sourceSummary(pack),'1080p · BluRay · GROUP');
});

test('legacy torrent records show only known facts without inventing release groups or quality', () => {
  for (const title of ['Spider-Man','Documentary-WEB-DL','Example.2160p.WEB-DL.mkv','Film.1080p-WEBRip','Film.1080p-Atmos','plain movie']) {
    const source=presentation.playbackSource({id:'b'.repeat(40)+':0',title});
    assert.equal(source.type,'torrent');
    assert.equal(source.group,'');
    assert.doesNotMatch(presentation.sourceSummary(source),/未知|undefined/);
  }
  assert.equal(presentation.sourceSummary(presentation.playbackSource({torrentId:'hash',title:'plain movie'})),'种子播放');
  assert.equal(presentation.playbackSource({id:'local-file',source:'file.mp4',title:'Video'}),null);
});

test('online summaries use their own remembered provider and line, without URLs or stale torrent fields', () => {
  const item={id:'online-tv-42-s1-e2',onlinePlayback:{providerName:'Hexa',lineName:'Alpha',headers:{secret:'private'}},source:'https://private.test/video?token=secret',
    playbackSource:{type:'torrent',quality:'2160p',group:'old'}};
  const source=presentation.playbackSource(item);
  assert.deepEqual(source,{type:'online',provider:'Hexa',line:'Alpha'});
  assert.equal(presentation.sourceSummary(source),'Hexa · Alpha');
  assert.doesNotMatch(JSON.stringify(source),/secret|http|old|2160/);
  delete item.onlinePlayback;item.playbackSource=source;
  assert.deepEqual(presentation.playbackSource(item),source);
  item.onlinePlayback={providerName:'佚名'};
  assert.equal(presentation.sourceSummary(presentation.playbackSource(item)),'佚名','switching providers must not retain an old line label');
  assert.equal(presentation.sourceSummary(presentation.playbackSource({id:'online-movie-42'})),'在线视频');
});

test('persisted torrent snapshots survive loss of engine metadata and newer file facts take precedence', () => {
  const saved={type:'torrent',quality:'1080p',sizeBytes:2*1073741824,release:'WEB-DL',group:'NTb'};
  assert.deepEqual(presentation.playbackSource({id:'hash:1',title:'Localized title',playbackSource:saved}),saved);
  const current=presentation.playbackSource({torrentId:'hash',filename:'Example.2160p.BluRay.x265-Other.mkv',sizeBytes:8*1073741824,playbackSource:saved});
  assert.equal(presentation.sourceSummary(current),'2160p · 8.0 GB · BluRay · Other');
});

test('episode badge uses exact positive integer seasons and episodes, not the filename or a movie',()=>{
 assert.equal(presentation.episodeInfo({subtitleContext:{kind:'tv',season:1,episode:2,episodeName:'第 2 集'}}).badge,'第1季 · 第2集');
 assert.equal(presentation.episodeInfo({series:'Legacy',season:2,episode:8}).badge,'第2季 · 第8集');
 for(const item of [{title:'S01E02'}, {subtitleContext:{kind:'movie',season:1,episode:2}}, {subtitleContext:{kind:'tv',season:1}}, {subtitleContext:{kind:'tv',season:1,episode:1.5}}, {subtitleContext:{kind:'tv',season:0,episode:1}}]) assert.equal(presentation.episodeInfo(item),null);
});

test('TMDB artwork always uses a fixed loopback path in configured modes, never persists rewritten identities',()=>{
 const src='https://image.tmdb.org/t/p/w342/Alpha_1.jpg';
 for(const mode of ['auto','direct','proxy'])assert.equal(presentation.tmdbImageURL(src,mode),'/api/catalog/artwork/w342/Alpha_1.jpg');
 for(const value of ['https://example.com/t/p/w342/a.jpg','https://image.tmdb.org.evil/t/p/w342/a.jpg','https://image.tmdb.org/t/p/w342/../a.jpg','https://image.tmdb.org/t/p/w342/a.jpg?token=abc','/fixture-poster/8.svg'])assert.equal(presentation.tmdbImageURL(value,'auto'),value);
 assert.equal(presentation.tmdbImageURL(src,undefined),src);
 assert.equal(presentation.poster({posterUrl:src}),src);
});
