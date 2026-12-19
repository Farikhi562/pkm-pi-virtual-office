/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ['pg', 'unpdf', 'mammoth'],
  experimental: { serverActions: { bodySizeLimit: '6mb' } },
  poweredByHeader: false,
};
export default nextConfig;
