// 把 src/ 里的几个文件拼成一个可以直接双击打开的 index.html：node build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
const read = f => readFileSync(new URL('src/' + f, import.meta.url), 'utf8').trimEnd();
const font = `@font-face{font-family:"Xq Brush";src:url(data:font/woff2;base64,${read('brush.woff2.b64')}) format("woff2");font-display:block}`;
const parts = {
  '/*FONT*/': font, '/*STYLE*/': read('style.css'), '/*ENGINE*/': read('engine.js').replace('/*NET*/', () => read('net.txt')),
  '/*APP*/': read('app.js').replace('/*GLYPHS*/{}', () => read('glyphs.json')).replace('/*SOUNDS*/{}', () => read('sounds.json'))
};
let page = read('page.html');
for (const [mark, text] of Object.entries(parts)) page = page.replace(mark, () => text);
writeFileSync(new URL('index.html', import.meta.url), page + '\n');
console.log('index.html', (page.length / 1024 | 0) + ' KB');
