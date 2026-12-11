/**
 * Forgiving event-title matching for assistant tools: users type titles from
 * memory, in French or English, with typos ("paimenet electornique") and extra
 * words ("ouverture", "event"). Titles are ranked by how many query words they
 * contain instead of requiring every word.
 */

const STOPWORDS = new Set([
  // French
  'les', 'des', 'une', 'pour', 'sur', 'dans', 'avec', 'par', 'aux', 'est', 'quel', 'quelle', 'evenement', 'evenements',
  'risque', 'pic', 'pics', 'notre', 'nos', 'votre', 'vos', 'cet', 'cette',
  // English
  'the', 'and', 'for', 'with', 'what', 'event', 'events', 'evnt', 'peak', 'risk', 'our', 'your', 'this', 'that', 'from',
]);

export function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function titleWords(text: string): string[] {
  return normalizeText(text)
    .split(' ')
    .filter((word) => word.length >= 3 && !STOPWORDS.has(word));
}

function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      const value = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      current.push(value);
      rowMin = Math.min(rowMin, value);
    }
    if (rowMin > limit) return limit + 1;
    previous = current;
  }
  return previous[b.length];
}

/** Same word, a prefix of it (4+ letters), or a small typo (1 edit for 5–6 letters, 2 for longer). */
function wordMatches(query: string, title: string): boolean {
  if (query === title) return true;
  if (query.length >= 4 && (title.startsWith(query) || query.startsWith(title) && title.length >= 4)) return true;
  if (query.length < 5) return false;
  return editDistance(query, title, query.length >= 7 ? 2 : 1) <= (query.length >= 7 ? 2 : 1);
}

/** How many query words appear in the title (each counted once). */
export function titleScore(queryWords: string[], title: string): number {
  const words = titleWords(title);
  return queryWords.filter((query) => words.some((word) => wordMatches(query, word))).length;
}

/** The least score that still counts as a match for a query of this many words. */
export function minTitleScore(queryWords: string[]): number {
  return Math.max(1, Math.ceil(queryWords.length / 3));
}

/** Rows whose title matches the query, best first. */
export function rankByTitle<T extends { title: string }>(rows: T[], query: string): Array<{ row: T; score: number }> {
  const words = titleWords(query);
  if (!words.length) return [];
  const floor = minTitleScore(words);
  return rows
    .map((row) => ({ row, score: titleScore(words, row.title) }))
    .filter((item) => item.score >= floor)
    .sort((a, b) => b.score - a.score);
}
