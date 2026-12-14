/** Copy text through the main process first; Electron's renderer clipboard is
 * unreliable on some Wayland compositors. DOM paths remain for non-host pages. */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (window.cyreneClipboard) {
      return await window.cyreneClipboard.writeText(text);
    }
  } catch {
    // Fall through to browser APIs.
  }

  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Clipboard permission may be unavailable.
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";
  document.body.appendChild(textarea);
  textarea.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    textarea.remove();
  }
}
