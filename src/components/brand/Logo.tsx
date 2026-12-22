import { createUniqueId } from "solid-js";
import type { JSX } from "@solidjs/web";

/**
 * The Lugarly mark and logo as inline SVG.
 *
 * Inline rather than an <img> so the letters inherit `currentColor` and theme
 * with the text beside them, and so a header costs no extra request. The
 * geometry is the same as the files in public/images/brand — those exist for
 * surfaces outside the app (README, the stores, social cards). If one changes,
 * change both; the drawings come from the Lugarly brand kit (public/images/brand/README.md).
 */

// The folded map's faces in one colour, with folds, streets and the place dot knocked out.
const MARK_MONO =
  "M324.5 425.7L324.5 615.9L165 626.5L165 396.7ZM324.5 292L324.5 410.4L165 381.5L165 237ZM165 80L324.5 159.3L324.5 276.1L165 221.1ZM405 590.7L335.5 613.4L335.5 424.9L405 397ZM495 360.8L495 561.2L420 585.8L420 390.9ZM405 380.8L335.5 408.7L335.5 291.7L405 260.3ZM495 219.7L495 344.6L420 374.8L420 253.6ZM335.5 159.3L405 124.7L405 243.9L335.5 275.2ZM420 117.3L495 80L495 203.3L420 237.1ZM422.5 834.5L171.5 637.1L326.6 626.7ZM337.6 624.3L487.5 575.3L430.2 825.1ZM574.6 799.2L438.1 840.2L467.6 711.1L578.3 677.8ZM552.2 685.7L578.3 677.8L577.5 705.1L576.2 704.8L571.4 703.2L566.9 701L562.7 698.2L558.9 694.9L555.6 691.1L552.8 686.9ZM682.3 646.6L699.7 761.6L589.7 794.6L593.5 673.3ZM592.5 705.6L593.5 673.3L624.4 664L624.6 667.6L624.3 672.7L623.3 677.6L621.7 682.4L619.5 686.9L616.7 691.1L613.4 694.9L609.6 698.2L605.4 701L600.9 703.2L596.1 704.8ZM501.1 565.2L582.6 540.7L578.8 662L471.5 694.3ZM579.8 629.7L578.8 662L547.9 671.3L547.6 667.6L548 662.6L549 657.7L550.6 652.9L552.8 648.4L555.6 644.2L558.9 640.4L562.7 637.1L566.9 634.3L571.4 632.1L576.2 630.5ZM597.7 536.1L662.7 516.6L680 631.6L594 657.5ZM620.1 649.6L594 657.5L594.8 630.2L596.1 630.5L600.9 632.1L605.4 634.3L609.6 637.1L613.4 640.4L616.7 644.2L619.5 648.4ZM790.3 791L710.9 762.1L693.7 648L767.2 674.4ZM863.1 708.7L892 828L806.7 797L783.7 680.3ZM673.9 517.1L740.8 540.6L763.8 657.2L691.1 631.2ZM757.2 546.4L830 572L858.9 691.3L780.3 663.1Z";

// Under the faces, so no ground shows through where two of them meet.
const MARK_BASE = "M165 80L330 162L495 80L495 567L668 515L830 572L892 828L705 760L432 842L165 632Z";
const MARK_STREETS =
  "M330 278L330 293.9L165 237L165 221.1ZM495 203.3L495 219.7L330 294.2L330 277.7ZM330 411.4L330 426.7L165 396.7L165 381.5ZM495 344.6L495 360.8L330 427.1L330 411ZM405 124.7L420 117.3L420 591.5L405 596.5ZM685.4 630L687.6 645L461.6 712.9L465.4 696.1ZM858.9 691.3L863.1 708.7L687.8 645.9L685.2 629.1ZM582.6 540.7L597.7 536.1L589.7 794.6L574.6 799.2ZM740.8 540.6L757.2 546.4L806.7 797L790.3 791ZM617.1 667.6L616.9 671.7L616.1 675.7L614.8 679.5L613 683.1L610.7 686.5L608.1 689.6L605 692.2L601.6 694.5L598 696.3L594.2 697.6L590.2 698.4L586.1 698.6L582.1 698.4L578.1 697.6L574.3 696.3L570.6 694.5L567.3 692.2L564.2 689.6L561.6 686.5L559.3 683.1L557.5 679.5L556.2 675.7L555.4 671.7L555.1 667.6L555.4 663.6L556.2 659.6L557.5 655.8L559.3 652.1L561.6 648.8L564.2 645.7L567.3 643.1L570.6 640.8L574.3 639L578.1 637.7L582.1 636.9L586.1 636.6L590.2 636.9L594.2 637.7L598 639L601.6 640.8L605 643.1L608.1 645.7L610.7 648.8L613 652.1L614.8 655.8L616.1 659.6L616.9 663.6Z";

// "Lugarly" in Outfit Medium, outlined so the logo never waits for a font.
export const WORDMARK_LETTERS =
  "M76 0L76 -700L191 -700L191 0ZM155 0L155 -105L521 -105L521 0ZM798 10Q737.39 10 689.7 -17Q642 -44 615.5 -91.34Q589 -138.69 589 -201.13L589 -480L699 -480L699 -206Q699 -171 710.5 -146.5Q722 -122 744.5 -109Q767 -96 798.33 -96Q846 -96 871.5 -124.5Q897 -153 897 -206L897 -480L1007 -480L1007 -201Q1007 -138 980.5 -90.5Q954 -43 906.87 -16.5Q859.73 10 798 10ZM1308 210Q1232 210 1175 182.5Q1118 155 1083 105L1155 33Q1184 69 1221 87Q1258 105 1310 105Q1375 105 1413 71.5Q1451 38 1451 -20L1451 -138L1470 -244L1451 -351L1451 -480L1561 -480L1561 -20Q1561 49 1529 100.5Q1497 152 1440 181Q1383 210 1308 210ZM1303 -10Q1239 -10 1187.5 -41.5Q1136 -73 1106.5 -128Q1077 -183 1077 -251Q1077 -319 1106.5 -373Q1136 -427 1187.5 -458.5Q1239 -490 1303 -490Q1360 -490 1403 -467Q1446 -444 1470 -403.5Q1494 -363 1494 -309L1494 -191Q1494 -138 1469.5 -97Q1445 -56 1402 -33Q1359 -10 1303 -10ZM1325 -114Q1365 -114 1395 -131Q1425 -148 1441.5 -178.5Q1458 -209 1458 -250Q1458 -291 1441.5 -321.5Q1425 -352 1395 -369Q1365 -386 1325 -386Q1285 -386 1254.5 -369Q1224 -352 1207 -321.5Q1190 -291 1190 -250Q1190 -210 1207 -179Q1224 -148 1254.5 -131Q1285 -114 1325 -114ZM1874 10Q1809 10 1756.5 -23Q1704 -56 1673.5 -112.5Q1643 -169 1643 -239Q1643 -310 1673.5 -366.5Q1704 -423 1756.5 -456.5Q1809 -490 1874 -490Q1929 -490 1971.5 -466.5Q2014 -443 2039 -402Q2064 -361 2064 -309L2064 -171Q2064 -119 2039.5 -78Q2015 -37 1972 -13.5Q1929 10 1874 10ZM1892 -94Q1953 -94 1990.5 -135Q2028 -176 2028 -240Q2028 -283 2011 -316Q1994 -349 1963.5 -367.5Q1933 -386 1892 -386Q1852 -386 1821.5 -367.5Q1791 -349 1773.5 -316Q1756 -283 1756 -240Q1756 -197 1773.5 -164Q1791 -131 1821.5 -112.5Q1852 -94 1892 -94ZM2021 0L2021 -129L2040 -246L2021 -362L2021 -480L2131 -480L2131 0ZM2243 0L2243 -480L2353 -480L2353 0ZM2353 -267L2315 -286Q2315 -377 2355.5 -433.5Q2396 -490 2478 -490Q2514 -490 2543 -477Q2572 -464 2597 -435L2525 -361Q2512 -375 2496 -381Q2480 -387 2459 -387Q2413 -387 2383 -358Q2353 -329 2353 -267ZM2640 0L2640 -720L2750 -720L2750 0ZM3017 5L2812 -480L2933 -480L3073 -124L3038 -124L3186 -480L3308 -480L3085 5ZM2874 200L3023 -107L3085 5L2996 200Z";

/** The folded map in the mark's 727×762 units. */
export function MarkArt(): JSX.Element {
  // Per-instance ids: a page can carry several marks, and a gradient whose
  // only definition sits inside a display:none copy stops resolving.
  const id = createUniqueId();
  const fold = (name: string, y1: number, y2: number, from: string, to: string) => (
    <linearGradient
      id={`${name}-${id}`}
      gradientUnits="userSpaceOnUse"
      x1="0"
      y1={y1}
      x2="0"
      y2={y2}
    >
      <stop offset="0" stop-color={from} />
      <stop offset="1" stop-color={to} />
    </linearGradient>
  );
  return (
    <g transform="translate(-165 -80)">
      <defs>
        {fold("stem-l", 80, 632, "#F9A47C", "#E8735D")}
        {fold("stem-r", 80, 621, "#E8735D", "#D2645A")}
        {fold("flap", 621, 842, "#F9A47C", "#F68667")}
        {fold("foot-a", 515, 842, "#F9A47C", "#F68667")}
        {fold("foot-b", 515, 828, "#D2645A", "#C25A52")}
      </defs>
      <path fill="#E8735D" d={MARK_BASE} />
      <path fill={`url(#stem-l-${id})`} d="M165 80L330 162L330 621L165 632Z" />
      <path fill={`url(#stem-r-${id})`} d="M330 162L495 80L495 567L330 621Z" />
      <path fill={`url(#flap-${id})`} d="M165 632L330 621L432 842Z" />
      <path fill="#C25A52" d="M330 621L495 567L432 842Z" />
      <path fill={`url(#foot-a-${id})`} d="M495 567L668 515L705 760L432 842Z" />
      <path fill={`url(#foot-b-${id})`} d="M668 515L830 572L892 828L705 760Z" />
      <path fill="#FBB97D" d={MARK_STREETS} />
    </g>
  );
}

function MarkMono(): JSX.Element {
  return <path transform="translate(-165 -80)" fill-rule="evenodd" d={MARK_MONO} />;
}

type MarkProps = {
  class?: string;
  /** Set when the mark is the only thing naming the brand in its region. */
  label?: string;
  /** `mono` draws it in one colour, in `currentColor`. */
  variant?: "color" | "mono";
};

/** The folded map on its own. For avatars, tab bars, and anywhere "Loci" already sits alongside. */
export function LociMark(props: MarkProps): JSX.Element {
  return (
    <svg
      class={props.class}
      viewBox="0 0 727 762"
      fill="currentColor"
      role={props.label ? "img" : "presentation"}
      aria-label={props.label}
      aria-hidden={props.label ? undefined : "true"}
    >
      {props.variant === "mono" ? <MarkMono /> : <MarkArt />}
    </svg>
  );
}

/**
 * The horizontal logo: the folded map, then "Lugarly". The map keeps its colours
 * at every size; the letters take `currentColor` so they read on either ground. Size it by height (`class="h-8"`).
 */
export function LociLogo(props: { class?: string; variant?: "color" | "mono" }): JSX.Element {
  const mono = () => props.variant === "mono";
  return (
    <svg
      class={props.class}
      viewBox="0 0 3248 1000"
      fill="currentColor"
      role="img"
      aria-label="Lugarly"
    >
      <g transform="scale(1.312)">{mono() ? <MarkMono /> : <MarkArt />}</g>
      <path transform="translate(1074.125 762.192) scale(0.657)" d={WORDMARK_LETTERS} />
    </svg>
  );
}
