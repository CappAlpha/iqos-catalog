import { observer } from "mobx-react-lite";

import {
  AccountIcon,
  BluetoothIcon,
  CartIcon,
  CatalogIcon,
  USBIcon,
} from "@/assets/icons";
import { useAuth } from "@/modules/auth";
import { bluetoothM } from "@/modules/bluetooth/features/model/bluetoothM";
import { cartM } from "@/modules/cart";
import { usbM } from "@/modules/usb/features/model/usbM";
import {
  BLUETOOTH_SUPPORT,
  SHOW_USB_ROUTE,
  USB_SUPPORT,
} from "@/shared/config/platform";
import { ROUTES } from "@/shared/config/routes";
import type { TDeviceUnavailableReason } from "@/shared/config/types";
import { Header, type IHeaderLinkItem } from "@/shared/ui/Header";

import { preloadRoute } from "../../routes/routeConfig";

const BluetoothUnavailableMessages: Record<TDeviceUnavailableReason, string> = {
  "native-platform-unsupported":
    "Bluetooth-подключение недоступно на этой платформе.",
  "native-plugin-unavailable": "В приложении недоступен модуль Bluetooth.",
  "web-api-unavailable":
    "Браузер или текущая среда не поддерживает Web Bluetooth.",
};

const UsbUnavailableMessages: Record<TDeviceUnavailableReason, string> = {
  "native-platform-unsupported":
    "USB-подключение недоступно на этой платформе.",
  "native-plugin-unavailable": "В приложении не установлен модуль USB.",
  "web-api-unavailable": "Браузер или текущая среда не поддерживает Web USB.",
};

const getUnavailableMessage = (
  reason: TDeviceUnavailableReason | null,
  messages: Record<TDeviceUnavailableReason, string>,
) => (reason === null ? undefined : messages[reason]);

const bluetoothUnavailableMessage = getUnavailableMessage(
  BLUETOOTH_SUPPORT.unavailableReason,
  BluetoothUnavailableMessages,
);
const usbUnavailableMessage = getUnavailableMessage(
  USB_SUPPORT.unavailableReason,
  UsbUnavailableMessages,
);

export const AppHeader = observer(() => {
  const { user } = useAuth();
  const deviceLinks: IHeaderLinkItem[] = [
    {
      to: ROUTES.BLUETOOTH,
      text: "Bluetooth",
      Icon: BluetoothIcon,
      isConnected: bluetoothM.isConnected,
      disabledReason: bluetoothUnavailableMessage,
    },
  ];

  if (SHOW_USB_ROUTE) {
    deviceLinks.push({
      to: ROUTES.USB,
      text: "USB",
      Icon: USBIcon,
      isConnected: usbM.isConnected,
      disabledReason: usbUnavailableMessage,
    });
  }

  const links: IHeaderLinkItem[] = [
    { to: ROUTES.CATALOG, text: "Каталог", Icon: CatalogIcon },
    ...deviceLinks,
    {
      to: ROUTES.CART,
      text: "Корзина",
      Icon: CartIcon,
      badgeCount: cartM.uniqueItemsCount,
      badgeClassName: cartM.ownerId ? "auth-private" : undefined,
      isBadgeUpdating: cartM.isCartUpdating,
    },
    {
      to: user ? ROUTES.ACCOUNT : ROUTES.LOGIN,
      text: user ? "" : "Вход",
      Icon: AccountIcon,
      className: user ? "auth-private" : undefined,
    },
  ];

  return (
    <Header
      links={links}
      logoTo={ROUTES.CATALOG}
      onPreloadRoute={preloadRoute}
    />
  );
});
