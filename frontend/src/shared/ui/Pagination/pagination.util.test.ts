import { expect, it } from "vitest";

import { buildPagination } from "./pagination.util";

it.each([0, 1])("скрывает навигацию при %i страницах", (total) => {
  expect(buildPagination(1, total)).toEqual([]);
});

it.each([
  [1, [1, 2, 3, 4, 5, "right", 10]],
  [5, [1, "left", 4, 5, 6, "right", 10]],
  [10, [1, "left", 6, 7, 8, 9, 10]],
])(
  "показывает действительные номера и пропуски на странице %i",
  (current, expected) => {
    const items = buildPagination(current, 10);
    expect(
      items.map((item) => (item.type === "page" ? item.value : item.side)),
    ).toEqual(expected);
  },
);
