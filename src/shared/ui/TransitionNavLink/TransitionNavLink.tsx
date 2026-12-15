import { NavLink, type NavLinkProps } from "react-router";

export interface ITransitionNavLinkProps extends Omit<
  NavLinkProps,
  "viewTransition"
> {
  onPreloadRoute?: ((to: string) => void) | undefined;
}

export const TransitionNavLink = ({
  to,
  onPreloadRoute,
  onMouseEnter,
  onTouchStart,
  onFocus,
  ...props
}: ITransitionNavLinkProps) => {
  const preloadTargetRoute = () => {
    const routePath = typeof to === "string" ? to : to.pathname;
    if (routePath) onPreloadRoute?.(routePath);
  };

  return (
    <NavLink
      to={to}
      onMouseEnter={(e) => {
        preloadTargetRoute();
        onMouseEnter?.(e);
      }}
      onFocus={(e) => {
        preloadTargetRoute();
        onFocus?.(e);
      }}
      onTouchStart={(e) => {
        preloadTargetRoute();
        onTouchStart?.(e);
      }}
      {...props}
    />
  );
};
