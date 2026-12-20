/** @type {import('next').NextConfig} */
const DOC_FILES = [
  './node_modules/tesseract.js/**/*',
  './node_modules/tesseract.js-core/**/*',
  './node_modules/@tesseract.js-data/ind/4.0.0_best_int/**',
  './node_modules/@tesseract.js-data/eng/4.0.0_best_int/**',
  './node_modules/@tesseract.js-data/*/package.json',
  './node_modules/@napi-rs/canvas*/**/*',
];
// Instagram media: bundled font for canvas text and the ffmpeg binary for Reels (only routes that can run agent executions).
const MEDIA_FILES = ['./assets/fonts/*', './node_modules/ffmpeg-static/ffmpeg', './node_modules/ffmpeg-static/package.json'];
const nextConfig = {
  // Server-only libraries kept out of the bundle (native canvas, WebAssembly OCR, document parsers).
  serverExternalPackages: ['ffmpeg-static', 'pg', 'unpdf', 'mammoth', 'tesseract.js', 'tesseract.js-core', '@napi-rs/canvas', 'word-extractor', '@e965/xlsx', 'exceljs', 'pdf-lib'],
  // OCR models and the native canvas are loaded at runtime, so they are traced explicitly for the routes that process documents.
  outputFileTracingIncludes: {
    '/api/**/*': [...DOC_FILES, ...MEDIA_FILES],
    '/knowledge': DOC_FILES, '/knowledge/[id]': DOC_FILES, '/excel': DOC_FILES, '/excel/[id]': DOC_FILES,
    '/executions': [...DOC_FILES, ...MEDIA_FILES], '/executions/[id]': [...DOC_FILES, ...MEDIA_FILES], '/office': [...DOC_FILES, ...MEDIA_FILES], '/evidence': DOC_FILES,
    '/social': MEDIA_FILES, '/agents': MEDIA_FILES, '/agents/[id]': MEDIA_FILES, '/operations': MEDIA_FILES, '/command': MEDIA_FILES, '/approvals': MEDIA_FILES, '/omnichannel': MEDIA_FILES,
  },
  experimental: { serverActions: { bodySizeLimit: '6mb' } },
  poweredByHeader: false,
};
export default nextConfig;
