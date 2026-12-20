/** @type {import('next').NextConfig} */
const DOC_FILES = [
  './node_modules/tesseract.js/**/*',
  './node_modules/tesseract.js-core/**/*',
  './node_modules/@tesseract.js-data/ind/4.0.0_best_int/**',
  './node_modules/@tesseract.js-data/eng/4.0.0_best_int/**',
  './node_modules/@tesseract.js-data/*/package.json',
  './node_modules/@napi-rs/canvas*/**/*',
];
const nextConfig = {
  // Server-only libraries kept out of the bundle (native canvas, WebAssembly OCR, document parsers).
  serverExternalPackages: ['pg', 'unpdf', 'mammoth', 'tesseract.js', 'tesseract.js-core', '@napi-rs/canvas', 'word-extractor', '@e965/xlsx', 'exceljs', 'pdf-lib'],
  // OCR models and the native canvas are loaded at runtime, so they are traced explicitly for the routes that process documents.
  outputFileTracingIncludes: {
    '/api/**/*': DOC_FILES,
    '/knowledge': DOC_FILES, '/knowledge/[id]': DOC_FILES, '/excel': DOC_FILES, '/excel/[id]': DOC_FILES,
    '/executions': DOC_FILES, '/executions/[id]': DOC_FILES, '/office': DOC_FILES, '/evidence': DOC_FILES,
  },
  experimental: { serverActions: { bodySizeLimit: '6mb' } },
  poweredByHeader: false,
};
export default nextConfig;
