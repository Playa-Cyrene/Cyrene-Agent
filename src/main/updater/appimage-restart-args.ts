const VALUE_SWITCHES = new Set([
  "user-data-dir",
  "password-store",
  "ozone-platform",
  "ozone-platform-hint",
  "wayland-text-input-version",
  "enable-features",
  "disable-features",
]);

const FLAG_SWITCHES = new Set([
  "autostart",
  "no-sandbox",
  "disable-setuid-sandbox",
  "disable-gpu",
  "disable-dev-shm-usage",
  "enable-wayland-ime",
]);

/**
 * Keep launch options that affect the profile, credential backend, or Wayland
 * backend across an AppImage transaction. Unknown, positional, and debugging
 * switches are deliberately dropped instead of being persisted indefinitely.
 */
export function appImageRestartArguments(argv: readonly string[]): string[] {
  const result: string[] = [];
  for (let index = 1; index < argv.length && result.length < 32; index++) {
    const argument = argv[index];
    if (!argument.startsWith("--")) continue;
    const separator = argument.indexOf("=");
    const name = argument.slice(2, separator < 0 ? undefined : separator);
    if (FLAG_SWITCHES.has(name)) {
      if (separator < 0) result.push(argument);
      continue;
    }
    if (!VALUE_SWITCHES.has(name)) continue;
    if (separator >= 0) {
      const value = argument.slice(separator + 1);
      if (value && value.length <= 8192 && !value.includes("\0")) result.push(argument);
      continue;
    }
    const value = argv[index + 1];
    if (value && !value.startsWith("--") && value.length <= 8192 && !value.includes("\0")) {
      if (result.length + 2 > 32) break;
      result.push(argument, value);
      index += 1;
    }
  }
  return result;
}
