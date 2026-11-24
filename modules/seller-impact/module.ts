import { defineModule } from "@aihot/contracts/modules";

export const sellerImpactModule = defineModule({
  name: "seller-impact",
  pages: [{ path: "impact", file: "web/impact.tsx", id: "seller-impact" }],
  adminPages: [{ path: "admin/seller-impact", file: "web/admin.tsx", id: "admin-seller-impact" }],
  apiPaths: [/^\/api\/site\/seller-impact(?:\/|$)/, /^\/api\/admin\/seller-impact(?:\/|$)/],
});
