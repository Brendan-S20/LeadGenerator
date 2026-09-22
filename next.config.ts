import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  typedRoutes: true,
  async headers() {
    // ADR-0008 decision 4 parity for the operator console (compliance F4,
    // 2026-09-22): noindex and no-store are part of the gate, not decoration,
    // and they ride every /control/ops response, admitted or refused.
    return [
      {
        source: "/control/ops/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Cache-Control", value: "no-store, private" },
        ],
      },
      {
        source: "/control/ops",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Cache-Control", value: "no-store, private" },
        ],
      },
    ];
  },
};

export default config;
