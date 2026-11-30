import Image from "next/image";
import Link from "next/link";
import Layout from "./Layout";
import { SITE, SITES, SiteId } from "../lib/site";
import type { PropertyGroupId } from "../lib/property-groups";

export type HomeGroup = {
  id: PropertyGroupId;
  label: string;
  site: SiteId;
  count: number;
  image: string | null;
};

type Props = { groups: HomeGroup[] };

/** Home page for the Stay with Precision site: one card per visible group. */
export default function PrecisionHome({ groups }: Props) {
  const total = groups.reduce((sum, g) => sum + g.count, 0);
  return (
    <Layout description={SITE.tagline}>
      <section className="max-w-7xl mx-auto px-5 sm:px-8 lg:px-10 pt-12 pb-10 text-center">
        <h1 className="text-4xl sm:text-5xl font-serif text-ocean-600 mb-4">{SITE.name}</h1>
        <p className="text-lg text-sand-500 max-w-2xl mx-auto mb-8">
          {total} furnished {total === 1 ? "stay" : "stays"} managed by Precision. Short trips, work stays and insurance housing. Book direct for the best rate.
        </p>
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <Link href="/properties" className="bg-ocean-500 text-white px-8 py-4 rounded-full font-semibold hover:bg-ocean-600 transition-all">
            See all units
          </Link>
          <a href="tel:+15108227060" className="border border-ocean-500 text-ocean-500 px-8 py-4 rounded-full font-semibold hover:bg-ocean-50 transition-all">
            Call or text (510) 822-7060
          </a>
        </div>
      </section>

      <section className="max-w-7xl mx-auto px-5 sm:px-8 lg:px-10 pb-20">
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-8">
          {groups.map((g) => {
            const external = g.site !== SITE.id;
            const href = external ? SITES[g.site].origin : `/properties?group=${g.id}`;
            const card = (
              <>
                <div className="aspect-[3/2] bg-sand-200 relative overflow-hidden rounded-2xl mb-3">
                  {g.image && (
                    <Image src={g.image} alt={g.label} fill sizes="(max-width: 640px) 100vw, 33vw" className="object-cover group-hover:scale-105 transition-transform duration-500" />
                  )}
                </div>
                <h2 className="text-xl font-serif text-ocean-600">{g.label}</h2>
                <p className="text-sm text-sand-500">
                  {g.count} {g.count === 1 ? "unit" : "units"}
                  {external ? ` · on ${SITES[g.site].name}` : ""}
                </p>
              </>
            );
            return external ? (
              <a key={g.id} href={href} className="group block">{card}</a>
            ) : (
              <Link key={g.id} href={href} className="group block">{card}</Link>
            );
          })}
        </div>
      </section>
    </Layout>
  );
}
