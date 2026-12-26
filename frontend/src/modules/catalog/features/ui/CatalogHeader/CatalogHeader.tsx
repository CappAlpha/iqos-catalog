import { observer } from "mobx-react-lite";

import { Button } from "@/shared/ui/Button";

import { refreshCatalog } from "../../model/catalog-query";
import { catalogM } from "../../model/catalogM";
import { CatalogToolbar } from "../CatalogToolbar";

import s from "./CatalogHeader.module.scss";

interface IProps {
  onScrollToTop: () => void;
}

export const CatalogHeader = observer(({ onScrollToTop }: IProps) => {
  const { error, isLocalCatalog, isReserveCatalog, catalogQuery } = catalogM;
  const hasCachedCatalog = catalogQuery.data !== undefined;
  const showRetry = isReserveCatalog || (hasCachedCatalog && error !== null);

  return (
    <div className={s.root}>
      <div className={s.titleWrap}>
        <h1 className={s.title}>Каталог</h1>
        {isLocalCatalog && <p className={s.notice}>Тестовый каталог.</p>}
        {isReserveCatalog && (
          <p className={s.notice}>
            Показан резервный каталог. Цены и наличие могут отличаться от
            актуальных.
          </p>
        )}
        {hasCachedCatalog && error && (
          <p className={s.notice}>Не удалось обновить каталог.</p>
        )}
        {showRetry && (
          <Button
            color="outline"
            onClick={() => refreshCatalog().catch(() => undefined)}
            loading={catalogQuery.isFetching}
          >
            Проверить каталог
          </Button>
        )}
      </div>

      {(!error || hasCachedCatalog) && (
        <CatalogToolbar onScrollToTop={onScrollToTop} />
      )}
    </div>
  );
});
