import { readFile, writeFile } from 'node:fs/promises';
import { catalog } from './src/components/muye/catalog.mjs';
import { shiftDocument } from './src/pages/shift-document.mjs';

const local = path => new URL(path, import.meta.url);
const template = await readFile(local('./src/pages/shift.html'), 'utf8');
const offline = await Promise.all(catalog.map(async spec => {
  const photo = await readFile(local('./public' + spec.image));
  return { ...spec, image: 'data:image/webp;base64,' + photo.toString('base64') };
}));
await writeFile(local('../docs/生产执行-岗位演练.html'), shiftDocument(template, offline));
