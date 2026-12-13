import { type PropsWithChildren, useEffect, useRef } from "react";

import s from "./ProductModal.module.scss";

export const AnimatedHeight = ({ children }: PropsWithChildren) => {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    const content = contentRef.current;
    if (!wrapper || !content || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(([{ contentRect }]) => {
      wrapper.style.height = `${contentRect.height}px`;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  return (
    <div className={s.animatedHeight} ref={wrapperRef}>
      <div ref={contentRef}>{children}</div>
    </div>
  );
};
