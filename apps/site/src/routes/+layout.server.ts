import type { LayoutServerLoad } from './$types';

// No JavaScript is sent to visitors: pages are server-rendered HTML and plain forms. That also keeps the CSP free of
// inline-script hashes. Every URL is a "page" for the router, which answers its own trailing-slash rules.
export const csr = false;
export const prerender = false;
export const trailingSlash = 'ignore';

export const load: LayoutServerLoad = ({ locals }) => ({ view: locals.view });
