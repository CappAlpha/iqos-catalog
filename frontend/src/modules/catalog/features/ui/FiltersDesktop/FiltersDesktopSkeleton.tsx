import groupS from "../FiltersGroup/FiltersGroup.module.scss";
import s from "./FiltersDesktop.module.scss";

interface IProps {
  groupCount: number;
  categoriesPerGroup: number;
}

export const FiltersDesktopSkeleton = ({
  groupCount,
  categoriesPerGroup,
}: IProps) => {
  return (
    <>
      {Array.from({ length: groupCount }, (_, i) => (
        <div key={i} className={s.skeletonGroup} aria-hidden="true">
          <div className={s.subtitleSkeleton} />
          <div className={groupS.categoryList}>
            {Array.from({ length: categoriesPerGroup }, (_, i) => (
              <div key={i} className={s.checkBoxSkeleton} />
            ))}
          </div>
        </div>
      ))}
    </>
  );
};
