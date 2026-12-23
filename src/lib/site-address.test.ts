// The public pages name one site, lugarly.com, as their address. lociai.fyi
// serves the same pages, so a page that names it asks search engines to list
// that copy instead. Share links (/t, /r) are not covered: the server mints
// those on lociai.fyi.
import { describe, expect, it } from "vite-plus/test";

const files: Record<string, string> = {
  ...import.meta.glob<string>("../routes/**/*.tsx", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
  ...import.meta.glob<string>(
    ["../app.tsx", "../../public/sitemap.xml", "../../public/robots.txt"],
    {
      query: "?raw",
      import: "default",
      eager: true,
    },
  ),
};

describe("the site's own address", () => {
  it("is never the old domain", () => {
    expect(Object.keys(files)).toEqual(
      expect.arrayContaining(["../routes/index.tsx", "../app.tsx", "../../public/sitemap.xml"]),
    );
    const old = Object.keys(files).filter((name) =>
      /https:\/\/(www\.)?lociai\.fyi/.test(files[name]),
    );
    expect(old).toEqual([]);
  });

  // A plain <link> renders in the page body, where search engines ignore it.
  it("goes in the head, through the head library's Link", () => {
    const inBody = Object.keys(files).filter((name) =>
      files[name].includes('<link rel="canonical"'),
    );
    expect(inBody).toEqual([]);
  });
});
