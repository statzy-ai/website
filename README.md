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
```

## Where things are

| Path | What it is |
|---|---|
| `src/pages/index.astro` | The landing page |
| `src/components/HeroDemo.astro` | The demo at the top of the landing page, drawn in HTML |
| `src/layouts/Site.astro` | The landing page's header, footer and metadata |
| `src/styles/site.css` | The landing page's styles |
| `src/styles/docs.css` | Statzy's colors and type for the docs |
| `src/content/docs/docs/index.mdx` | The docs' introduction |
| `src/content/docs/docs/*.md` | The docs, copied from the Statzy repository |
| `astro.config.mjs` | The site's address and the docs' sidebar |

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
