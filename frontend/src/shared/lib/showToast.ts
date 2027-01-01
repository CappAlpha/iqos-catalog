import type { CSSProperties } from "react";
import { type ExternalToast, toast, type ToastT } from "sonner";

interface IToastOptions {
  title: string;
  type?: ToastT["type"];
  description?: string;
  buttonLabel?: string;
  action?: () => void;
  duration?: ToastT["duration"];
  group?: string;
}

const groupClassName = (group: string) => `auth-private ${group}`;
const groupVisibility = (group: string) => `--toast-${group}-visibility`;

export const visibleToastGroup = (
  group: string | null,
): CSSProperties | undefined =>
  group ? { [groupVisibility(group)]: "visible" } : undefined;

export const dismissToastGroup = (group: string): void => {
  for (const notification of toast.getToasts()) {
    if (
      "className" in notification &&
      notification.className === groupClassName(group)
    )
      toast.dismiss(notification.id);
  }
};

export const showToast = ({
  title,
  type = "default",
  description,
  buttonLabel,
  action,
  duration = 5000,
  group,
}: IToastOptions) => {
  const options: ExternalToast = {
    duration,
  };

  if (group) {
    options.className = groupClassName(group);
    const style: CSSProperties & { "--toast-visibility": string } = {
      "--toast-visibility": `var(${groupVisibility(group)}, hidden)`,
    };
    options.style = style;
  }

  if (description) {
    options.description = description;
  }

  if (buttonLabel && action) {
    options.action = {
      label: buttonLabel,
      onClick: action,
    };
  }

  switch (type) {
    case "success":
      toast.success(title, options);
      break;
    case "error":
      toast.error(title, options);
      break;
    case "info":
      toast.info(title, options);
      break;
    case "warning":
      toast.warning(title, options);
      break;
    default:
      toast(title, options);
      break;
  }
};
