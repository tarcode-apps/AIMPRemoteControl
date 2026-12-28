import { startPlayer } from '@plugin-tests/global-setup';
import fs from 'node:fs';
import path from 'node:path';

const clientDir = path.resolve(__dirname, '..', 'out');

export default async function globalSetup() {
    if (
        !process.env.E2E_PLAYER_URL &&
        !process.env.E2E_CLIENT_URL &&
        !fs.existsSync(path.join(clientDir, 'index.html'))
    )
        throw new Error(`the client is not built: ${clientDir} has no index.html (run npm run build)`);
    await startPlayer(clientDir);
}
