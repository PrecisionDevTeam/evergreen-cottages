import { GetServerSideProps } from "next";
import { SITE } from "../lib/site";

// Per-site robots.txt (replaces public/robots.txt, which pointed both sites
// at one sitemap — and at the wrong domain).
function Robots() {
  return null;
}

export const getServerSideProps: GetServerSideProps = async ({ res }) => {
  const body = [
    "User-agent: *",
    "Allow: /",
    "Disallow: /api/",
    "Disallow: /stay/",
    "Disallow: /extend/",
    "Disallow: /booking/",
    "",
    `Sitemap: ${SITE.origin}/sitemap.xml`,
    "",
  ].join("\n");

  res.setHeader("Content-Type", "text/plain");
  res.setHeader("Cache-Control", "public, s-maxage=86400, stale-while-revalidate");
  res.write(body);
  res.end();

  return { props: {} };
};

export default Robots;
