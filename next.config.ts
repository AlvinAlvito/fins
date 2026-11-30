import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // mysql2 dipakai di server saja
  serverExternalPackages: ['mysql2'],
  // tombol indikator mode pengembangan menutupi menu bawah di HP
  devIndicators: false,
  allowedDevOrigins: ['127.0.0.1', 'localhost'],
};

export default nextConfig;
