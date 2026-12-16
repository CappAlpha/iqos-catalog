import type { LoaderFunctionArgs } from "react-router";

import { applyCatalogSearchParams } from "../features/lib/catalogPage";

export { default } from "./ui/catalog";

export const loader = ({ request }: LoaderFunctionArgs) => {
  applyCatalogSearchParams(new URL(request.url).searchParams);
  return null;
};

export const shouldRevalidate = () => false;
