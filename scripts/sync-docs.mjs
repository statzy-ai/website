// Copies the documentation from the Statzy repository into the site.
//
// The docs are written and kept in the main repository (statzy-ai/statzy, docs/*.md).
// This script turns each one into a Starlight page: the first heading becomes the
// page title, links between docs point at the site's pages, links to other files
// of the repository point at GitHub, and the pictures come along.
//
//   pnpm sync-docs ../statzy        # path to a checkout of statzy-ai/statzy
//
// Run it after the docs change there, and commit what it writes.

import { readFile, writeFile, readdir, mkdir, copyFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const REPO_URL = 'https://github.com/statzy-ai/statzy/blob/master/';
const source = path.resolve(process.argv[2] ?? process.env.STATZY_REPO ?? '../statzy');
const docsIn = path.join(source, 'docs');
const docsOut = path.resolve('src/content/docs/docs');

/** Docs of the repository that are not pages of the site. */
const SKIP = new Set(['ui-review.md']);

/** Shorter titles where the repository's heading is written for reading on GitHub. */
const TITLES = {
  'requirements.md': 'Requirements and their status',
};

if (!existsSync(docsIn)) {
  console.error(`No docs folder at ${docsIn}. Give the path to a checkout of statzy-ai/statzy.`);
  process.exit(1);
}

const files = (await readdir(docsIn)).filter((f) => f.endsWith('.md') && !SKIP.has(f));
const names = new Set(files);

/** Where a link of a doc should point on the site. */
function rewriteLink(target) {
  if (/^[a-z]+:|^#|^\//i.test(target)) return target;
  const [file, hash] = target.split('#');
  const anchor = hash ? `#${hash}` : '';
  if (names.has(file)) return `/docs/${file.replace(/\.md$/, '')}/${anchor}`;
  if (file === '../README.md') return `/docs/${anchor}`;
  if (file.startsWith('images/')) return target;
  const resolved = path.posix.normalize(path.posix.join('docs', file));
  if (resolved.startsWith('..')) return target;
  return REPO_URL + resolved + anchor;
}

/** Rewrites Markdown links outside fenced code blocks. */
function rewrite(markdown) {
  let inFence = false;
  return markdown
    .split('\n')
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
      if (inFence) return line;
      return line.replace(/\]\(([^)\s]+)(\s+"[^"]*")?\)/g, (_, target, title = '') => `](${rewriteLink(target)}${title})`);
    })
    .join('\n');
}

// The copied pages are the .md files and the pictures; index.mdx is the site's own.
await mkdir(docsOut, { recursive: true });
for (const old of await readdir(docsOut)) {
  if (old.endsWith('.md')) await rm(path.join(docsOut, old));
}
await rm(path.join(docsOut, 'images'), { recursive: true, force: true });

for (const file of files) {
  const text = await readFile(path.join(docsIn, file), 'utf8');
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const h1 = lines.findIndex((l) => /^# /.test(l));
  const title = TITLES[file] ?? (h1 >= 0 ? lines[h1].slice(2).trim() : file.replace(/\.md$/, ''));
  if (h1 >= 0) lines.splice(h1, 1);
  const body = rewrite(lines.join('\n').replace(/^\n+/, ''));
  const front = `---\ntitle: ${JSON.stringify(title)}\neditUrl: ${JSON.stringify(REPO_URL.replace('/blob/', '/edit/') + 'docs/' + file)}\n---\n\n`;
  await writeFile(path.join(docsOut, file), front + body);
}

const imagesIn = path.join(docsIn, 'images');
if (existsSync(imagesIn)) {
  await mkdir(path.join(docsOut, 'images'), { recursive: true });
  for (const image of await readdir(imagesIn)) {
    await copyFile(path.join(imagesIn, image), path.join(docsOut, 'images', image));
  }
}

console.log(`${files.length} docs copied from ${docsIn}`);
