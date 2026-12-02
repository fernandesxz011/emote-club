const ROMAN_DIGITS = [['M', 1000], ['CM', 900], ['D', 500], ['CD', 400], ['C', 100], ['XC', 90], ['L', 50], ['XL', 40], ['X', 10], ['IX', 9], ['V', 5], ['IV', 4], ['I', 1]];

function romanNumber(value) {
  let rest = value.toUpperCase();
  let number = 0;
  for (const [token, amount] of ROMAN_DIGITS) while (rest.startsWith(token)) {
    number += amount;
    rest = rest.slice(token.length);
  }
  if (rest || number < 1 || number > 3999) return null;
  let canonical = '';
  let remaining = number;
  for (const [token, amount] of ROMAN_DIGITS) while (remaining >= amount) {
    canonical += token;
    remaining -= amount;
  }
  return canonical === value.toUpperCase() ? number : null;
}

/** Recognize a standalone section heading, never an incidental mention of an arc. */
export function parseArcHeading(text) {
  if (typeof text !== 'string' || text.length > 256 || /[\r\n]/.test(text)) return null;
  const heading = text.trim();
  const match = /^ARCO[ \t]*(?::[ \t]*)?(\d{1,6}|[IVXLCDM]{1,15})(?:[ \t]*[:\-–—][ \t]*[^\r\n]{0,160})?[ \t]*$/iu.exec(heading);
  if (!match) return null;
  const value = /^\d+$/.test(match[1]) ? Number(match[1]) : romanNumber(match[1]);
  if (!Number.isSafeInteger(value) || value < 1 || value > 999999) return null;
  return {id: String(value), label: `Arco ${value}`};
}
