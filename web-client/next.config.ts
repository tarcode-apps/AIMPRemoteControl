import type { NextConfig } from 'next';
import WebpackLicensePlugin from 'webpack-license-plugin';

// The build fails on a package that ships no text of its licence.
function licenseText(p: { name: string; licenseText: string | null }): string {
    if (!p.licenseText) throw new Error(`No licence text in ${p.name}`);
    return p.licenseText;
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
        if (!isDev && !isServer) {
            config.plugins.push(
                new WebpackLicensePlugin({
                    includeNoticeText: true,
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
