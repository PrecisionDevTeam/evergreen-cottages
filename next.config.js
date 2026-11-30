/** @type {import('next').NextConfig} */

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' https://js.stripe.com",
      "frame-src https://js.stripe.com https://checkout.stripe.com https://www.openstreetmap.org",
      // Unit photos come from Hospitable's image CDN (src/lib/property-photos.ts).
      // blob: lets the booking card shrink ID photos in the browser before upload.
      "img-src 'self' data: blob: https://assets.hospitable.com https://hostaway-platform.s3.us-west-2.amazonaws.com https://images.unsplash.com",
      "connect-src 'self' https://api.stripe.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
    ].join("; "),
  },
];

module.exports = {
  reactStrictMode: true,
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "assets.hospitable.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "hostaway-platform.s3.us-west-2.amazonaws.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "images.unsplash.com",
        pathname: "/**",
      },
    ],
  },
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
  // Stay with Precision build (NEXT_PUBLIC_SITE_ID=precision): pages that only
  // make sense for Evergreen Cottages send guests to the Evergreen site.
  async redirects() {
    if ((process.env.NEXT_PUBLIC_SITE_ID || "").trim().toLowerCase() !== "precision") return [];
    const evergreen = "https://www.evergreencottagespensacola.com";
    const evergreenOnly = [
      "/services", "/shop", "/gift-cards", "/about", "/faq", "/gallery",
      "/stay/:path*", "/extend/:path*",
    ];
    return evergreenOnly.map((source) => ({
      source,
      destination: `${evergreen}${source}`,
      permanent: false,
    }));
  },
};
