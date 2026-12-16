import { observer } from "mobx-react-lite";

import { Button } from "@/shared/ui/Button";

import { catalogM } from "../../model/catalogM";
import { FiltersGroup } from "../FiltersGroup";
import { FiltersDesktopSkeleton } from "./FiltersDesktopSkeleton";

import s from "./FiltersDesktop.module.scss";

export const FiltersDesktop = observer(() => {
  const {
    isLoading,
    resetFilters,
    isAnyFilterSelected,
    selectedCategoryIds,
    toggleCategory,
  } = catalogM;

  return (
    <div className={s.root}>
      <h3 className={s.title}>
        <b>Фильтры</b>
      </h3>

      <div className={s.body}>
        {isLoading ? (
          <FiltersDesktopSkeleton groupCount={3} categoriesPerGroup={5} />
        ) : (
          <FiltersGroup
            selectedCategoryIds={selectedCategoryIds}
            onCategoryToggle={toggleCategory}
          />
        )}
      </div>

      <Button
        className={s.resetBtn}
        noPadding
        color="transparent"
        onClick={resetFilters}
        disabled={isLoading || !isAnyFilterSelected}
      >
        &#8635; Сбросить фильтры
      </Button>
    </div>
  );
});
