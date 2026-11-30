import Link from "next/link";
import { useRouter } from "next/router";
import { useEffect, useMemo, useState } from "react";
import Layout from "./Layout";
import PropertyCard from "./PropertyCard";
import { Property } from "../types";
import { SITE, SITES, SiteId } from "../lib/site";
import type { PropertyGroupId } from "../lib/property-groups";

export type GroupedUnit = Property & { group: PropertyGroupId };
export type GroupSummary = { id: PropertyGroupId; label: string; site: SiteId; count: number };

type Props = {
  units: GroupedUnit[];
  groups: GroupSummary[];
};

/**
 * One page with every visible unit across both sites, grouped by market.
 * Units whose pages live on the other site link there. Hidden groups never
 * reach this page (see getGroupedProperties).
 */
export default function AllUnits({ units, groups }: Props) {
  const router = useRouter();
  const [selected, setSelected] = useState<PropertyGroupId | "all">("all");

  useEffect(() => {
    const q = typeof router.query.group === "string" ? router.query.group : "";
    if (groups.some((g) => g.id === q)) setSelected(q as PropertyGroupId);
  }, [router.query.group, groups]);

  const choose = (id: PropertyGroupId | "all") => {
    setSelected(id);
    router.replace(id === "all" ? "/properties" : `/properties?group=${id}`, undefined, { shallow: true, scroll: false });
  };

  const shownGroups = useMemo(
    () => groups.filter((g) => selected === "all" || g.id === selected),
    [groups, selected]
  );

  return (
    <Layout title="All units" description={`Every furnished stay managed by Precision — ${groups.map((g) => g.label).join(", ")}. Book direct.`}>
      <section className="max-w-7xl mx-auto px-5 sm:px-8 lg:px-10 pt-10 pb-16">
        <h1 className="text-3xl sm:text-4xl font-serif text-ocean-600 mb-2">All units</h1>
        <p className="text-sand-500 mb-6">
          {units.length} furnished {units.length === 1 ? "stay" : "stays"} managed by Precision. Book direct, or call or text (510) 822-7060.
        </p>

        {/* Group filter */}
        <div className="flex flex-wrap gap-2 mb-10">
          <button
            onClick={() => choose("all")}
            className={`px-4 py-2 rounded-full text-sm font-medium border transition-colors ${
              selected === "all" ? "bg-ocean-500 text-white border-ocean-500" : "border-sand-300 text-sand-600 hover:border-ocean-400"
            }`}
          >
            All ({units.length})
          </button>
          {groups.map((g) => (
            <button
              key={g.id}
              onClick={() => choose(g.id)}
              className={`px-4 py-2 rounded-full text-sm font-medium border transition-colors ${
                selected === g.id ? "bg-ocean-500 text-white border-ocean-500" : "border-sand-300 text-sand-600 hover:border-ocean-400"
              }`}
            >
              {g.label} ({g.count})
            </button>
          ))}
        </div>

        {shownGroups.length === 0 && (
          <p className="text-sand-500">No units to show right now. Call or text (510) 822-7060 and we&apos;ll find you a place.</p>
        )}

        {shownGroups.map((g) => {
          const external = g.site !== SITE.id;
          const groupUnits = units.filter((u) => u.group === g.id);
          return (
            <div key={g.id} className="mb-14">
              <div className="flex flex-wrap items-baseline justify-between gap-2 mb-5">
                <h2 className="text-2xl font-serif text-ocean-600">{g.label}</h2>
                {external && (
                  <a href={`${SITES[g.site].origin}/properties`} className="text-sm font-medium text-ocean-500 hover:text-coral-500">
                    Book on {SITES[g.site].name} &rarr;
                  </a>
                )}
              </div>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-8">
                {groupUnits.map((p, i) => (
                  <PropertyCard
                    key={p.id}
                    property={p}
                    priority={i < 3}
                    hrefBase={external ? SITES[g.site].origin : ""}
                  />
                ))}
              </div>
            </div>
          );
        })}

        <div className="mt-6 rounded-2xl bg-sand-50 border border-sand-200 p-6 text-center">
          <p className="font-semibold text-ocean-600 mb-1">Looking for a longer stay?</p>
          <p className="text-sm text-sand-500 mb-4">Monthly and insurance-housing stays are available at many of our units.</p>
          <Link href="/contact" className="inline-block bg-ocean-500 text-white px-6 py-3 rounded-full font-semibold text-sm hover:bg-ocean-600">
            Contact us
          </Link>
        </div>
      </section>
    </Layout>
  );
}
