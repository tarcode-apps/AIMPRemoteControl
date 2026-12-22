// Draws the pictures of the app's icon from app/icon.svg: those the browsers take
// (favicon.ico, apple-icon.png and the two of the manifest) and the icon the
// plugin shows in the system tray. Run by hand when the icon changes,
// `npm run render-app-icons`: the pictures are kept in the repository, so that neither
// build needs this.
//
// Each size is drawn from the drawing itself, not scaled down from a bigger
// picture, which is what keeps the small ones sharp.

import { readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';

const svg = readFileSync(new URL('app/icon.svg', import.meta.url));
// The size the drawing has at 72 dpi, which sharp takes for its own.
const { width } = await sharp(svg).metadata();

const draw = size =>
    sharp(svg, { density: (72 * size) / width })
        .resize(size, size)
        .png()
        .toBuffer();

// An ICO of PNG frames, which every browser reads.
async function ico(sizes) {
    const frames = await Promise.all(sizes.map(draw));
    const header = Buffer.alloc(6 + 16 * frames.length);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(frames.length, 4);
    let offset = header.length;
    frames.forEach((frame, i) => {
        const entry = 6 + 16 * i;
        // 0 stands for 256.
        header.writeUInt8(sizes[i] % 256, entry);
        header.writeUInt8(sizes[i] % 256, entry + 1);
        header.writeUInt16LE(1, entry + 4);
        header.writeUInt16LE(32, entry + 6);
        header.writeUInt32LE(frame.length, entry + 8);
        header.writeUInt32LE(offset, entry + 12);
        offset += frame.length;
    });
    return Buffer.concat([header, ...frames]);
}

const write = (path, data) => writeFileSync(new URL(path, import.meta.url), data);

write('app/favicon.ico', await ico([16, 24, 32, 48]));
write('app/apple-icon.png', await draw(180));
write('public/web-app-manifest-192x192.png', await draw(192));
write('public/web-app-manifest-512x512.png', await draw(512));
// AIMP takes one picture and scales it to the size of the tray itself, without
// much care: 32 pixels come out nearly as clean as a picture of 16 at 100% and
// are shown as they are at 200%.
write('../plugin/resources/trayIcon.png', await draw(32));
