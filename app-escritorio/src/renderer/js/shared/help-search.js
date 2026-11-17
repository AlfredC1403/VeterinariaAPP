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
