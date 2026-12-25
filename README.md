# statzy.app

The website of [Statzy](https://github.com/statzy-ai/statzy): the landing page and the documentation,
built with [Astro](https://astro.build) and [Starlight](https://starlight.astro.build).

## Running it

You need Node 24 and pnpm.

```bash
pnpm install
pnpm dev        # http://localhost:4321
pnpm build      # writes the site to dist/
pnpm preview    # serves dist/
pnpm check      # types, in the pages and the scripts
```

## Where things are

| Path | What it is |
|---|---|
| `src/pages/index.astro` | The landing page |
| `src/components/home/` | The landing page's sections, in the order they appear: `Story`, `Make`, `Features`, `Install` |
| `src/home.ts` | What the landing page does: scrolling, the questions, the viewers, the small demos |
| `src/scene/` | The orders behind the landing page, drawn with WebGPU, or WebGL where there is none |
| `src/site.ts` | The version and the repository's address the landing page shows |
| `public/scene/` | One picture of each chapter, for browsers that cannot draw the scene |
| `src/layouts/Site.astro` | The landing page's header, footer and metadata |
| `src/styles/site.css` | The landing page's styles |
| `src/styles/docs.css` | Statzy's colors and type for the docs |
| `src/content/docs/docs/index.mdx` | The docs' introduction |
| `src/content/docs/docs/*.md` | The docs, copied from the Statzy repository |
| `astro.config.mjs` | The site's address and the docs' sidebar |

## The scene

The landing page draws a made-up shop's 5,482 orders, one piece each, and moves the same pieces from
one chart to the next. In a chart they are the thin slices of its bars; on the way they are drops.

| File in `src/scene/` | What it does |
|---|---|
| `orders.ts` | Makes the orders. They come out the same every time, and their sums are the figures on the page |
| `layouts.ts` | Where each piece goes in each picture, how round it is there, and the labels |
| `motion.ts` | Moves the pieces from one picture to another |
| `walls.ts` | Keeps the pieces in the air off the words |
| `stage.ts` | The camera, the labels, pointing at a piece, and when to draw |
| `webgpu.ts`, `webgl.ts` | The two renderers. A change to the shading goes in both |
| `describe.ts` | The words and the queries that go with each picture |

Add `?gpu=webgl` or `?gpu=webgpu` to the address to choose the renderer. Without either, or without
JavaScript, the page shows the pictures in `public/scene/`; take them again when the scene changes.
With reduced motion on, the pictures change without the flight between them.

## The docs

The docs are written in the Statzy repository, in `docs/`, next to the code they describe. This site
keeps a copy. After they change there, copy them again and commit the result:

```bash
pnpm sync-docs ../statzy   # the path to a checkout of statzy-ai/statzy
```

The script turns each doc's first heading into the page title, points links between docs at the
site's pages and links to other files at GitHub, and copies the pictures. A new doc also needs a
place in the sidebar, in `astro.config.mjs`.

## Publishing

The site is static. Cloudflare Pages builds it from this repository with `pnpm build` and serves
`dist/` at https://statzy.app.

## License

The site's code is under the [MIT License](LICENSE). The docs are part of Statzy and under its
license, the GNU Affero General Public License v3.0 or later.
