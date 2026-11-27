import adapter from '@sveltejs/adapter-static';
import tailwindcss from '@tailwindcss/vite';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    tailwindcss(),
    // Interface language: messages/{en,es}.json compiled to typed functions. The language is remembered in
    // localStorage, then the browser language, then English. The compile reads project.inlang/cache (committed), so it works offline.
    paraglideVitePlugin({ project: './project.inlang', outdir: './src/lib/paraglide', strategy: ['localStorage', 'preferredLanguage', 'baseLocale'] }),
    sveltekit({
      preprocess: vitePreprocess(),
      // client-rendered shell: every path gets index.html (the Worker's assets use single-page-application fallback)
      adapter: adapter({ pages: 'build', assets: 'build', fallback: 'index.html', strict: true }),
    }),
  ],
});
