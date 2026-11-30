import { GetServerSideProps } from "next";
import { getGroupedProperties } from "../lib/db";
import { SITE } from "../lib/site";

// Each site lists only its own pages and unit pages (hidden groups and hidden
// units are left out). Origins are hardcoded per site in src/lib/site.ts.
const STATIC_PAGES: Record<typeof SITE.id, string[]> = {
  evergreen: ["", "/properties", "/services", "/about", "/contact", "/faq", "/gallery"],
  precision: ["", "/properties", "/contact"],
};

function Sitemap() {
  return null;
}

export const getServerSideProps: GetServerSideProps = async ({ res }) => {
  const properties = await getGroupedProperties({ site: SITE.id });

  const staticPages = STATIC_PAGES[SITE.id];

  const propertyPages = properties.map(
    (p) => `/properties/${p.id}`
  );

  const allPages = [...staticPages, ...propertyPages];
  const today = new Date().toISOString().split("T")[0];

  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${allPages
  .map(
    (path) => `  <url>
    <loc>${SITE.origin}${path}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${path === "" ? "weekly" : path.startsWith("/properties/") ? "daily" : "monthly"}</changefreq>
    <priority>${path === "" ? "1.0" : path === "/properties" ? "0.9" : path.startsWith("/properties/") ? "0.8" : "0.6"}</priority>
  </url>`
  )
  .join("\n")}
</urlset>`;

  res.setHeader("Content-Type", "text/xml");
  res.setHeader("Cache-Control", "public, s-maxage=86400, stale-while-revalidate");
  res.write(sitemap);
  res.end();

  return { props: {} };
};

export default Sitemap;
