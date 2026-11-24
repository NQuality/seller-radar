// What the site's modules add to the web pages (site/modules/index.ts).
import type { WebModule } from "@aihot/web/modules";
import { sellerImpactWeb } from "@aihot/seller-impact/web";

export const WEB_MODULES: readonly WebModule[] = [sellerImpactWeb];
