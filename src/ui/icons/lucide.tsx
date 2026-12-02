import { omit } from "solid-js";
import type { JSX } from "@solidjs/web";

/** A Lucide icon as the vanilla `lucide` package ships it: `[tag, attrs]` pairs. */
export type IconNode = [tag: string, attrs: Record<string, string | number | undefined>][];

export interface LucideProps extends Partial<JSX.SvgSVGAttributes<SVGSVGElement>> {
  size?: string | number;
  color?: string;
  strokeWidth?: string | number;
  absoluteStrokeWidth?: boolean;
}

export type LucideIcon = (props: LucideProps) => JSX.Element;

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Builds a Solid component from a Lucide icon node.
 *
 * This replaces `lucide-solid`, which has no Solid 2 build (it imports the
 * removed `solid-js/web` entry). Output matches lucide-solid's: the same
 * default attributes and the same `lucide lucide-icon lucide-<name>` classes, so existing
 * `class`/`size`/`stroke-width` props and any CSS keep working.
 *
 * The node is static, so its children are appended once in the ref instead of
 * going through `<Dynamic>` per element as lucide-solid did.
 */
export function createLucideIcon(iconNode: IconNode, name: string): LucideIcon {
  const fill = (svg: SVGSVGElement) => {
    for (const [tag, attrs] of iconNode) {
      const child = document.createElementNS(SVG_NS, tag);
      for (const [key, value] of Object.entries(attrs)) {
        if (value != null) child.setAttribute(key, String(value));
      }
      svg.appendChild(child);
    }
  };

  return (props) => {
    // Every attribute with a default is omitted from the spread and applied
    // after it with `??`. In Solid 2 an explicit `undefined` in a spread is a
    // real value that removes the attribute, so `fill={on ? "x" : undefined}`
    // would otherwise drop fill="none" and render the icon solid.
    const rest = omit(
      props,
      "size",
      "color",
      "strokeWidth",
      "absoluteStrokeWidth",
      "class",
      "ref",
      "width",
      "height",
      "fill",
      "stroke",
      "stroke-width",
      "stroke-linecap",
      "stroke-linejoin",
      "viewBox",
    );
    const strokeWidth = () => {
      const width = Number(props.strokeWidth ?? props["stroke-width"] ?? 2);
      return props.absoluteStrokeWidth ? (width * 24) / Number(props.size ?? 24) : width;
    };
    return (
      <svg
        xmlns={SVG_NS}
        {...rest}
        width={props.width ?? props.size ?? 24}
        height={props.height ?? props.size ?? 24}
        viewBox={props.viewBox ?? "0 0 24 24"}
        fill={props.fill ?? "none"}
        stroke={props.stroke ?? props.color ?? "currentColor"}
        stroke-width={strokeWidth()}
        stroke-linecap={props["stroke-linecap"] ?? "round"}
        stroke-linejoin={props["stroke-linejoin"] ?? "round"}
        class={["lucide", "lucide-icon", `lucide-${name}`, props.class]}
        ref={(el: SVGSVGElement) => {
          fill(el);
          const forward = props.ref;
          if (typeof forward === "function") forward(el);
        }}
      />
    );
  };
}
