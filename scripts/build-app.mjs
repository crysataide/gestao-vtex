// Empacota o build do Angular (frontend/dist/gestao-vtex) em frontend/dist/gestao-vtex.app.
// O .app é um ZIP com a pasta "gestao-vtex/" na raiz, no mesmo formato dos apps já publicados
// no Queiroz (entregas-ecommerce.app, bolepix.app, agenda.app). O nome precisa ser igual ao usado
// em FWCallApp("gestao-vtex"). Uso: npm --prefix frontend run build:app
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

const APP = 'gestao-vtex';
const dist = resolve(fileURLToPath(new URL('../frontend/dist/', import.meta.url)));
const src = join(dist, APP);
const out = join(dist, `${APP}.app`);
if (!existsSync(join(src, 'index.html'))) throw new Error(`Build não encontrado em ${src}. Rode "ng build" antes.`);

const walk = (dir) => readdirSync(dir).sort().flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? [{ p, dir: true }, ...walk(p)] : [{ p, dir: false }];
});

const dosTime = (d) => ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff;
const dosDate = (d) => (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;

const locals = [];
const central = [];
let offset = 0;
for (const e of [{ p: src, dir: true }, ...walk(src)]) {
  const name = Buffer.from(`${APP}/${relative(src, e.p).split(sep).join('/')}${e.dir && e.p !== src ? '/' : ''}`.replace(/\/\/$/, '/'), 'utf8');
  const raw = e.dir ? Buffer.alloc(0) : readFileSync(e.p);
  const data = e.dir ? raw : deflateRawSync(raw, { level: 9 });
  const method = e.dir ? 0 : 8;
  const crc = e.dir ? 0 : crc32(raw);
  const mtime = statSync(e.p).mtime;
  const head = Buffer.alloc(30);
  head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(method, 8);
  head.writeUInt16LE(dosTime(mtime), 10); head.writeUInt16LE(dosDate(mtime), 12); head.writeUInt32LE(crc >>> 0, 14);
  head.writeUInt32LE(data.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(name.length, 26);
  const cen = Buffer.alloc(46);
  cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(method, 10);
  cen.writeUInt16LE(dosTime(mtime), 12); cen.writeUInt16LE(dosDate(mtime), 14); cen.writeUInt32LE(crc >>> 0, 16);
  cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(raw.length, 24); cen.writeUInt16LE(name.length, 28);
  cen.writeUInt32LE(e.dir ? 0x10 : 0, 38); cen.writeUInt32LE(offset, 42);
  locals.push(head, name, data);
  central.push(cen, name);
  offset += head.length + name.length + data.length;
}
const cenBuf = Buffer.concat(central);
const end = Buffer.alloc(22);
const count = central.length / 2;
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10);
end.writeUInt32LE(cenBuf.length, 12); end.writeUInt32LE(offset, 16);
writeFileSync(out, Buffer.concat([...locals, cenBuf, end]));
console.log(`${out} gerado: ${count} entradas, ${(statSync(out).size / 1024).toFixed(0)} KB.`);
