// Evaluate a saved acceptance expression in the debug APK's WebView.
// First forward the device's webview_devtools_remote socket to a local port.
import { readFile } from 'node:fs/promises';
const [endpoint, sourceFile] = process.argv.slice(2);
if (!endpoint || !sourceFile) throw new Error('usage: node scripts/device-eval.mjs http://127.0.0.1:FORWARDED_PORT expression.js');
const pages = await (await fetch(new URL('/json/list', endpoint))).json();
const matches = pages.filter(p => p.type === 'page' && /^http:\/\/127\.0\.0\.1:/.test(p.url));
const page = matches.find(p => { try { return JSON.parse(p.description).visible; } catch { return false; } }) || matches[0];
if (!page) throw new Error('Flick TV WebView is not ready');
const url = new URL(page.webSocketDebuggerUrl);
url.host = new URL(endpoint).host;
const socket = new WebSocket(url);
await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, {once:true}); socket.addEventListener('error', reject, {once:true}); });
const response = new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('device evaluation timed out')), 30000);
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.id !== 1) return;
    clearTimeout(timer);
    if (message.error || message.result.exceptionDetails) reject(new Error(JSON.stringify(message.error || message.result.exceptionDetails)));
    else resolve(message.result.result.value);
  });
});
socket.send(JSON.stringify({ id:1, method:'Runtime.evaluate', params:{ expression:await readFile(sourceFile,'utf8'), awaitPromise:true, returnByValue:true, userGesture:true } }));
try { console.log(JSON.stringify(await response,null,2)); } finally { socket.close(); }
