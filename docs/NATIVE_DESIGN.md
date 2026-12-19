# Loci native design (SwiftUI + Jetpack Compose)

Implementation-ready parity guide for iOS and Android. Web SSOT: [DESIGN.md](../DESIGN.md).

Quality bar: **Flighty-class** motion and density, **Loci "Explore your way"** theme (obsidian / cream / signal coral, dark-first). Not flight-tracker UI, not purple AI chrome, not Expo defaults. Native chrome stays native: system tab bar, sheets and navigation, tinted coral.

---

## 1. Color tokens

HSL source matches web `src/styles/themes.css`; the sRGB below is that HSL
converted, so web and native render the same pixels. Dark is the flagship
appearance and what the app shows with nothing saved.

### Light

| Token             | HSL         | sRGB      | Use                                |
| ----------------- | ----------- | --------- | ---------------------------------- |
| `background`      | 35 60% 96%  | `#FBF6EF` | Screen base (cream)                |
| `foreground`      | 214 25% 11% | `#151B23` | Primary text (ink)                 |
| `card`            | 0 0% 100%   | `#FFFFFF` | Surfaces                           |
| `primary`         | 10 60% 45%  | `#B8452E` | Actions, selection; white label    |
| `secondary`       | 35 40% 91%  | `#F1EADF` | Chips, inactive fills              |
| `muted`           | 35 41% 92%  | `#F3ECE2` | Subtle fills                       |
| `mutedForeground` | 215 12% 40% | `#5A6472` | Secondary text                     |
| `accent`          | 12 87% 66%  | `#F47B5D` | Fills and marks only, never text   |
| `lantern`         | 31 74% 35%  | `#9B5B17` | Discovery, in-season, achievements |
| `holo`            | 209 40% 41% | `#3F6A92` | Info, spatial data, routes         |
| `success`         | 150 59% 30% | `#1F7A4D` | Confirmations                      |
| `destructive`     | 2 63% 43%   | `#B32D29` | Errors                             |
| `border`          | 34 30% 85%  | `#E4DACD` | 1px edges                          |

### Dark

| Token             | HSL         | sRGB      | Use                                |
| ----------------- | ----------- | --------- | ---------------------------------- |
| `background`      | 215 26% 9%  | `#11161D` | Screen base (obsidian)             |
| `foreground`      | 37 45% 94%  | `#F7F1E9` | Primary text (cream)               |
| `card`            | 215 25% 14% | `#1B222D` | Surfaces (graphite)                |
| `primary`         | 12 87% 66%  | `#F47B5D` | Actions, selection; obsidian label |
| `secondary`       | 213 23% 18% | `#232D38` | Chips, raised fills (steel)        |
| `muted`           | 215 24% 15% | `#1D252F` | Subtle fills                       |
| `mutedForeground` | 213 12% 68% | `#A4ACB7` | Secondary text                     |
| `accent`          | 19 90% 74%  | `#F8A781` | Peach highlight                    |
| `lantern`         | 29 94% 74%  | `#FBBB7E` | Discovery, in-season, achievements |
| `holo`            | 212 37% 62% | `#7A9CC2` | Info, spatial data, routes         |
| `success`         | 150 43% 51% | `#4CB882` | Confirmations                      |
| `destructive`     | 2 83% 65%   | `#F0615C` | Errors                             |
| `border`          | 214 21% 21% | `#2A3441` | 1px edges                          |

Brand gradient (the mark only, never text or button fills):
`#F9A47C → #F68667 → #E8735D → #D2645A → #C25A52`, top to bottom.

Bright coral is never text on a light ground (2.5:1 on cream). Hero bands and
the launch screen are obsidian in both appearances.

### Map day palette (itinerary pins + routes)

Same order as web `LOCI_DAY_COLORS` in `src/lib/theme-colors.ts`:

`#e2664a`, `#2f7d6e`, `#b07a2a`, `#7a5ca8`, `#4a7cb0`, `#8c6248`, `#5e8c3a`, `#a34f72`

Indexed as web does: `colors[day % 8]` with the server's 1-based day, so Day 1
is `#2f7d6e`; a list with no days is day 0, `#e2664a`.

Cluster color: `#AE3722` (web `LOCI_MAP_CLUSTER_COLOR`). Ungrouped: `#6e7a82` (web `LOCI_MAP_UNGROUPED_COLOR`).

---

## 2. Typography

| Role                  | Web        | iOS                                     | Android                               |
| --------------------- | ---------- | --------------------------------------- | ------------------------------------- |
| Display / brand       | Outfit     | `Font.custom("Outfit", …)`, bundled TTF | `FontFamily(Font(R.font.outfit))`     |
| UI body               | DM Sans    | DM Sans                                 | `FontFamily(Font(R.font.dm_sans))`    |
| Coords / seq / status | Space Mono | Space Mono                              | `FontFamily(Font(R.font.space_mono))` |

Outfit is OFL (vendored with its licence in `tools/brand/fonts/`). It replaces
Fraunces: its rounded geometry is the wordmark's.

### Scale (iOS Dynamic Type / Compose `sp`)

| Style      | Size  | Weight   | Font                           |
| ---------- | ----- | -------- | ------------------------------ |
| `display`  | 34–40 | Semibold | Outfit                         |
| `title`    | 22–28 | Semibold | Outfit                         |
| `headline` | 17–20 | Medium   | DM Sans                        |
| `body`     | 15–17 | Regular  | DM Sans                        |
| `caption`  | 12–13 | Regular  | DM Sans                        |
| `coord`    | 10–11 | Medium   | Space Mono, uppercase tracking |

---

## 3. Spacing & radius

| Token          | Value                      |
| -------------- | -------------------------- |
| `radius`       | 12.8pt / 12.8dp (`0.8rem`) |
| `radiusHero`   | 14.4pt                     |
| Min tap target | 44×44                      |
| Screen padding | 16 mobile / 24 tablet      |
| Card padding   | 16–20                      |

Elevation: **flat + 1px border**. Shadow only for floating island panels and nav.

---

## 4. Motion

| Name              | Duration | Curve                                | Use                     |
| ----------------- | -------- | ------------------------------------ | ----------------------- |
| `resultArrive`    | 400ms    | ease-out (0.16, 1, 0.3, 1)           | List/card stagger       |
| `selectionSettle` | 250ms    | ease-out (0.22, 1, 0.36, 1)          | Map↔list selection      |
| `routeDraw`       | 800ms    | linear opacity                       | Route line appear       |
| `sheetPresent`    | 320ms    | spring (iOS) / `FastOutSlowInEasing` | Bottom sheet, chat      |
| `mascotIdle`      | 4s loop  | ease-in-out, 2pt bob                 | Mascot on empty/welcome |
| `press`           | 150ms    | scale 0.98                           | Buttons, cards          |

**Reduce Motion:** disable stagger, route draw, scale press and the mascot bob; keep opacity fades ≤200ms.

### iOS

- SwiftUI: `.animation(.spring(response: 0.35, dampingFraction: 0.86), value:)` for selection
- UIKit haptics: `.light` on pin select, `.medium` on add-to-trip

### Android

- Compose: `animateFloatAsState`, `AnimatedVisibility`, `Modifier.graphicsLayer { scaleX/scaleY }`
- `HapticFeedbackConstants.KEYBOARD_TAP` on selection

---

## 5. Component catalog

### Tab bar / primary nav

- Four journeys: Discover, Nearby, Trips, Ask Loci
- Active: `secondary` fill + `foreground` label
- iOS: `TabView` or custom tab bar; Android: `NavigationBar` (Material 3, **not** default purple — theme `LociTheme`)

### Field card (`LociCard`)

- Background `card`, border `border`, radius `radius`
- Interactive: border darkens to `primary/35` on press; no nested shadows

### Stop card

- Seq number in Space Mono circle (terracotta border)
- Title Fraunces; category DM Sans caption
- Trust chip below description

### Chat bubble vs embed

- **User:** compact `primary` bubble
- **Assistant text:** flat `card` bubble
- **Structured results:** full-width `LociCard` **outside** bubble (itinerary stream, POI lists)

### Composer

- Flat top border; textarea + primary send button (44dp)
- Stop button replaces send while streaming

### Map pin + route

- Circle marker, white stroke, day color fill, Space Mono label
- Selected: stroke 4pt, radius +4
- Route: dashed line, day color, `routeDraw` opacity

### Trust chip

- Border `primary/20`, fill `primary/5`, Sparkles icon, “Why this:” label

### Empty / error

- Where the moment earns it (saved, trips, lists, recents, no results, offline, error): the mascot in its state pose, decorative (hidden from VoiceOver/TalkBack — the title says what happened)
- Everywhere else: centered icon (Lucide → SF Symbol / Material icon map)
- Outfit title + DM Sans subtitle; single primary CTA

### Upgrade prompt

- Flat card, accent border, no gradient hero

### Place hero (dashboard / Discover)

Web shipped it first (`DESIGN.md`, "Place hero"); native follows the same rules.

- **Data:** `GetPlaceBrief` (proto v5.63.0) by `device`, `city_id` (UUID only) or `city_name` + optional two-letter `country_code`; always send `device_time_zone`. `GetPlaceHighlights` by the brief's `city.id`, never by coordinates. `GetCityGastronomy(cached_only: true)`: `NotFound` means "not written yet", so show the button that asks without `cached_only`. `Unimplemented` from either place RPC means the switch is off: render the old layout.
- **Tiers:** device (only if permission is already granted; never prompt on load) → today's trip day city, else an upcoming trip → profile city → none.
- **Hero:** full bleed, ~44% of the screen height. Dominant colour first, then the pre-blurred photo (iOS `AsyncImage`, Android Coil) — no runtime blur — then an obsidian scrim. Title: the bundled Sofia Sans Extra Condensed 800 subset, upper case; any missing glyph sets the whole title in Outfit 700. iOS: `Font.custom(..., relativeTo: .largeTitle)`, `lineLimit(2)`, `minimumScaleFactor`.
- **Credits:** photo author + licence + "(blurred)", linked to the source page; the weather provider's dark logo linked to its legal page. Both are required.
- **Days ahead:** range bars on one shared scale (iOS `Canvas`/`GeometryReader`, Compose `Canvas`), today's dot for the current temperature, rain ticks hidden under 20%, one best day: least rain in 10% bands, then the high nearest 22°C, then the earliest. Read dates in `city.time_zone`; never assume `daily[0]` is today.
- **Degraded states:** no `current` hides the temperature; no photo is obsidian with the contour grid; `weather_is_estimated` marks the days ("estimated" beside their heading) and adds "Estimated weather" to the hero only when there is no `current`; fewer than 3 highlights hides the section.
- **Highlights images:** Commons originals can be megabytes. Ask `upload.wikimedia.org/.../thumb/...` for a standard width (500 or 960); Commons refuses other widths.

#### Android (Jetpack Compose) spec

Written from what shipped: web in loci-client #155 and iOS in loci-ios #139
(loci-client #154 phases 5 and 6). Where this section and the shipped code
disagree, the shipped code wins; fix this section. The pure rules have one
reference implementation per platform, and Android ports their test vectors
rather than inventing new ones:

| Rule set                                                        | Web                                 | iOS                                             |
| --------------------------------------------------------------- | ----------------------------------- | ----------------------------------------------- |
| Which place (tiers)                                             | `src/lib/dashboard/place-source.ts` | `Features/Discover/Model/PlaceSource.swift`     |
| Best day, bar scale, dates, title fit, bearings, Commons thumbs | `src/lib/dashboard/place-hero.ts`   | `Features/Discover/Model/PlaceHeroMath.swift`   |
| Brief load, cache, errors                                       | `src/lib/api/placeBrief.ts`         | `Features/Discover/Model/PlaceBriefModel.swift` |

**Files.** `feature/discover/place/`: `PlaceSource.kt` and `PlaceHeroMath.kt`
(pure Kotlin, no Android imports, JVM unit tests), `PlaceBriefViewModel.kt`,
`PlaceHero.kt`, `ForecastRow.kt`, `PlaceHighlights.kt`, `LocalFoods.kt`,
`PlaceLocateBand.kt`.

**Requests.** Connect-Kotlin clients for `LocalContextService` and
`GastronomyService`, proto v5.63.0 or later.

- `device` coordinates rounded to 2 dp. `city_id` only when it parses as a
  UUID; otherwise send `city_name`. `country_code` only on the profile tier
  and only as two ASCII letters, upper-cased.
- `device_time_zone = ZoneId.systemDefault().id`, at most 64 characters, on
  every request.
- Highlights: `GetPlaceHighlights(city_id = brief.city.id, limit = 8)`; skip
  the call when `city.id` is empty.
- Gastronomy: `GetCityGastronomy(city_name, cached_only = true)`.
  `Code.NOT_FOUND` shows "See what {city} eats", which repeats the call with
  `cached_only = false` only on a tap (that call is paid).

**Which place.** Pick in this order and stop at the first hit:

1. The device, only when `ACCESS_COARSE_LOCATION` or `ACCESS_FINE_LOCATION` is
   already granted (`ContextCompat.checkSelfPermission`). Never request
   permission on load. Take one fix per screen visit, shared with Here now,
   and cache it for 120 s.
2. Today's trip day city, then that trip's city.
3. An upcoming trip: its first day's city, then the trip's. Never a past trip.
4. The profile city with its country. Fetch the profile only when 1–3 missed.
5. None: `PlaceLocateBand`, a slim band reading "See where you are" with a
   "Use my location" button. That tap is the only place the permission
   request runs (`rememberLauncherForActivityResult(RequestMultiplePermissions())`
   with coarse and fine). There is no stand-in city, Lisbon included.

**Errors and cache.**

- `Code.UNIMPLEMENTED` from either place RPC: the server's switch is off.
  Render Discover's old layout and delete the cached brief.
- Any other failure: keep the cached copy. With no copy, hide the hero.
- Cache the last brief per place key (DataStore or a file; the key is the
  tier plus its coordinates, id or name) and paint it at once on the next open.
- A cached `current` older than 3 hours is hidden. Days are read in
  `city.time_zone` and days before today are dropped, so a stale copy never
  calls yesterday "Today".
- Load in the ViewModel with `mapLatest` or by cancelling the previous `Job`,
  so an older answer never lands over a newer one. Reload on pull to refresh
  and when the trips change the chosen place.

**Hero (`PlaceHero`).** Draw it edge to edge, under the status bar
(`enableEdgeToEdge()`). Apply the status-bar inset only to the content.

- **Height:** `screenHeightDp * 0.44`, clamped to 320–520 dp. At large font
  scales (below), drop the clamp and use `heightIn(min = 460.dp)` so the
  content grows instead of clipping.
- **Paint order:**
  1. A `Box` filled with `photo.dominant_color`.
  2. The pre-blurred photo, Coil `AsyncImage(contentScale = Crop)` with a
     320 ms crossfade. No crossfade when animations are off (see Motion).
  3. The scrim: `Brush.verticalGradient` over obsidian `#11161D` at alpha
     0.05 at the top, 0.35 at 45%, and 0.90 at the bottom.

  Never use `Modifier.blur` or `RenderEffect`: the photo is blurred on the
  server.

- **No photo:** obsidian with the contour grid, a `Canvas` of 1 dp lines at
  6% cream. Clear its semantics (`clearAndSetSemantics {}`).
- **Content:** bottom-left, 16 dp from the bottom, default horizontal padding.
  - **Title:** the city name, upper case with English locale rules, in the
    bundled subset at 64 sp, `maxLines = 2`. Use Compose
    `TextAutoSize.StepBased(minFontSize = 32.sp, maxFontSize = 64.sp)`, or
    step the size down yourself on older Compose. If any character is outside
    the subset's ranges, set the whole title in Outfit 700 at 48 sp, again
    with auto size down to half. Never mix the two faces in one title. Mark
    the title as a heading (`semantics { heading() }`).
  - **Subline:** region and country · date (`d MMM`) · local time at the
    place, all in `city.time_zone`. Leave the time out when the zone is empty
    or unknown. DM Sans 15 sp, cream at 90%.
  - **Coordinates:** `38.72° N 9.14° W`, Space Mono 10 sp, tracking 1.2,
    cream at 60%, one line. Hide them from TalkBack.
  - **Temperature now:** bottom-right, beside the title block. The condition
    icon, then the whole degrees in Outfit Light 44 sp with tabular figures,
    one line that never wraps, then the condition in DM Sans 12 sp. Read it
    as one TalkBack node: "Now 14 degrees, Drizzle". Hide the whole block
    when `current` is absent or stale.
  - **Credits row:** at the bottom, DM Sans 11 sp, cream at 75%, one line.
    - The photo credit, "Photo: {author}, {licence} (blurred)", opened with
      `LocalUriHandler` at `photo.source_url`.
    - "Estimated weather" when `weather_is_estimated` is true and there is
      no `current`. Only WeatherKit sends `current`, and the flag can also mean
      the days were borrowed from the fallback, so with a temperature on show
      the label would wrongly cover it.
    - The provider's dark logo, 14 dp high, linked to `attribution.legal_url`.
      If the logo fails to load, show `service_name` as text in its place.
      The photo credit and the provider mark are both required.
- **Theme:** force the hero to the dark palette in both appearances, the way
  hero bands are obsidian everywhere.

**Large text.** Compose `sp` follows the system font scale, which reaches
200% with Android 14's nonlinear scaling. When
`LocalDensity.current.fontScale >= 1.3f`, which is the equivalent of iOS's
accessibility sizes, switch layouts:

- Stack the temperature block under the title, left-aligned.
- Let the subline and the credits wrap, with no line limit, and stack the
  credits vertically.
- Cap the coordinates at 1.3×, using a `fontScale` override in a local
  `Density`.
- Grow the hero as described under Height.

**The days ahead (`ForecastRow`).** A card under the search box. Its heading
is "The days ahead" in the section-title style: Space Mono 11 sp, upper case,
tracking 1.2, coloured `primary`, marked as a heading. When
`weather_is_estimated` is true, add "estimated" beside it in Space Mono 10 sp,
`mutedForeground`.

- **Days:** at most 10, starting from today in `city.time_zone`. Hide the card
  with fewer than 2 days.
- **Row**, left to right:

  | Column | Width     | Content                           |
  | ------ | --------- | --------------------------------- |
  | Day    | 52 dp     | "Today", then short weekday names |
  | Low    | 32 dp     | `mutedForeground`, end-aligned    |
  | Bar    | remaining | see below, 6 dp high              |
  | High   | 32 dp     | start-aligned                     |
  | Rain   | 44 dp     | the rain tick                     |

  The day label is DM Sans 15 sp; low and high are 14 sp with tabular
  figures; each row has 4 dp vertical padding.

- **Bar:** one `Canvas` per row, all on the week's shared scale
  (`PlaceHeroMath.scale`, which widens to include the current temperature).
  - Track: a full-width rounded rect in `muted`.
  - Fill: a rounded rect in `lantern` from low to high.
  - Today: a dot at the current temperature, filled `foreground`, with a
    2 dp `card` stroke and a diameter of the bar height plus 6 dp.
  - Draw the dot inside the same `Canvas` with overflow allowed. It must not
    change the row's measured height: iOS shipped a thicker today bar for
    exactly that reason.
- **Rain tick:** a 3 dp `holo` capsule whose height is the probability × 14 dp
  (at least 4 dp), then "{n}%" in Space Mono 9 sp. Hide it under 20%.
- **Best day:** `PlaceHeroMath.bestDayIndex`, with at least 2 candidates. Pick
  the least rain in 10% bands, then the high nearest 22°C, then the earliest.
  - Its row gets a `secondary` rounded fill with a 10 dp radius that extends
    8 dp past the row on each side. Draw it as a background so the columns do
    not shift.
  - Under the rows, a coral "Plan {Weekday d}" text button with a trailing
    arrow and a 48 dp minimum height. It fills the search box with
    "A day in {city} on {Weekday d}".
- **Accessibility:** one TalkBack node per row
  (`semantics(mergeDescendants = true)`) that says the day, the range, the
  rain and "best day".
- **Large text:** stack each row as day, then "low – high" on one line, then an
  8 dp bar, then "{n}% rain".

**Worth seeing (`PlaceHighlights`).** The heading is "Worth seeing in {city}".

- Hide the section with fewer than 3 highlights.
- Layout: one large picture at 16:10 using the 960 px thumb, then up to four at
  4:3 in two columns using the 500 px thumb.
  - Inside Discover's `LazyColumn`, build the two columns from `Row`s. Do not
    use `LazyVerticalGrid`: nested lazy layouts in the same direction crash.
- Each item:
  - The picture: Coil, `muted` placeholder, `cornerRadius`.
  - The name: DM Sans Medium 17 sp for the large one, 15 sp for the rest, at
    most 2 lines.
  - The category, plus "350 m NE" only on the device tier, worked out from the
    device's own fix.
  - The image credit, 10 sp, one line, linked to its source.
- Tapping a highlight opens the place by `poi_id` where the app has such a
  screen. iOS has none yet; web opens `/places/{id}`.

**What it eats (`LocalFoods`).** The heading is "What {city} eats". It is a
typographic list, not cards.

- At most 6 dishes, signature dishes first.
- Each dish: its name in DM Sans Medium 16 sp, then its local name in italic
  12 sp `mutedForeground` if there is one, then its description in 13 sp,
  at most 2 lines. Each dish is one TalkBack node.
- End the list with a coral "Where to eat it" link to the gastronomy screen.
- While the dishes load, show nothing. Hide the section on any error other
  than `NOT_FOUND`.

**Discover with the hero up.**

- Remove the "Where to next?" block and the Local food shortcut.
- Make the top app bar transparent over the hero, with its title collapsed.
- When the hero is on the device tier, Here now drops its weather line, so
  the same weather is not shown twice. Its alerts stay.

**Motion.** Android's "Remove animations" setting sets
`Settings.Global.ANIMATOR_DURATION_SCALE` to 0.

- Compose animations follow that setting already.
- Coil's crossfade does not. Turn it off yourself when the scale is 0.
- Nothing else in the hero animates. There is no parallax, and there is no
  animated weather.

**Fonts.** Bundle these in `res/font/`:

- `sofia_sans_extra_condensed_title.ttf`: the same 14 KB TTF as iOS
  (`loci-ios: loci/loci/Resources/Fonts/SofiaSansExtraCondensed-Title.ttf`,
  OFL; ship its licence).
- Outfit, DM Sans and Space Mono, as used elsewhere.

The subset covers U+0020–003A, U+0041–005A, U+00B7, U+00C0–00D6,
U+00D8–00DE, U+2013 and U+2019. `PlaceHeroMath.fitsTitleFont` checks the
upper-cased title against exactly those ranges, so the result matches web and
iOS. Do not use `Paint.hasGlyph`, which can fall back to system fonts.

**Verify.**

- JVM unit tests with web's and iOS's vectors:
  - the tiers (never a stand-in city, never a past trip, the profile only
    last);
  - the best day, the bar scale, dates across time zones and the title fit;
  - the bearings and the Commons thumbnail URLs.
- ViewModel tests with fake clients:
  - nothing asks for permission on load;
  - `UNIMPLEMENTED` shows the old layout and drops the cache;
  - any other failure keeps the cached copy;
  - a stale `current` is hidden;
  - highlights are only fetched when there is a `city.id`.
- Compose previews and emulator screenshots, in dark and light, for Lisbon
  (photo, Apple Weather), Łódź (estimated, no photo, Outfit title) and no
  place, plus Lisbon at 200% font scale and with animations removed.

---

## 6. Screen map

| Screen       | Composition                                                                  |
| ------------ | ---------------------------------------------------------------------------- |
| **Discover** | Search hero + category grid + result cards (list-first); optional map later  |
| **Nearby**   | **Map hero** default; bottom/side sheet for POI list                         |
| **Trips**    | Route cards grid; editor = day/stop list (map v2 when stop coords available) |
| **Ask Loci** | Full-screen chat; structured embeds as cards                                 |
| **Settings** | Field kit sections in `LociCard` stacks                                      |

Floating web chat FAB → native **bottom sheet** or dedicated tab (prefer tab for parity with primary nav).

---

## 7. Libraries to add

### iOS (SwiftUI)

| Package                             | Purpose                                                       |
| ----------------------------------- | ------------------------------------------------------------- |
| Mapbox Maps SDK (`mapbox-maps-ios`) | Branded basemap + GeoJSON layers (matches web)                |
| — or MapKit                         | Lighter v1 if Mapbox key sharing is awkward                   |
| —                                   | Embed Fraunces, DM Sans, Space Mono (Google Fonts or bundled) |
| —                                   | SF Symbols mapped from Lucide semantics (see parity table)    |

Architecture: `NavigationStack`, `.sheet` for detail, `@Observable` view models, Connect Swift client for API.

### Android (Jetpack Compose)

| Dependency                | Purpose                                                              |
| ------------------------- | -------------------------------------------------------------------- |
| `com.mapbox.maps:android` | Map parity with web                                                  |
| Material 3                | Themed with Loci colors (`ColorScheme` override — no dynamic purple) |
| Navigation Compose        | Primary journeys                                                     |
| Compose Animation         | Motion tokens                                                        |
| Coil (`io.coil-kt.coil3`) | Place hero photo and highlight images                                |
| Connect-Kotlin            | Connect RPC client (place brief, highlights, gastronomy)             |

---

## 8. Icon parity (Lucide → native)

| Lucide        | SF Symbol                      | Material      |
| ------------- | ------------------------------ | ------------- |
| Compass       | `safari`                       | `Explore`     |
| MapPin        | `mappin.and.ellipse`           | `Place`       |
| Map           | `map`                          | `Map`         |
| MessageCircle | `bubble.left.and.bubble.right` | `Chat`        |
| Utensils      | `fork.knife`                   | `Restaurant`  |
| Bed           | `bed.double`                   | `Hotel`       |
| Sparkles      | `sparkles`                     | `AutoAwesome` |
| Heart         | `heart`                        | `Favorite`    |
| Navigation    | `location.north`               | `Navigation`  |

---

## 9. Parity checklist

| Web surface                  | iOS                    | Android                     | Notes              |
| ---------------------------- | ---------------------- | --------------------------- | ------------------ |
| Design tokens (`themes.css`) | `LociColors.swift`     | `LociTheme.kt`              | §1                 |
| Motion tokens                | `LociMotion.swift`     | `LociMotion.kt`             | §4                 |
| `Map.tsx` pins/routes        | Mapbox layers          | Mapbox layers               | Day colors §1      |
| `SplitView`                  | Map + sheet            | Map + `BottomSheetScaffold` | Map default Nearby |
| `ChatMessage` + embeds       | Bubble + card stack    | Same                        | No nested blur     |
| `ItineraryStreamView`        | Stop list + phase rail | Same                        | Reuse stop card    |
| `WhyThisStop`                | Trust chip             | Trust chip                  |                    |
| `Discover` cards             | Field card + stagger   | Same                        |                    |
| `Nav` / tab bar              | TabView                | NavigationBar               | Four journeys      |
| Auth                         | `SignIn` layout        | Same                        | Flat inputs        |
| Settings field kit           | Section cards          | Same                        |                    |
| Dashboard place hero         | Discover place hero    | Same                        | §5 Place hero      |
| PWA / FAB chat               | **Sheet or tab**       | **Sheet or tab**            | No web FAB clone   |

---

## 10. Out of scope (native v1)

- SolidStart / PWA install chrome
- Web-only `FloatingChat` FAB shape (use platform sheet)
- Flighty flight-specific UI (gates, delays, airplane motifs)
- Expo / React Native shared UI layer

---

## 11. Implementation order

1. Color + type theme objects
2. `LociCard`, trust chip, tab bar
3. Map pins + list sheet (Nearby)
4. Chat bubbles + itinerary embeds
5. Discover + Trips lists
6. Settings + auth

Validate against web screenshots on each milestone; run Reduce Motion QA on iOS Simulator + Android emulator.
