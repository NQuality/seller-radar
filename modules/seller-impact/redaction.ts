export interface RedactionResult {
  text: string;
  replacements: Record<string, number>;
  remainingWarnings: string[];
}

interface Rule { label: string; pattern: RegExp }

// These rules intentionally favor over-redaction. The browser preview stays editable before submission.
const RULES: readonly Rule[] = [
  { label: "邮箱", pattern: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu },
  { label: "订单号", pattern: /\b\d{3}-\d{7}-\d{7}\b/g },
  { label: "ASIN", pattern: /\bB0[A-Z0-9]{8}\b/gi },
  { label: "卖家ID", pattern: /\bA[A-Z0-9]{12,16}\b/g },
  { label: "货件ID", pattern: /\b(?:FBA|FBM)[A-Z0-9]{6,}\b/gi },
  { label: "Merchant Token", pattern: /\b(?:merchant\s*token|merchant\s*id)\s*[:：=#-]?\s*[A-Z0-9_-]{8,}\b/giu },
  { label: "Case ID", pattern: /\b(?:case|案件|工单)(?:\s*id|编号)?\s*[:：=#-]?\s*[A-Z0-9-]{5,}\b/giu },
  { label: "SKU", pattern: /\bSKU\s*[:：=#-]?\s*[A-Z0-9._/-]{2,}\b/giu },
  { label: "姓名", pattern: /(?:姓名|联系人|contact\s*name|full\s*name|name)\s*[:：]\s*[^\n,，;；]{2,40}/giu },
  { label: "地址", pattern: /(?:地址|收件地址|退货地址|business\s*address|shipping\s*address|address)\s*[:：]\s*[^\n]{5,160}/giu },
  {
    label: "电话",
    pattern: /(?<![A-Z0-9])(?!(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{3}-\d{7}-\d{7})\b)(?:\+?\d[\d ()-]{7,}\d)(?![A-Z0-9])/g,
  },
] as const;

function replacement(label: string): string {
  return `[已脱敏:${label}]`;
}

export function redactSellerNotice(raw: string, additionalNames: string[] = []): RedactionResult {
  let text = raw.normalize("NFKC");
  const replacements: Record<string, number> = {};
  const replace = (pattern: RegExp, label: string) => {
    text = text.replace(pattern, () => {
      replacements[label] = (replacements[label] ?? 0) + 1;
      return replacement(label);
    });
  };
  for (const rule of RULES) replace(rule.pattern, rule.label);
  for (const name of additionalNames.map((value) => value.trim()).filter((value) => value.length >= 2)) {
    replace(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu"), "姓名");
  }
  const remainingWarnings = sensitiveWarnings(text);
  return { text, replacements, remainingWarnings };
}

/** A fail-closed server check too; it receives only the already-redacted preview. */
export function sensitiveWarnings(text: string): string[] {
  const warnings: string[] = [];
  for (const rule of RULES) {
    rule.pattern.lastIndex = 0;
    if (rule.pattern.test(text)) warnings.push(rule.label);
    rule.pattern.lastIndex = 0;
  }
  return [...new Set(warnings)];
}
