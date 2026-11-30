import type { NextConfig } from 'next';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import Icons from 'unplugin-icons/webpack';
import WebpackLicensePlugin from 'webpack-license-plugin';

const require = createRequire(import.meta.url);

// Shipped without being a module of the bundle: compiled into the icons' components.
const assetPackages = [dirname(require.resolve('@iconify-json/material-symbols/package.json'))];
const ownName: string = require('./package.json').name;

// A package that ships no text of its licence gets the one in licenses/, and the
// build fails where none is there.
function licenseText(p: { name: string; license: string | null; licenseText: string | null }): string {
    if (p.licenseText) return p.licenseText;
    if (!p.license) throw new Error(`No licence for ${p.name}`);
    return readFileSync(new URL(`./licenses/${p.license}.txt`, import.meta.url), 'utf8');
}

const isDev = process.env.NODE_ENV === 'development';

const noticesRule = '-'.repeat(74);

const nextConfig: NextConfig = {
    output: isDev ? 'standalone' : 'export',
    trailingSlash: true,
    skipTrailingSlashRedirect: true,
    reactCompiler: true,
    images: {
        unoptimized: true,
    },
    experimental: isDev
        ? {
              proxyTimeout: 5 * 60 * 1000,
              // The dev server clones request bodies for its rewrites and cuts
              // them at this size; the player takes uploads up to 16 GB.
              proxyClientMaxBodySize: '16gb',
          }
        : undefined,
    rewrites: isDev
        ? async function rewrites() {
              if (!isDev) return [];
              return [
                  {
                      source: '/api/:path*',
                      destination: 'http://localhost:3333/api/:path*',
                  },
              ];
          }
        : undefined,
    // Only the client compilation: its chunk graph is what actually ships in
    // wwwroot. 'static' is the folder the export copies, so the text file ends
    // up in out/_next/static/ and travels with the build artifact, while the
    // plugin's own JSON stays behind in .next.
    webpack(config, { isServer }) {
        config.plugins.push(Icons({ compiler: 'jsx', jsx: 'react' }));
        if (!isDev && !isServer) {
            config.plugins.push(
                new WebpackLicensePlugin({
                    includeNoticeText: true,
                    includePackages: () => assetPackages,
                    // The icons' components are modules of the client's own.
                    excludedPackageTest: name => name === ownName,
                    additionalFiles: {
                        'static/third-party-licenses.txt': packages =>
                            packages
                                .map(p =>
                                    [
                                        noticesRule,
                                        `${p.name}@${p.version}`,
                                        noticesRule,
                                        '',
                                        licenseText(p),
                                        ...(p.noticeText ? ['', p.noticeText] : []),
                                        '',
                                    ].join('\n'),
                                )
                                .join('\n'),
                    },
                }),
            );
        }
        return config;
    },
};

export default nextConfig;
