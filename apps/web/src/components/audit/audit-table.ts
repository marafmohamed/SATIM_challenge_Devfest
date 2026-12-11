function normalizeSearch(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/’/g, "'");
}

export function auditSearchText(fields: string[]) {
  return normalizeSearch(fields.join(" "));
}

export function auditSearchMatcher(query: string) {
  const terms = normalizeSearch(query).trim().split(/\s+/).filter(Boolean);
  return (text: string) => terms.every((term) => (
    term.length === 1 && terms.length > 1
      ? text.split(/[^\p{L}\p{N}]+/u).includes(term)
      : text.includes(term)
  ));
}

export function getAuditPage(total: number, selectedPage: number, pageSize: number) {
  const pageCount = Math.ceil(total / pageSize);
  const pageIndex = Math.min(selectedPage, Math.max(0, pageCount - 1));
  const start = pageIndex * pageSize;
  const end = Math.min(start + pageSize, total);
  const pageNumbers = pageCount <= 5
    ? Array.from({ length: pageCount }, (_, index) => index)
    : [...new Set([0, pageIndex - 1, pageIndex, pageIndex + 1, pageCount - 1])]
      .filter((index) => index >= 0 && index < pageCount);

  return { pageCount, pageIndex, start, end, pageNumbers };
}
