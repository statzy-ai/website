import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

export default defineConfig({
  site: 'https://statzy.app',
  trailingSlash: 'always',
  devToolbar: { enabled: false },
  integrations: [
    starlight({
      title: 'Statzy',
      description: 'Reports and dashboards from your own data, built by asking an AI assistant. Open source and self-hosted.',
      logo: {
        light: './src/assets/statzy-logo.svg',
        dark: './src/assets/statzy-logo-dark.svg',
        alt: 'Statzy',
        replacesTitle: false,
      },
      favicon: '/favicon.svg',
      head: [
        { tag: 'link', attrs: { rel: 'icon', href: '/favicon.ico', sizes: '48x48' } },
        { tag: 'link', attrs: { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' } },
        { tag: 'meta', attrs: { property: 'og:image', content: 'https://statzy.app/og.png' } },
        { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' } },
      ],
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/statzy-ai/statzy' }],
      customCss: ['./src/styles/docs.css'],
      lastUpdated: false,
      sidebar: [
        {
          label: 'Start',
          items: [
            { label: 'Introduction', slug: 'docs' },
            { label: 'What Statzy does', slug: 'docs/features' },
            { label: 'Install and run', slug: 'docs/install' },
            { label: 'Versions and what may change', slug: 'docs/versioning' },
          ],
        },
        {
          label: 'Data',
          items: [
            { label: 'Connections', slug: 'docs/connections' },
            { label: 'Row access by area', slug: 'docs/row-access' },
            { label: 'Database agents', slug: 'docs/agents' },
            { label: 'SQL Server', slug: 'docs/sqlserver' },
            { label: 'BigQuery', slug: 'docs/bigquery' },
            { label: 'Snowflake', slug: 'docs/snowflake' },
            { label: 'Other applications (MCP)', slug: 'docs/apps-mcp' },
          ],
        },
        {
          label: 'Sharing and integrating',
          items: [
            { label: 'Embedding', slug: 'docs/embedding' },
            { label: 'Read API', slug: 'docs/api' },
            { label: 'Pages made outside', slug: 'docs/pages' },
            { label: 'Dashboards as files', slug: 'docs/dashboards-as-files' },
          ],
        },
        {
          label: 'Sign-in',
          items: [
            { label: 'SAML', slug: 'docs/saml' },
            { label: 'SCIM', slug: 'docs/scim' },
          ],
        },
        {
          label: 'Building on it',
          items: [
            { label: 'Plugins', slug: 'docs/plugins' },
            { label: 'Development', slug: 'docs/development' },
            { label: 'Architecture', slug: 'docs/architecture' },
            { label: 'Written in-house', slug: 'docs/in-house' },
            { label: 'Requirements', slug: 'docs/requirements' },
          ],
        },
      ],
    }),
  ],
});
