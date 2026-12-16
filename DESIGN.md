# Loci web design system

Loci is a modern field guide for travel recommendations and editable adventures. The product should feel observant, grounded, and useful outdoors—not like a generic AI dashboard. Brand line: **"Explore your way."**

Quality bar: **Flighty-class polish** (fluid motion, map as a living surface, calm density, native-feeling micro-interactions) expressed through **Loci's own theme**—not flight-tracker UI, not purple AI chrome, not Expo defaults.

## Visual language

Dark-first, cinematic but calm: an obsidian ground lit by one warm coral signal, the way the approved art lights a city at dusk. Light (cream) is a full appearance, not an afterthought.

- **Obsidian** `#11161D` ground, **graphite** `#1B222D` cards and **cream** `#F7F2EA` text in dark; **cream** `#FBF6EF` ground, white cards and **ink** `#151B23` text in light.
- **Signal coral** is the one action colour: `#F47B5E` on dark (obsidian label), deep coral `#B8452E` on light (white label). Bright coral is never text on a light ground.
- **Lantern** (warm `#FBB97D` / `#9B5B17`) marks discovery, in-season and achievements; **holo** (cool steel `#7A9CC2` / `#3F6A93`) marks info, spatial data and routes. Status: destructive and success tokens.
- The **brand gradient** (peach → coral → deep coral) belongs to the mark and to one accent word in a hero headline—never body text, never a button fill.
- `Outfit` for display headings and brand moments (its rounded geometry is the wordmark's), `DM Sans` for interface copy, and `Space Mono` for coordinates, route numbers, evidence, and status labels.
- Hero bands (`.loci-hero`) and the footer are obsidian in **both** appearances, and inside a hero every token takes its dark value.
- Cartographic contours, route lines, survey rings and field-note labels are the recurring motifs. No glassmorphism beyond the nav's one blur.
- Surfaces are mostly flat with a visible one-pixel border. Use shadows only to establish navigation, overlays, or hover lift.
- The single brand system is `loci`; light, dark, and system are appearance modes. With nothing saved, the app opens dark.
- The mascot (`src/components/brand/Mascot.tsx`) appears where it earns it—empty, offline, error, welcome—and is decorative there: the sentence beside it carries the meaning. Assets and states: `public/images/brand/README.md`.
- **3D mascot (BRD-001 in `BACKLOG.md`; in production by the owner's call, 2026-11-13).** The one exception to the flat mascot: on the web, the landing "Your guide" slot and the desktop sign-in aside show the mascot as a real-time 3D model; on iOS, every build shows it above a smaller lockup on the login screen. It is the existing mascot in 3D, never a redesign. The flat `mascot.webp` is the first paint and the fallback, and stays under reduced motion, Save-Data, Low Power Mode, no WebGL or a model that fails to load. Its lights take `--lantern` (key) and `--holo` (rim) at their dark-appearance values in both appearances: those are the bright ones, and a light is a light, not a surface. The first paint in those slots is a still rendered from the model itself (`tools/brand/mascot-still.mjs`), so the canvas replaces an identical picture rather than the clay render. Motion is data in `design/mascot-motion.json`: a breath on the 4s mascot bob, eyes and a small body turn toward the pointer, a blink every 4–7s and a slow pulse on the amber nav rings. Kept to those screens. Mechanics: `docs/MASCOT_3D.md`.

All values live in `src/styles/themes.css` (HSL, with the contrast of every text pair noted); JS-side colours in `src/lib/theme-colors.ts`.

## Product hierarchy

The primary journeys are Discover, Nearby, Trips, and Ask Loci. Favorites, recents, lists, travel profiles, contribution, and settings support those journeys and live in the account field kit.

Recommendation cards should communicate:

1. what the place is;
2. why it fits;
3. how current or trustworthy the facts are;
4. the next useful action—keep, add to a trip, replace, or dismiss.

## Map language

- Basemap follows light/dark appearance; markers and routes carry the earthy day scale in `LOCI_DAY_COLORS` (coral first), never Mapbox defaults.
- Clusters use deep coral `#AE3722`, not generic blue. The dark globe's fog and space are obsidian.
- Popups are field notes: title, category, rating/time/budget, optional dog-friendly label—no emoji badges.
- Route lines draw in with a short opacity settle; selection enlarges the mark and flies the camera.
- On spatial journeys (Nearby, itinerary, trip editor), map can be **hero**—full bleed or dominant panel—not only an inset utility.

## Chat composition

- User messages: compact primary bubbles.
- Assistant text: flat card bubble; **structured results live outside the bubble** in `.loci-card` / editorial stream—not nested glass stacks.
- Floating chat and full `/chat` share the same bubble, composer, and embed materials.
- Streaming: quiet phase rail + progressive card arrival; no emoji-as-navigation in quick prompts.

## Motion vocabulary

| Token             | Use                     | Default            |
| ----------------- | ----------------------- | ------------------ |
| `resultArrive`    | Card/list stagger       | 400ms, ease-enter  |
| `selectionSettle` | Map/list selection      | 250ms, ease-settle |
| `routeDraw`       | Route line appear       | 800ms opacity      |
| `sheetPresent`    | Overlays, split toggles | 320ms              |
| `press`           | Buttons, tappable cards | scale 0.98         |

Base tokens: press 150ms, component 220ms, screen 320ms. Mascot idle is a 4s, 2px bob.

Respect `prefers-reduced-motion`: disable stagger, route draw, scale press, pulses, skeleton shimmer and the mascot bob (the guard sits at the end of `animations.css`).

CSS: `--motion-*`, `--ease-*` in `motion-tokens.css`; stagger in `animations.css`.

## Place hero (dashboard)

The signed-in dashboard opens on the place it is about: where the traveller stands (only when location is already granted), else today's or the next trip's city, else the profile city. With none, a slim "Use my location" band asks nothing until tapped. There is no stand-in city.

- **Full bleed, 44svh (320–520px).** Paint order: the photo's dominant colour, the server's pre-blurred photo fading in over 320ms (none under reduced motion), then an obsidian scrim weighted to the bottom. Obsidian in both appearances, like every hero band. Without a photo: obsidian with the contour grid.
- **The one blur exception.** The city photo is blurred on the server when it is baked, so the client never runs `filter` or `backdrop-filter`. The credit says "(blurred)".
- **Title font.** The city name is set in **Sofia Sans Extra Condensed 800**, upper case, self-hosted as a 5.7 KB subset (`public/fonts/`, OFL): space to colon, A–Z, the middle dot, Latin-1 capitals except ×, en dash and the curly apostrophe (`pyftsubset --unicodes="U+0020-003A,U+0041-005A,U+00B7,U+00C0-00D6,U+00D8-00DE,U+2013,U+2019"`). If any glyph of a name is missing (ŁÓDŹ), the whole title is set in Outfit 700 instead (`fitsTitleFont`), so one title never mixes two faces. Keep the subset and `TITLE_RANGES` in `lib/dashboard/place-hero.ts` in step.
- **Under the title:** region and country, the date and local time at the place (time hidden when the zone is unknown), coordinates in Space Mono. Current temperature bottom right, when the provider has it. Photo credit and the weather provider's mark along the bottom edge; their terms require both.
- **The days ahead:** one row per day, each a lantern low-to-high bar on a scale shared by the whole week, a dot on today's bar for the temperature now, a holo rain tick with its percentage (hidden under 20%), and one best day with a coral "Plan {weekday date}" that fills the question box. Days are read in the place's time zone.
- **Worth seeing:** one large and four small credited pictures, hidden with fewer than three; distance and bearing only when the hero is about where the traveller stands. **What it eats:** a typographic list, never cards; a city the server has not written up yet shows "See what {city} eats", because writing it costs a model call.
- **Avoid:** glass weather cards, a grid of one icon per day, gradient text, a big-number-plus-stats block, identical card grids, parallax or animated weather, generated "vibrant city" blurbs, live CSS blur.

## Surface materials

| Class                    | When                                                                           |
| ------------------------ | ------------------------------------------------------------------------------ |
| `.loci-card`             | Default content container (flat + border)                                      |
| `.loci-card-interactive` | Tappable POI/trip/list rows                                                    |
| `.island-panel`          | **One** floating overlay (nav sheet, map toggle, chat widget)—not stacked blur |
| `.trust-chip`            | Why-this-stop / rationale                                                      |

Avoid `.glass-panel` + `backdrop-blur-xl` nesting. Legacy `.glass-panel` maps to flat card styling in base.css.

## Interaction rules

- Prefer direct manipulation and progressive updates. Streaming results should appear as they arrive.
- Every interactive control needs a visible focus state and a minimum 44px mobile target.
- Motion is limited to route drawing, result arrival, and small state transitions; respect reduced-motion preferences.
- Avoid decorative gradients, excessive pills, nested card stacks, emoji-as-navigation, rainbow map day dots, hardcoded blue SaaS chrome, and fake metrics.

## Anti-patterns (Flighty-quality / Loci-theme)

- Purple-on-white or indigo AI dashboard themes
- Mapbox default blue clusters and rainbow itinerary pins
- Emoji in nav, quick prompts, or map popups
- Dual chat quality (rich `/chat` vs plain floating widget)
- Nested `backdrop-blur` panels inside chat bubbles

## Trust and learning

- Explain recommendation rationale near the recommendation (`WhyThisStop` / `.trust-chip`).
- Keep private personalization and aggregate quality contribution as separate controls.
- Make learned taste traits inspectable and resettable.
- Community place facts show confidence, contributor count, verification date, and expiry.

## Native parity

Implementation-ready SwiftUI + Jetpack Compose guidance: [docs/NATIVE_DESIGN.md](docs/NATIVE_DESIGN.md).
