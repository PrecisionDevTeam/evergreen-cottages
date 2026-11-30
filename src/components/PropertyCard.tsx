import Link from "next/link";
import { Property } from "../types";
import ImageCarousel from "./ImageCarousel";

type Props = {
  property: Property;
  priority?: boolean;
  comparing?: boolean;
  onToggleCompare?: (id: number) => void;
  isFavorite?: boolean;
  onToggleFavorite?: (id: number) => void;
  recentBookings?: number;
  availability?: { nights: number; nightly: number; total: number; checkIn?: string; checkOut?: string; guests?: number } | null;
  /** Origin of the other site when this unit's page lives there (e.g. Evergreen units on Stay with Precision). */
  hrefBase?: string;
};

export default function PropertyCard({ property, priority = false, comparing, onToggleCompare, isFavorite, onToggleFavorite, recentBookings, availability, hrefBase = "" }: Props) {
  const href =
    hrefBase +
    (availability?.checkIn && availability?.checkOut
      ? `/properties/${property.id}?checkIn=${availability.checkIn}&checkOut=${availability.checkOut}${availability.guests ? `&guests=${availability.guests}` : ""}`
      : `/properties/${property.id}`);

  return (
    <Link
      href={href}
      className="group block card-lift fade-in-up"
    >
      <div className="aspect-[3/2] bg-sand-200 relative overflow-hidden rounded-2xl">
        <ImageCarousel
          images={property.images.slice(0, 8)}
          alt={property.name}
          priority={priority}
        />
        {/* Gradient overlay at bottom */}
        <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/40 to-transparent pointer-events-none" />

        {/* Price badge */}
        <div className="absolute bottom-3 left-3 text-white">
          {!availability && <span className="text-xs text-white/70">from </span>}
          <span className="text-lg font-serif">${availability ? availability.nightly : property.base_price || 65}</span>
          <span className="text-xs text-white/70 ml-0.5">/night</span>
        </div>

        {/* Tags */}
        <div className="absolute top-3 left-3 flex gap-1.5">
          {availability && (
            <span className="bg-evergreen-500/90 text-white text-[10px] uppercase tracking-wider px-2.5 py-1 rounded-full font-semibold backdrop-blur-sm">
              Available
            </span>
          )}
          {property.pets_allowed && (
            <span className="bg-ocean-500/90 text-white text-[10px] uppercase tracking-wider px-2.5 py-1 rounded-full font-semibold backdrop-blur-sm">
              Pets OK
            </span>
          )}
          {(property.person_capacity || 2) >= 4 && (
            <span className="bg-coral-500/90 text-white text-[10px] uppercase tracking-wider px-2.5 py-1 rounded-full font-semibold backdrop-blur-sm">
              {property.person_capacity} guests
            </span>
          )}
        </div>

        {/* Favorite heart */}
        {onToggleFavorite && (
          <button
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); onToggleFavorite(property.id); }}
            className={`absolute top-3 right-3 w-10 h-10 rounded-full flex items-center justify-center transition-all shadow-sm z-10 ${
              isFavorite
                ? "bg-coral-500 text-white"
                : "bg-white/80 text-sand-400 backdrop-blur-sm hover:bg-white hover:text-coral-500"
            }`}
            aria-label={isFavorite ? "Remove from favorites" : "Add to favorites"}
          >
            <svg className="w-4 h-4" fill={isFavorite ? "currentColor" : "none"} stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
            </svg>
          </button>
        )}

        {/* Compare checkbox */}
        {onToggleCompare && (
          <button
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); onToggleCompare(property.id); }}
            className={`absolute top-3 ${onToggleFavorite ? "right-14" : "right-3"} w-10 h-10 rounded-full flex items-center justify-center transition-all shadow-sm z-10 ${
              comparing
                ? "bg-ocean-500 text-white"
                : "bg-white/80 text-sand-400 backdrop-blur-sm hover:bg-white"
            }`}
            aria-label={comparing ? "Remove from comparison" : "Add to comparison"}
          >
            {comparing ? (
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
              </svg>
            ) : (
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
            )}
          </button>
        )}
      </div>

      <div className="pt-4 pb-2">
        <h3 className="font-serif text-lg text-ocean-500 group-hover:text-coral-500 transition-colors leading-snug mb-2">
          {property.name}
        </h3>
        <div className="flex items-center text-sm text-sand-500">
          <span>{property.person_capacity || 2} guests</span>
          <span className="mx-2 text-sand-300">&bull;</span>
          <span>{property.bathrooms_number || 1} bath</span>
          {property.bedrooms_number ? (
            <>
              <span className="mx-2 text-sand-300">&bull;</span>
              <span>{property.bedrooms_number} bed</span>
            </>
          ) : null}
        </div>
        {availability ? (
          <p className="text-xs text-evergreen-600 font-medium mt-1.5">
            ${availability.total} for {availability.nights} night{availability.nights > 1 ? "s" : ""} with cleaning, before tax
          </p>
        ) : recentBookings ? (
          <p className="text-xs text-coral-500 font-medium mt-1.5">
            Popular this month
          </p>
        ) : null}
      </div>
    </Link>
  );
}
