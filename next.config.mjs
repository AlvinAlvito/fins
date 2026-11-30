/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // mysql2 dipakai di server saja
  serverExternalPackages: ['mysql2'],
  devIndicators: false,
  allowedDevOrigins: ['127.0.0.1', 'localhost'],
};

export default nextConfig;
