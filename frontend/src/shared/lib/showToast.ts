import { type ExternalToast, toast, type ToastT } from "sonner";

interface IToastOptions {
  title: string;
  type?: ToastT["type"];
  description?: string;
  buttonLabel?: string;
  action?: () => void;
  duration?: ToastT["duration"];
  position?: ToastT["position"];
  toasterId?: string;
}

export const dismissToastGroup = (toasterId: string): void => {
  for (const notification of toast.getToasts()) {
    if ("toasterId" in notification && notification.toasterId === toasterId)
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
  position,
  toasterId,
}: IToastOptions) => {
  const options: ExternalToast = {
    duration,
  };

  if (position !== undefined) {
    options.position = position;
  }

  if (toasterId !== undefined) {
    options.toasterId = toasterId;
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
