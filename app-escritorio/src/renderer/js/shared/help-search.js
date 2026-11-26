import { normalizeText } from './text.js';

function pageText(page) {
  return [
    page.title,
    page.purpose,
    ...(page.screens ?? []).map((screen) => screen.title),
    ...(page.steps ?? []),
    ...(page.fields ?? []),
    ...(page.messages ?? []),
  ].join(' ');
}

// Páginas que tienen todas las palabras buscadas, en cualquier orden. Las que las tienen en el título van primero.
export function searchHelp(pages, query) {
  const words = normalizeText(query).split(/\s+/).filter(Boolean);
  if (!words.length) return pages;
  const scored = [];
  for (const page of pages) {
    const text = normalizeText(pageText(page));
    if (!words.every((w) => text.includes(w))) continue;
    const title = normalizeText(page.title);
    scored.push({ page, inTitle: words.every((w) => title.includes(w)) });
  }
  return scored.sort((a, b) => Number(b.inTitle) - Number(a.inTitle)).map((s) => s.page);
}

// Parte un paso en texto y enlaces: "Ver la página Descuentos." enlaza a la página con ese título, si existe.
export function pageRefs(text, pages) {
  const parts = [];
  let rest = text;
  for (let match = /Ver la página ([^.]+)\./.exec(rest); match; match = /Ver la página ([^.]+)\./.exec(rest)) {
    const page = pages.find((p) => p.title === match[1]);
    const end = match.index + match[0].length;
    if (page) {
      parts.push({ text: `${rest.slice(0, match.index)}Ver la página ` }, { key: page.key, title: page.title }, { text: '.' });
    } else parts.push({ text: rest.slice(0, end) });
    rest = rest.slice(end);
  }
  if (rest) parts.push({ text: rest });
  return parts;
}
