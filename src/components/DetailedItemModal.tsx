import { useLocale } from "~/contexts/LocaleContext";
import { buildAppleMapsUrl, buildGoogleMapsUrl, buildGooglePlaceUrl } from "~/lib/trip-kit";
import FavoriteButton from "~/components/shared/FavoriteButton";
import AddToTripButton from "~/components/trip/AddToTripButton";
import { toTripPoi } from "~/lib/trips/to-trip-poi";
import type { FavoriteItem } from "~/lib/api/favorites";
import type { POIImageCredit } from "~/lib/api/types";
import ProgressiveImage from "./itinerary/ProgressiveImage";
import { GroundedBadge } from "./ui/GroundedBadge";
import { PlaceFacts } from "./poi/PlaceFacts";
import { useGetPlaceFacts } from "~/lib/api/place-intelligence";
import { useAuth } from "~/contexts/AuthContext";
import { Show, createSignal, For } from "solid-js";
import { lazyChunk } from "~/lib/lazyChunk";
import {
  X,
  Star,
  MapPin,
  Clock,
  DollarSign,
  Phone,
  Globe,
  Share2,
  Navigation,
  Wifi,
  Car,
  Coffee,
  Utensils,
} from "~/ui/icons";
const MapComponent = lazyChunk(() => import("~/components/features/Map/Map"));

// Union type for all possible item types
type DetailedItem = {
  type: "hotel" | "restaurant" | "activity" | "poi";
  /**
   * The persisted POI id, when the stop has been enriched. Absent before
   * enrichment lands, which is why everything keyed on it degrades quietly
   * rather than assuming it is there.
   */
  id?: string;
  name: string;
  /** The city the place is in, so a search for it by name finds the right one. */
  city?: string;
  latitude?: number;
  longitude?: number;
  category?: string;
  description_poi?: string;
  grounded?: boolean;
  address?: string;
  website?: string;
  opening_hours?: string;
  rating?: number;
  price_range?: string;
  cuisine_type?: string;
  distance?: number;
  amenities?: string[];
  phone_number?: string;
  budget?: string;
  duration?: string;
  timeToSpend?: string;
  /**
   * Pictures with their credits. Never render a URL from here without the
   * attribution and licence beside it — that is the condition the images are
   * offered under, not a nicety.
   */
  image_credits?: POIImageCredit[];
  priority?: number;
  tags?: string[];
};

interface DetailedItemModalProps {
  item: DetailedItem | null;
  isOpen: boolean;
  onClose: () => void;
  /** The place is already on a trip (an itinerary's own stop), so offer no add. */
  hideAddToTrip?: boolean;
}

const getTypeColor = (_type: string) => "text-primary";

const getTypeIcon = (type: string) => {
  switch (type) {
    case "hotel":
      return "🏨";
    case "restaurant":
      return "🍽️";
    case "activity":
      return "🎯";
    case "poi":
      return "📍";
    default:
      return "📍";
  }
};

const getRatingColor = (rating: number) => {
  if (rating >= 4.0) return "text-accent";
  if (rating >= 3.5) return "text-primary";
  return "text-muted-foreground";
};

const getPriceColor = (_priceRange: string) => "text-primary";

const getAmenityIcon = (amenity: string) => {
  const amenityLower = amenity.toLowerCase();
  if (amenityLower.includes("wifi") || amenityLower.includes("internet"))
    return <Wifi class="w-4 h-4" />;
  if (amenityLower.includes("parking") || amenityLower.includes("car"))
    return <Car class="w-4 h-4" />;
  if (amenityLower.includes("breakfast") || amenityLower.includes("coffee"))
    return <Coffee class="w-4 h-4" />;
  if (amenityLower.includes("restaurant") || amenityLower.includes("dining"))
    return <Utensils class="w-4 h-4" />;
  return null;
};

const openMaps = (url: string | null) => {
  if (!url) return;
  // noopener,noreferrer to match every other external link in the app; the
  // previous call omitted both and handed the opened tab window.opener.
  window.open(url, "_blank", "noopener,noreferrer");
};

export default function DetailedItemModal(props: DetailedItemModalProps) {
  const locale = useLocale();
  const { isAuthenticated } = useAuth();
  // GetPlaceFacts is authenticated, and a stop only has an id once enrichment
  // has patched it in, so this stays idle until both are true.
  const facts = useGetPlaceFacts(() => props.item?.id, { enabled: () => isAuthenticated() });
  // Writable derived state: back to the details tab whenever the modal opens
  // or shows a different item, and the tab buttons write over it in between.
  const [activeTab, setActiveTab] = createSignal<"details" | "map">((): "details" | "map" => {
    void props.isOpen;
    void props.item;
    return "details";
  });

  const handleShare = () => {
    if (navigator.share && props.item) {
      // share() rejects when the sheet is dismissed, which is not an error.
      navigator
        .share({
          title: props.item.name,
          text: props.item.description_poi || `Check out ${props.item.name}`,
          url: window.location.href,
        })
        .catch(() => {});
    } else {
      // Fallback to clipboard; a refused write has nowhere to be reported.
      navigator.clipboard.writeText(window.location.href).catch(() => {});
    }
  };

  // Null when the place has no usable coordinates, which is how an ungrounded
  // suggestion is expressed: it still shows, it just cannot be pointed at.
  const place = () => ({
    latitude: props.item?.latitude,
    longitude: props.item?.longitude,
    name: props.item?.name,
  });

  // Google is asked for the place by name, which opens its own page there:
  // reviews, photos, hours. That is what someone checking a stop wants, and
  // it needs no coordinates. The bare pin is the fallback for a place with
  // coordinates and no name worth searching.
  const googleUrl = () =>
    buildGooglePlaceUrl({ name: props.item?.name, city: props.item?.city }) ??
    buildGoogleMapsUrl(place());

  // The heart saves to the traveller's favourites, which needs an account and
  // a place Loci has stored. Without both there is nothing to save to, and no
  // heart: the old one only changed colour and kept nothing.
  const favoriteItem = (): FavoriteItem | undefined => {
    const item = props.item;
    if (!item?.id || !isAuthenticated()) return undefined;
    return {
      id: item.id,
      name: item.name,
      contentType: item.type === "hotel" || item.type === "restaurant" ? item.type : "poi",
      description: item.description_poi,
      cityName: item.city,
      latitude: item.latitude,
      longitude: item.longitude,
      rating: item.rating,
      category: item.category,
    };
  };

  return (
    <Show when={props.isOpen && props.item}>
      <div class="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 z-50">
        <div class="bg-card border border-border rounded-lg shadow-2xl max-w-4xl w-full max-h-[90vh] overflow-hidden flex flex-col">
          {/* Header */}
          <div class="flex items-center justify-between p-4 sm:p-6 border-b border-border">
            <div class="flex items-center gap-3 flex-1 min-w-0">
              <div class="flex items-center gap-2">
                <span class="text-2xl">{getTypeIcon(props.item!.type)}</span>
                <div class="min-w-0 flex-1">
                  <h2 class="text-xl sm:text-2xl font-bold text-foreground truncate">
                    {props.item!.name}
                  </h2>
                  <div class="flex items-center gap-2 mt-1 flex-wrap">
                    <span
                      class={`text-sm font-medium ${getTypeColor(props.item!.type)} capitalize`}
                    >
                      {props.item!.type}
                    </span>
                    <GroundedBadge grounded={props.item!.grounded} />
                    <Show when={props.item!.category}>
                      <span class="text-sm text-muted-foreground">• {props.item!.category}</span>
                    </Show>
                  </div>
                </div>
              </div>
            </div>
            <button
              onClick={() => props.onClose()}
              class="p-2 hover:bg-muted rounded-lg flex-shrink-0 text-muted-foreground hover:text-foreground"
            >
              <X class="w-5 h-5" />
            </button>
          </div>

          {/* Tabs */}
          <div class="flex border-b border-border">
            <button
              onClick={() => setActiveTab("details")}
              class={`flex-1 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${
                activeTab() === "details"
                  ? "border-primary text-primary"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              Details
            </button>
            <Show when={props.item!.latitude && props.item!.longitude}>
              <button
                onClick={() => setActiveTab("map")}
                class={`flex-1 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${
                  activeTab() === "map"
                    ? "border-primary text-primary"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                Map
              </button>
            </Show>
          </div>

          {/* Content */}
          <div class="flex-1 overflow-y-auto">
            <Show when={activeTab() === "details"}>
              <div class="p-4 sm:p-6 space-y-6">
                {/* Quick Stats */}
                <div class="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  <Show when={props.item!.rating}>
                    <div class="text-center">
                      <div
                        class={`flex items-center justify-center gap-1 ${getRatingColor(props.item!.rating!)}`}
                      >
                        <Star class="w-4 h-4 fill-current" />
                        <span class="font-semibold">{props.item!.rating}</span>
                      </div>
                      <p class="text-xs text-muted-foreground mt-1">Rating</p>
                    </div>
                  </Show>
                  <Show when={props.item!.price_range}>
                    <div class="text-center">
                      <div
                        class={`flex items-center justify-center gap-1 ${getPriceColor(props.item!.price_range!)}`}
                      >
                        <DollarSign class="w-4 h-4" />
                        <span class="font-semibold">{props.item!.price_range}</span>
                      </div>
                      <p class="text-xs text-muted-foreground mt-1">Price</p>
                    </div>
                  </Show>
                  <Show when={props.item!.distance}>
                    <div class="text-center">
                      <div class="flex items-center justify-center gap-1 text-muted-foreground">
                        <MapPin class="w-4 h-4" />
                        <span class="font-semibold">
                          {locale.formatDistance(props.item!.distance!)}
                        </span>
                      </div>
                      <p class="text-xs text-muted-foreground mt-1">Distance</p>
                    </div>
                  </Show>
                  <Show when={props.item!.timeToSpend || props.item!.duration}>
                    <div class="text-center">
                      <div class="flex items-center justify-center gap-1 text-muted-foreground">
                        <Clock class="w-4 h-4" />
                        <span class="font-semibold text-xs">
                          {props.item!.timeToSpend || props.item!.duration}
                        </span>
                      </div>
                      <p class="text-xs text-muted-foreground mt-1">Duration</p>
                    </div>
                  </Show>
                </div>

                {/* Pictures, each with the credit its licence requires */}
                <Show when={props.item!.image_credits?.length}>
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <For each={props.item!.image_credits}>
                      {(image) => (
                        <figure class="m-0">
                          <ProgressiveImage
                            src={image.url}
                            alt={props.item!.name}
                            seed={image.url}
                            class="w-full aspect-[4/3] rounded-lg overflow-hidden"
                          />
                          <figcaption class="text-xs text-muted-foreground mt-1">
                            <Show
                              when={image.source_page_url}
                              fallback={`${image.attribution} · ${image.licence}`}
                            >
                              <a
                                href={image.source_page_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                class="underline underline-offset-2"
                              >
                                {image.attribution}
                              </a>
                              {` · ${image.licence}`}
                            </Show>
                          </figcaption>
                        </figure>
                      )}
                    </For>
                  </div>
                </Show>

                <PlaceFacts facts={facts.data} />

                {/* Description */}
                <Show when={props.item!.description_poi}>
                  <div>
                    <h3 class="font-semibold text-foreground mb-2">About</h3>
                    <p class="text-muted-foreground leading-relaxed">
                      {props.item!.description_poi}
                    </p>
                  </div>
                </Show>

                {/* Contact Information */}
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Show when={props.item!.address}>
                    <div class="flex items-start gap-3">
                      <MapPin class="w-5 h-5 text-muted-foreground flex-shrink-0 mt-0.5" />
                      <div>
                        <p class="font-medium text-foreground">Address</p>
                        <p class="text-sm text-muted-foreground">{props.item!.address}</p>
                      </div>
                    </div>
                  </Show>
                  <Show when={props.item!.phone_number}>
                    <div class="flex items-start gap-3">
                      <Phone class="w-5 h-5 text-muted-foreground flex-shrink-0 mt-0.5" />
                      <div>
                        <p class="font-medium text-foreground">Phone</p>
                        <a
                          href={`tel:${props.item!.phone_number}`}
                          class="text-sm text-primary hover:underline"
                        >
                          {props.item!.phone_number}
                        </a>
                      </div>
                    </div>
                  </Show>
                  <Show when={props.item!.website}>
                    <div class="flex items-start gap-3">
                      <Globe class="w-5 h-5 text-muted-foreground flex-shrink-0 mt-0.5" />
                      <div>
                        <p class="font-medium text-foreground">Website</p>
                        <a
                          href={props.item!.website}
                          target="_blank"
                          rel="noopener noreferrer"
                          class="text-sm text-primary hover:underline"
                        >
                          Visit Website
                        </a>
                      </div>
                    </div>
                  </Show>
                  <Show when={props.item!.opening_hours}>
                    <div class="flex items-start gap-3">
                      <Clock class="w-5 h-5 text-muted-foreground flex-shrink-0 mt-0.5" />
                      <div>
                        <p class="font-medium text-foreground">Hours</p>
                        <p class="text-sm text-muted-foreground">{props.item!.opening_hours}</p>
                      </div>
                    </div>
                  </Show>
                </div>

                {/* Amenities/Tags */}
                <Show when={props.item!.amenities && props.item!.amenities.length > 0}>
                  <div>
                    <h3 class="font-semibold text-foreground mb-3">Amenities</h3>
                    <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      <For each={props.item!.amenities}>
                        {(amenity: string) => (
                          <div class="flex items-center gap-2 text-sm text-muted-foreground">
                            {getAmenityIcon(amenity) || (
                              <div class="w-2 h-2 bg-accent rounded-full" />
                            )}
                            <span>{amenity}</span>
                          </div>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>

                <Show when={props.item!.tags && props.item!.tags.length > 0}>
                  <div>
                    <h3 class="font-semibold text-foreground mb-3">Tags</h3>
                    <div class="flex flex-wrap gap-2">
                      <For each={props.item!.tags}>
                        {(tag: string) => <span class="loci-chip loci-chip--muted">{tag}</span>}
                      </For>
                    </div>
                  </div>
                </Show>
              </div>
            </Show>

            <Show when={activeTab() === "map" && props.item!.latitude && props.item!.longitude}>
              <div class="h-96 sm:h-[500px]">
                <MapComponent
                  center={[props.item!.longitude!, props.item!.latitude!]}
                  zoom={15}
                  minZoom={10}
                  maxZoom={22}
                  // Small single-place map: a pitched 3D camera looks odd here.
                  enable3D={false}
                  pointsOfInterest={[
                    {
                      id: props.item!.name, // Fallback ID
                      name: props.item!.name,
                      latitude: props.item!.latitude!,
                      longitude: props.item!.longitude!,
                      category: props.item!.category || "",
                    },
                  ]}
                />
              </div>
            </Show>
          </div>

          {/* Footer Actions */}
          <div class="border-t border-border p-4 sm:p-6">
            <div class="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
              <div class="flex gap-2">
                <Show when={favoriteItem()}>
                  {(item) => <FavoriteButton item={item()} size="md" />}
                </Show>
                <Show
                  when={
                    !props.hideAddToTrip && props.item?.type !== "hotel"
                      ? toTripPoi(props.item)
                      : undefined
                  }
                >
                  {(tripPoi) => <AddToTripButton poi={tripPoi()} size="md" />}
                </Show>
                <button
                  onClick={handleShare}
                  class="flex items-center gap-2 px-4 py-2 bg-muted text-muted-foreground hover:bg-muted/80 rounded-lg text-sm font-medium transition-colors"
                >
                  <Share2 class="w-4 h-4" />
                  Share
                </button>
              </div>
              <Show when={googleUrl()}>
                <div class="flex gap-2">
                  <button
                    onClick={() => openMaps(googleUrl())}
                    class="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground hover:bg-primary/90 rounded-lg text-sm font-medium transition-colors"
                  >
                    <Navigation class="w-4 h-4" />
                    Google Maps
                  </button>
                  <Show when={buildAppleMapsUrl(place())}>
                    <button
                      onClick={() => openMaps(buildAppleMapsUrl(place()))}
                      class="flex items-center gap-2 px-4 py-2 bg-muted text-muted-foreground hover:bg-muted/80 rounded-lg text-sm font-medium transition-colors"
                    >
                      <MapPin class="w-4 h-4" />
                      Apple Maps
                    </button>
                  </Show>
                </div>
              </Show>
            </div>
          </div>
        </div>
      </div>
    </Show>
  );
}
