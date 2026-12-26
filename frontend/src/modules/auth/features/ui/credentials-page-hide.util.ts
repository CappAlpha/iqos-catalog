export function resetCredentialsOnPageHide(
  form: Pick<HTMLFormElement, "reset">,
  hidePassword: () => void,
): () => void {
  const reset = () => {
    form.reset();
    hidePassword();
  };

  window.addEventListener("pagehide", reset);
  return () => window.removeEventListener("pagehide", reset);
}
