import fs from 'node:fs';
import path from 'node:path';

// As the file system spells it: run from `c:\git\…`, `__dirname` takes that spelling,
// while the player reports `C:\Git\…`.
export const e2eDir = fs.realpathSync.native(path.resolve(__dirname, '..'));
export const webClientDir = path.resolve(e2eDir, '..');
export const repoRoot = path.resolve(webClientDir, '..');

// Everything a run creates: the throwaway player, the generated tracks,
// Playwright's results and its report. Ignored by git.
export const runtimeDir = path.join(e2eDir, 'runtime');

// The built plugin, as `plugin/build-windows.ps1 -Arch x64` leaves it.
export const pluginDistDir = path.join(repoRoot, 'plugin', 'dist', 'windows-x64');
