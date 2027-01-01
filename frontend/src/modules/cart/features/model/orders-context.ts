import { createContext } from "react";

import type { OrdersModel } from "./ordersM";

export const OrdersContext = createContext<OrdersModel | null>(null);
