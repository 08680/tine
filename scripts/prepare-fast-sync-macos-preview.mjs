// Run only in a disposable macOS CI checkout, after testing the normal identity.
// Give the preview an independent data directory and disable upstream updates.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { ROOT, SWITCH_FILE } from "./lib/app-identity.mjs";
import path from "node:path";
const read = f => fs.readFileSync(path.join(ROOT,f),"utf8");
const write = (f,s) => fs.writeFileSync(path.join(ROOT,f),s);
const cfg = JSON.parse(read(SWITCH_FILE));
if (cfg.ship !== "release") throw new Error("Expected the upstream release identity before preparing preview");
const id = "io.github.tine08680.FastSyncPreview";
const name = "Tine Fast Sync Preview";
Object.assign(cfg.identities.experiment, {
  identifier: id, productName: name, androidApplicationId: "io.github.tine08680.fastsyncpreview",
  deployName: "tine-fast-sync-preview",
});
cfg.identities.experiment.ios.displayName = name;
write(SWITCH_FILE, JSON.stringify(cfg,null,2)+"\n");
execFileSync(process.execPath, ["scripts/set-app-identity.mjs","experiment"], {cwd:ROOT,stdio:"inherit"});
const confFile = "src-tauri/tauri.conf.json";
const conf = JSON.parse(read(confFile));
if (conf.identifier !== id || conf.productName !== name) throw new Error("Preview identity derivation failed");
conf.bundle.createUpdaterArtifacts = false;
conf.plugins.updater.endpoints = [];
write(confFile, JSON.stringify(conf,null,2)+"\n");
const macFile = "src-tauri/tauri.macos.conf.json";
const mac = JSON.parse(read(macFile));
mac.app.windows.find(w=>w.label==="main").title = name;
write(macFile, JSON.stringify(mac,null,2)+"\n");
// Do not register the official Tine's external navigation URL handler.
const plist = read("src-tauri/Info.plist");
if (!plist.includes("<key>CFBundleURLTypes</key>")) throw new Error("Expected URL scheme registration");
write("src-tauri/Info.plist",plist.replace(/<key>CFBundleURLTypes<\/key><array><dict>[\s\S]*?<\/dict><\/array>/,""));
if (read("src-tauri/Info.plist").includes("CFBundleURLTypes")) throw new Error("Preview still registers official URL scheme");
const updateFile = "src/update.ts";
let update = read(updateFile);
const marker = "async function updateMode(installer = false): Promise<UpdateMode> {";
if (!update.includes(marker)) throw new Error("Updater entry changed; refuse preview build");
update = update.replace(marker, marker+'\n  if (APP_PRODUCT_NAME === "Tine Fast Sync Preview") return "unavailable";');
update = update.replaceAll("github.com/martinkoutecky/tine/releases","github.com/08680/tine/releases");
write(updateFile,update);
execFileSync(process.execPath, ["scripts/set-app-identity.mjs","--check"], {cwd:ROOT,stdio:"inherit"});
console.log("Prepared isolated macOS preview identity; upstream updater disabled");
