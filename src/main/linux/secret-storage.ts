export interface SecretStorageCommandLine {
  hasSwitch(name: string): boolean;
  appendSwitch(name: string, value?: string): void;
}

export interface ConfigureSecretStorageOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  commandLine: SecretStorageCommandLine;
}

/**
 * Hyprland is not one of Electron's recognized Linux desktops, so safeStorage
 * otherwise falls back to basic_text even when Secret Service is available.
 * Set the backend before app.ready; an explicit user choice always wins.
 */
export function configureSecretStorage(options: ConfigureSecretStorageOptions): boolean {
  if ((options.platform ?? process.platform) !== "linux") return false;
  const desktops = (options.env ?? process.env).XDG_CURRENT_DESKTOP?.split(":") ?? [];
  if (!desktops.includes("Hyprland") || options.commandLine.hasSwitch("password-store")) return false;
  options.commandLine.appendSwitch("password-store", "gnome-libsecret");
  return true;
}
