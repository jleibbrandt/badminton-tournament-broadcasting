// Opens the app in its own window. Edge and Chrome can show a page without
// tabs or an address bar (--app), which gives a normal desktop-app window
// using a browser that is already installed, so nothing extra is shipped.
import { existsSync } from "node:fs";
import { join } from "node:path";

/** Path to Edge or Chrome, or null if neither is installed. */
export function appBrowser(): string | null {
  if (process.platform === "win32") {
    const roots = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(
      (root): root is string => !!root,
    );
    const programs = ["Microsoft\\Edge\\Application\\msedge.exe", "Google\\Chrome\\Application\\chrome.exe"];
    for (const program of programs) {
      for (const root of roots) {
        const path = join(root, program);
        if (existsSync(path)) return path;
      }
    }
    return null;
  }
  if (process.platform === "darwin") {
    const apps = [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ];
    return apps.find((path) => existsSync(path)) ?? null;
  }
  for (const name of ["google-chrome", "chromium", "chromium-browser", "microsoft-edge"]) {
    const path = Bun.which(name);
    if (path) return path;
  }
  return null;
}

function spawn(command: string[]): boolean {
  try {
    // windowsHide: the app has no console of its own on Windows, and a helper must not open one.
    Bun.spawn(command, { stdin: "ignore", stdout: "ignore", stderr: "ignore", windowsHide: true }).unref();
    return true;
  } catch {
    return false;
  }
}

export function openAppWindow(url: string): void {
  const browser = appBrowser();
  if (browser && spawn([browser, `--app=${url}`, "--window-size=1280,820"])) return;
  // No Edge or Chrome: fall back to a tab in the default browser.
  if (process.platform === "win32") spawn(["cmd", "/c", "start", "", url]);
  else if (process.platform === "darwin") spawn(["open", url]);
  else spawn(["xdg-open", url]);
}
