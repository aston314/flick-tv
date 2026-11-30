const test=require('node:test');
const assert=require('node:assert/strict');
const S=require('./source-model.js');
test('movie results group by descending quality then seeders',()=>{
 const rows=[{quality:'720p',seeders:20},{quality:'2160p',seeders:1},{quality:'1080p',seeders:3},{quality:'1080p',seeders:8}];
 const groups=S.group(rows,'movie',{});assert.deepEqual(groups.map(g=>g.label),['2160p','1080p','720p']);assert.equal(groups[1].items[0].seeders,8);
});
test('episode selection retains matching season packs and filters releases',()=>{
 const rows=[{season:1,episode:2,quality:'1080p',codec:'HEVC'},{season:1,episode:3,quality:'1080p'},{season:1,episode:0,pack:true,quality:'1080p',codec:'HEVC'},{season:2,episode:2,quality:'1080p'}];
 const groups=S.group(rows,'tv',{season:'1',episode:'2',codec:'HEVC'});assert.equal(groups.length,2);assert.equal(groups[0].items[0].episode,2);assert.equal(groups[1].items[0].pack,true);
});
test('merged provider badges remain filterable and quality options are ordered',()=>{
 const rows=[{quality:'720p',provider:'YTS',providers:['YTS','1337x']},{quality:'2160p',provider:'1337x'}];
 assert.equal(S.group(rows,'movie',{provider:'1337x'}).length,2);assert.deepEqual(S.options(rows,'quality'),['2160p','720p']);
});
