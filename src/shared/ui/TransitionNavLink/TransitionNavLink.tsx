import { NavLink, type NavLinkProps } from "react-router";

export interface ITransitionNavLinkProps extends Omit<
  NavLinkProps,
  "viewTransition"
> {
  onPreloadRoute?: ((to: string) => void) | undefined;
}

export const TransitionNavLink = ({
  to,
  children,
  onPreloadRoute,
  onMouseEnter,
  onTouchStart,
  onFocus,
  ...props
}: ITransitionNavLinkProps) => {
  const handlePreload = () => {
    const target = typeof to === "string" ? to : to.pathname;
    if (target) onPreloadRoute?.(target);
  };

  return (
    <NavLink
      to={to}
      onMouseEnter={(e) => {
        handlePreload();
        onMouseEnter?.(e);
      }}
      onFocus={(e) => {
        handlePreload();
        onFocus?.(e);
      }}
      onTouchStart={(e) => {
        handlePreload();
        onTouchStart?.(e);
      }}
      {...props}
    >
      {children}
    </NavLink>
  );
};
