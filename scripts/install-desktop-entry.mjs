// SPDX-License-Identifier: GPL-3.0-or-later
// Legger en .desktop-fil i brukerens programmeny for lokal kjøring av Ordre.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoDir = path.resolve(scriptDir, "..");
const applicationsDir = path.join(os.homedir(), ".local", "share", "applications");
const target = path.join(applicationsDir, "ordre-system.desktop");
const iconPath = path.join(repoDir, "assets", "icon.svg");

const entry = `[Desktop Entry]
Type=Application
Version=1.0
Name=Ordre
Comment=Lokalt ordresystem for tilbud, salgsordrer, fakturaer og kunder
Exec=/bin/bash -lc "cd '${repoDir.replace(/'/g, "'\\''")}' && exec npm start"
Path=${repoDir}
Icon=${iconPath}
Terminal=false
Categories=Office;Finance;
StartupNotify=true
`;

fs.mkdirSync(applicationsDir, { recursive: true });
fs.writeFileSync(target, entry, "utf8");
console.log(`Skrev ${target}`);
console.log(`Kjører fra ${repoDir}`);
try {
  execFileSync("update-desktop-database", [applicationsDir], { stdio: "ignore" });
} catch {
  // update-desktop-database er valgfritt
}
