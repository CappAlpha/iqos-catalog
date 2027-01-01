type TPaginationItem =
  { type: "page"; value: number } | { type: "dots"; side: "left" | "right" };

const range = (start: number, end: number) => {
  const length = end - start + 1;
  return Array.from({ length }, (_, i) => start + i);
};

const toPage = (value: number): TPaginationItem => ({ type: "page", value });
const toDots = (side: "left" | "right"): TPaginationItem => ({
  type: "dots",
  side,
});

export const buildPagination = (
  current: number,
  total: number,
): TPaginationItem[] => {
  if (total <= 1) return [];

  if (total <= 7) return range(1, total).map(toPage);

  const siblings = 1;
  const edgePageCount = 3 + 2 * siblings;
  const showLeftDots = current > 2 + siblings;
  const showRightDots = current < total - (1 + siblings);

  if (!showLeftDots && showRightDots) {
    return [
      ...range(1, edgePageCount).map(toPage),
      toDots("right"),
      toPage(total),
    ];
  }

  if (showLeftDots && !showRightDots) {
    return [
      toPage(1),
      toDots("left"),
      ...range(total - edgePageCount + 1, total).map(toPage),
    ];
  }

  if (showLeftDots && showRightDots) {
    return [
      toPage(1),
      toDots("left"),
      ...range(current - siblings, current + siblings).map(toPage),
      toDots("right"),
      toPage(total),
    ];
  }

  return [];
};
