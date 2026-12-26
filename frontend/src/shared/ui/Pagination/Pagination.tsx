import clsx from "clsx";

import { useViewport } from "@/shared/hooks/useViewport";

import { buildPagination } from "./pagination.util";

import s from "./Pagination.module.scss";

interface IPaginationProps {
  page: number;
  totalPages: number;
  onChange: (page: number) => void;
  label: string;
}

export const Pagination = ({
  page,
  totalPages,
  onChange,
  label,
}: IPaginationProps) => {
  const { isMobileS } = useViewport();
  const items = buildPagination(page, totalPages);

  if (items.length === 0) return null;

  return (
    <nav aria-label={label}>
      <ul className={s.wrap}>
        {!isMobileS && (
          <li>
            <button
              type="button"
              className={s.btn}
              onClick={() => onChange(page - 1)}
              disabled={page <= 1}
              aria-label="Предыдущая страница"
            >
              ←
            </button>
          </li>
        )}

        {items.map((item) => {
          if (item.type === "dots") {
            return (
              <li
                key={`dots-${item.side}`}
                className={s.dots}
                aria-hidden="true"
              >
                <b>…</b>
              </li>
            );
          }

          const isActive = item.value === page;
          return (
            <li key={`page-${item.value}`}>
              <button
                type="button"
                className={clsx(s.btn, isActive && s.active)}
                onClick={() => onChange(item.value)}
                aria-label={`Страница ${item.value}`}
                aria-current={isActive ? "page" : undefined}
              >
                <b>{item.value}</b>
              </button>
            </li>
          );
        })}

        {!isMobileS && (
          <li>
            <button
              type="button"
              className={s.btn}
              onClick={() => onChange(page + 1)}
              disabled={page >= totalPages}
              aria-label="Следующая страница"
            >
              →
            </button>
          </li>
        )}
      </ul>
    </nav>
  );
};
