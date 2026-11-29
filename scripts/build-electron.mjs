import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";
import { build } from "esbuild";

const rootDir = process.cwd();
const outDir = path.join(rootDir, "dist-electron");
fs.mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [path.join(rootDir, "electron", "main.ts")],
  outfile: path.join(outDir, "main.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  packages: "external",
  external: ["electron", "electron-updater", "node:sqlite", "vite"],
  sourcemap: false,
  logLevel: "info",
});

await build({
  entryPoints: [path.join(rootDir, "electron", "preload.ts")],
  outfile: path.join(outDir, "preload.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  sourcemap: false,
  logLevel: "info",
});

if (process.platform === "win32") {
  const splashCs = path.join(rootDir, "electron", "updater-splash", "OtzarUpdaterSplash.cs");
  const splashExe = path.join(outDir, "OtzarUpdaterSplash.exe");
  const iconPath = path.join(rootDir, "build", "icon.ico");
  const sysRoot = process.env.SystemRoot || "C:\\Windows";
  const fwCandidates = [
    path.join(sysRoot, "Microsoft.NET", "Framework64", "v4.0.30319"),
    path.join(sysRoot, "Microsoft.NET", "Framework", "v4.0.30319"),
  ];
  const fwDir = fwCandidates.find((d) => fs.existsSync(path.join(d, "csc.exe")));
  if (!fwDir) {
    throw new Error("[build-electron] Could not locate .NET Framework v4.0 csc.exe to build OtzarUpdaterSplash.exe");
  }
  const cscExe = path.join(fwDir, "csc.exe");
  const wpfDir = path.join(fwDir, "WPF");
  const cscArgs = [
    "/nologo",
    "/target:winexe",
    "/optimize+",
    "/utf8output",
    ...(fs.existsSync(iconPath) ? [`/win32icon:${iconPath}`] : []),
    `/out:${splashExe}`,
    "/r:System.dll",
    "/r:System.Core.dll",
    "/r:System.Xml.dll",
    "/r:System.Drawing.dll",
    "/r:System.Web.Extensions.dll",
    `/r:${path.join(wpfDir, "WindowsBase.dll")}`,
    `/r:${path.join(wpfDir, "PresentationCore.dll")}`,
    `/r:${path.join(wpfDir, "PresentationFramework.dll")}`,
    `/r:${path.join(fwDir, "System.Xaml.dll")}`,
    splashCs,
  ];
  execFileSync(cscExe, cscArgs, { stdio: "inherit" });
  console.log("[build-electron] Built native GUI updater splash: dist-electron/OtzarUpdaterSplash.exe");
}

console.log("[build-electron] Built dist-electron/main.cjs and dist-electron/preload.cjs");
