export function shiftDocument(template, catalog) {
  const data = catalog.map(({ id, title, tool, image }) => ({ id, title, tool, image }));
  return template.replace('/*CATALOG*/[]', () => JSON.stringify(data).replaceAll('<', '\\u003c'));
}
