import { defineWebModule } from "@aihot/web/modules";
import { IconChart } from "@aihot/web/components/icons";

export const sellerImpactWeb = defineWebModule({
  name: "seller-impact",
  sidebar: { section: "内容", items: [{ to: "/impact", label: "卖家影响榜", icon: IconChart }] },
  tabs: [{ key: "impact", to: "/impact", label: "影响", icon: IconChart }],
  tools: [{ to: "/impact", label: "卖家影响与行动榜", icon: <IconChart size={17} /> }],
  admin: {
    content: [{ to: "/admin/seller-impact", label: "影响审核", count: "seller-impact-review", tone: "bad" }],
  },
});
