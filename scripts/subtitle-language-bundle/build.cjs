const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const esbuild = require('esbuild');
const babel = require('@babel/core');
const acorn = require('acorn');
const output = path.resolve(__dirname, '../../ui/vendor/franc');
const source = esbuild.buildSync({
  stdin: {contents: "export {franc, francAll} from 'franc-min';", resolveDir: __dirname},
  bundle: true, format: 'iife', globalName: 'FlickFrancBundle', write: false,
  platform: 'browser', target: 'es2015', minify: false
}).outputFiles[0].text;
// franc only uses includes for array membership; keep the bundle compatible
// with WebViews without Array.prototype.includes without changing globals.
const lowered = source.replace(/only\.includes\(language\)/g, 'only.indexOf(language) !== -1')
  .replace(/!ignore\.includes\(language\)/g, 'ignore.indexOf(language) === -1');
const {code} = babel.transformSync(lowered, {
  configFile: false, babelrc: false, comments: false, compact: true,
  assumptions: {iterableIsArray: true},
  presets: [[require.resolve('@babel/preset-env'), {targets: {chrome: '44'}, modules: false}]]
});
const bundle = '/* franc-min 6.1.0, MIT; bundled offline for legacy WebView. See README.md and LICENSE.txt. */\n' +
  '(function(){' + code + '\nif(typeof module==="object"&&module.exports)module.exports=FlickFrancBundle;else window.FlickFranc=FlickFrancBundle;}());\n';
acorn.parse(bundle, {ecmaVersion: 5});
fs.mkdirSync(output, {recursive: true});
fs.writeFileSync(path.join(output, 'franc.js'), bundle);
const packages = ['franc-min', 'trigram-utils', 'n-gram', 'collapse-white-space'];
fs.writeFileSync(path.join(output, 'LICENSE.txt'), packages.map(name => {
  // franc-min's npm archive omits the MIT license; retain the pinned tag's copy.
  if (name === 'franc-min') return name + '\n\n' + fs.readFileSync(path.join(__dirname, 'franc-min-LICENSE.txt'), 'utf8');
  const dir = path.join(__dirname, 'node_modules', name);
  const file = fs.readdirSync(dir).find(name => /^license/i.test(name));
  return name + '\n\n' + fs.readFileSync(path.join(dir, file), 'utf8');
}).join('\n\n----------\n\n'));
console.log('ES5 franc bundle:', Buffer.byteLength(bundle), 'bytes, SHA256', crypto.createHash('sha256').update(bundle).digest('hex'));
