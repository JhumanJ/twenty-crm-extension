// Name and URL normalization shared by the scraper and the Twenty client

// "/in/<slug>" or "/company/<slug>" of a LinkedIn URL, decoded and lowercased
export function getLinkedInSlug(url: string | undefined | null): string | null {
  if (!url) return null;
  const match = url.match(/linkedin\.com\/(?:in|company|school|showcase)\/([^/?#]+)/i);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]).toLowerCase();
  } catch {
    return match[1].toLowerCase();
  }
}

export function getLinkedInKind(url: string): 'in' | 'company' | null {
  const match = url.match(/linkedin\.com\/(in|company|school|showcase)\//i);
  if (!match) return null;
  return match[1].toLowerCase() === 'in' ? 'in' : 'company';
}

// Host of a website, without "www.", for comparing domains
export function getHost(url: string | undefined | null): string | null {
  if (!url) return null;
  try {
    const withScheme = /^[a-z]+:\/\//i.test(url) ? url : `https://${url}`;
    const host = new URL(withScheme).hostname.toLowerCase().replace(/^www\./, '');
    return host && host !== 'linkedin.com' ? host : null;
  } catch {
    return null;
  }
}

// Lowercase, no accents, letters and digits only: "Vélázquez-Smith" -> "velazquez smith"
export function foldText(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Display name as LinkedIn shows it, without what is not part of the name:
// "Derek Toups, AICP" -> "Derek Toups", "Rebecca Caico (She/Her) 🚌" -> "Rebecca Caico"
export function cleanPersonName(fullName: string): string {
  return fullName
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ') // (She/Her), [nickname]
    .replace(/[\p{Extended_Pictographic}☀-➿️‍]/gu, ' ')
    .split(/,|\s[|·•–—]\s/)[0] // ", AICP, PMP", " | Transit Planner"
    .replace(/\s+/g, ' ')
    .trim();
}

export function splitPersonName(fullName: string): { firstName: string; lastName: string } {
  const parts = cleanPersonName(fullName).split(' ').filter(Boolean);
  if (parts.length === 0) return { firstName: '', lastName: '' };
  if (parts.length === 1) return { firstName: parts[0], lastName: '' };
  // "John van der Berg": first word is the first name, the rest the last name
  return { firstName: parts[0], lastName: parts.slice(1).join(' ') };
}

// Key used to compare people: first word of the first name + folded last name.
// Records in Twenty may hold "Austin Jude" / "Stanion, AICP"; LinkedIn "Austin Stanion".
export function personNameKey(firstName: string, lastName: string): string | null {
  const first = foldText(cleanPersonName(firstName)).split(' ')[0];
  const lastWords = foldText(cleanPersonName(lastName)).split(' ').filter(Boolean);
  // Suffixes that are not part of a surname
  while (lastWords.length > 1 && /^(jr|sr|ii|iii|iv)$/.test(lastWords[lastWords.length - 1])) {
    lastWords.pop();
  }
  const last = lastWords[lastWords.length - 1];
  return first && last ? `${first}|${last}` : null;
}

// Words that say nothing about which company it is
const COMPANY_NOISE = /\b(the|inc|incorporated|llc|ltd|corp|corporation|co|company)\b/g;

// Every name a company is known by, folded: its name, the name without a
// "(...)" part, the "(...)" part itself (often an acronym), and each "aka"
export function companyNameKeys(name: string | undefined | null, aka?: string | null): string[] {
  const keys = new Set<string>();
  const add = (text: string | undefined | null) => {
    if (!text) return;
    const key = foldText(text).replace(COMPANY_NOISE, ' ').replace(/\s+/g, ' ').trim();
    if (key.length >= 2) keys.add(key);
  };

  for (const value of [name, ...(aka ? aka.split(/[;/]|\s-\s/) : []), aka]) {
    if (!value) continue;
    add(value);
    add(value.replace(/\([^)]*\)/g, ' '));
    for (const inner of value.matchAll(/\(([^)]+)\)/g)) add(inner[1]);
  }

  return [...keys];
}
