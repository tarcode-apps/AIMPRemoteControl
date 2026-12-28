import fs from 'node:fs';
import path from 'node:path';

// As the file system spells it: run from `c:\git\…`, `__dirname` takes that spelling,
// while the player reports `C:\Git\…`.
const testsDir = fs.realpathSync.native(path.resolve(__dirname, '..'));

// Everything a run creates: the throwaway player, the generated tracks,
// Playwright's results and its report. Ignored by git.
export const runtimeDir = path.join(testsDir, 'runtime');

export type Architecture = 'x64' | 'x86';

// The built plugin, as `build-windows.ps1 -Arch <architecture>` leaves it.
export const pluginDistDir = (architecture: Architecture) =>
    path.resolve(testsDir, '..', 'dist', `windows-${architecture}`);
