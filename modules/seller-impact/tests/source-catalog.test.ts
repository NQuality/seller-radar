import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { test } from "node:test";
import { config } from "@aihot/backend/config";
import { catalogErrors, validateCatalog } from "../../../scripts/validate-seller-sources.ts";

const sources = JSON.parse(readFileSync(new URL("../../../industry/sources.json", import.meta.url), "utf8")).sources;

test("candidate catalog keeps the V1 source and safety boundaries", () => {
  assert.equal(sources.length, 50);
  assert.equal(sources.filter((source: { enabled?: boolean }) => source.enabled !== false).length, 34);
  assert.deepEqual(catalogErrors(sources), []);
});

test("source validation awaits static-page failures before retrying and reports persistent failures", async () => {
  const previous = config.allowPrivateNetworkFetch;
  config.allowPrivateNetworkFetch = true;
  let listingHits = 0;
  let alwaysFail = false;
  const server = createServer((req, res) => {
    if (req.url === "/listing") {
      listingHits += 1;
      if (alwaysFail || listingHits === 1) { res.writeHead(404); res.end("Missing listing"); return; }
      res.setHeader("content-type", "text/html");
      res.end('<article><h2><a href="/notice">Official seller change</a></h2><time>2026-10-20T10:00:00Z</time></article>');
    } else {
      res.setHeader("content-type", "text/html");
      res.end('<html><head><meta name="description" content="Official notice describing an important change to seller fulfilment fees and its effective date."></head><body><p>Official seller notice.</p></body></html>');
    }
  });
  try {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const source = { id: "fake-static", name: "Fake static source", kind: "web_list" as const, enabled: true,
      tags: ["市场:US"], config: { url: `http://127.0.0.1:${address.port}/listing`, parseMode: "html",
        itemSelector: "article", titleSelector: "h2", linkSelector: "a", publishedAtSelector: "time",
        detail: { summarySelector: 'meta[name="description"]' } } };
    const recovered = await validateCatalog([source]);
    assert.equal(recovered.results[0]!.state, "PASS", recovered.results[0]!.detail ?? "static source must recover");
    assert.equal(listingHits, 2);
    listingHits = 0;
    const invalid = { ...source, id: "invalid-static", site_fulltext: true };
    const mixed = await validateCatalog([invalid, source]);
    assert.deepEqual(mixed.results.map((result) => result.state), ["FAIL", "PASS"]);
    assert.match(mixed.results[0]!.detail!, /不得启用全文/);
    assert.equal(listingHits, 2, "only the valid source may make its initial request and retry");
    alwaysFail = true;
    listingHits = 0;
    const failed = await validateCatalog([source]);
    assert.equal(failed.results[0]!.state, "FAIL");
    assert.equal(listingHits, 2);
    assert.match(failed.results[0]!.detail!, /404/);
    assert.equal(failed.counts.failingEnabled, 1);
  } finally {
    config.allowPrivateNetworkFetch = previous;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
