const MASK = '[가림]';

// Order matters: most specific first.
const PATTERNS: RegExp[] = [
  // 주민등록번호: 6 digits - 7 digits
  /(?<!\d)\d{6}-\d{7}(?!\d)/g,
  // email
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g,
  // Korean mobile (010 etc.), with or without hyphens/spaces
  /(?<!\d)01[016789][-\s]?\d{3,4}[-\s]?\d{4}(?!\d)/g,
  // Korean landline (02 or 0xx)
  /(?<!\d)0(?:2|[3-6]\d)[-\s]?\d{3,4}[-\s]?\d{4}(?!\d)/g,
  // road-name address: a real road-name shape followed by a building number.
  //   - Korean stem + digits + 로/길   (한강1로, 김포한강1로)
  //   - stem + 번길                     (12번길, 한강로12번길)
  //   - stem + 대로                     (김포대로), excluding the idiom "~대로" after common words
  // The number must not be followed by a digit or Korean char (50cm, 90도 are not addresses).
  /(?:[가-힣]+\d+[로길]|[가-힣]*\d+번길|(?<![가-힣])(?!마음|생각|순서|설명|계획|원하는|하라는|시킨|말한|배운|적힌|시키는)[가-힣]{2,}대로)\s*\d+(?:-\d+)?(?![\d가-힣A-Za-z%])/g,
];

export function maskPII(text: string): { text: string; found: boolean } {
  let out = text;
  let found = false;
  for (const re of PATTERNS) {
    out = out.replace(re, () => {
      found = true;
      return MASK;
    });
  }
  return { text: out, found };
}
