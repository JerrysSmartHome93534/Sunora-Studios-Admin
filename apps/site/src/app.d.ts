import type { PageView } from './lib/server/view.ts';

declare global {
  namespace App {
    interface Locals {
      /** The page the hook built; the routes only draw it. */
      view: PageView;
    }
  }
}
export {};
