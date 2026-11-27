// @tpl/theme: the public site's components, also used by the admin's live preview.
//
//   <PageLayout item={...} ctx={...} />   one page (header, title, lead, cover, body, footer)
//   <Blocks blocks={...} ctx={...} />     a body; one component per block type in @tpl/core/blocks
//   <CollectionList collection={...} ctx={...} />   a collection's list (feed, curated, by_year, grid; upcoming/past)
//   site.css                              the base stylesheet (classes t-*); import '@tpl/theme/site.css'
//
// Components never fetch and use no browser APIs at render time, so they server-render on the site Worker and mount
// client-side in the admin preview. All outside data (media URLs, snippets, forms) arrives in a ThemeContext.
export { default as PageLayout } from './PageLayout.svelte';
export { default as Blocks } from './Blocks.svelte';
export { default as Placeholder } from './Placeholder.svelte';
export { default as CollectionList } from './CollectionList.svelte';
export { emptyContext, embedSrc, placeholderImage, type Block, type ListEntry, type MenuLink, type ThemeCollection, type ThemeContext, type ThemeForm, type ThemeItem } from './types.ts';
