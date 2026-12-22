import assert from "node:assert/strict";
import app from "../src/worker.js";
import { createApp } from "../src/api/app.js";
import { dataStore } from "../src/engine/dataStore.js";
import { ItemsStore } from "../src/engine/itemsStore.js";
import { parseItemPricesFromText } from "../src/engine/csvParser.js";
import { REDENOMINATION } from "../src/constants.js";
import wageDoc from "../data/wage.json" with { type: "json" };

console.log("=== HESAPLAYICI VE EKSİK FİYAT TESTLERİ ===");

await dataStore.init();
const server = createApp().listen(0);
await new Promise((resolve) => server.once("listening", resolve));
const base = `http://127.0.0.1:${server.address().port}`;

/** Aynı isteği iki çalışma ortamına da atar, yanıtların aynı olduğunu doğrular. */
async function both(path) {
  const edge = await app.request(path);
  const node = await fetch(base + path);
  const body = await edge.json();
  assert.equal(edge.status, node.status, path);
  assert.deepEqual(body, await node.json(), path);
  return { status: edge.status, body };
}
const calc = (query) => both(`/api/v1/calculate?${query}`);

try {
  console.log("[Test 1] 2005 para birimi geçişi");
  assert.equal(REDENOMINATION.from, wageDoc.currency.redenominationFrom);
  assert.equal(REDENOMINATION.factor, wageDoc.currency.factor);

  const dec = dataStore.getByYearMonth(2005, 1).aylikYuzde;
  let { body } = await calc("start_year=2004&start_month=12&end_year=2005&end_month=1&amount=100000000");
  assert.equal(body.query.initialCurrency, "TRL");
  assert.equal(body.result.revaluedCurrency, "TRY");
  assert.equal(body.result.revaluedAmount, Math.round(100 * (1 + dec / 100) * 100) / 100);

  // Geçişin tek tarafında kalan aralıkta altı sıfır atılmaz
  ({ body } = await calc("start_year=1990&start_month=1&end_year=1990&end_month=2&amount=10000"));
  assert.equal(body.result.revaluedCurrency, "TRL");
  assert.ok(body.result.revaluedAmount > 5000);

  ({ body } = await calc("start_year=1990&start_month=1&end_year=2026&end_month=11&amount=10000"));
  assert.ok(body.result.revaluedAmount > 900 && body.result.revaluedAmount < 1000);
  assert.ok(body.result.purchasingPowerRatio > 0, "uzun aralıkta oran 0'a yuvarlanmamalı");

  console.log("[Test 2] Başlangıç ayının enflasyonu sayılmaz");
  ({ body } = await calc("start_year=2026&start_month=11&end_year=2026&end_month=11&amount=100"));
  assert.equal(body.result.revaluedAmount, 100);
  assert.equal(body.result.monthCount, 0);

  ({ body } = await calc("start_year=2024&start_month=1&end_year=2024&end_month=2"));
  assert.equal(body.result.cumulativeInflationPct, dataStore.getByYearMonth(2024, 2).aylikYuzde);

  // Reel asgari ücretle aynı yöntem: aynı tutar, aynı iki dönem, aynı sonuç
  const wage = (await both("/api/v1/wage/real?base=2026-11&start_period=1995-06&end_period=1995-06")).body.data[0];
  ({ body } = await calc(`start_year=1995&start_month=6&end_year=2026&end_month=11&amount=${wage.nominalAmount}`));
  assert.ok(Math.abs(body.result.revaluedAmount - wage.realAmount) <= 0.01 * Math.max(1, wage.realAmount / 1e4));

  console.log("[Test 3] Hatalı girdiler 400 döner");
  for (const query of [
    "start_year=2024&start_month=13",
    "start_year=2024&start_month=0",
    "start_year=2024&start_month=1.5",
    "start_year=2024&start_month=1&end_year=2024&end_month=13",
    "start_year=2024&start_month=1&amount=abc",
    "start_year=2024&start_month=1&amount=Infinity",
    "start_year=abc&start_month=1",
    "start_year=1950&start_month=1",
    "start_year=1977&start_month=2",
    "start_year=2024&start_month=1&end_year=2099&end_month=5",
    "start_year=2024&start_month=6&end_year=2024&end_month=5",
    "start_year=2024",
    "",
  ]) {
    const res = await calc(query);
    assert.equal(res.status, 400, query);
    assert.equal(res.body.success, false, query);
  }
  assert.equal((await calc("start_year=1977&start_month=3")).status, 200, "serinin ilk ayı geçerli");

  console.log("[Test 4] Fiyatı olmayan ay 0 değil null");
  const { payload, meta } = parseItemPricesFromText(
    "Tarih,Karpuz,Hiç\n30/06/2026,0,\n31/07/2026,10,0\n31/08/2026,20,\n30/09/2026,0,0\n"
  );
  assert.deepEqual(payload.items[0].prices, [null, 10, 20, null]);
  assert.deepEqual(payload.items[1].prices, [null, null, null, null]);

  const store = new ItemsStore();
  await store.init(payload, meta);
  const [karpuz, hic] = store.getItems().data;
  assert.equal(karpuz.latestPrice, null);
  assert.equal(karpuz.lastKnownPrice, 20);
  assert.equal(karpuz.lastKnownPeriod, "2026-08");
  assert.equal(karpuz.firstPeriod, "2026-07");
  assert.equal(karpuz.totalChangePercentage, 100);
  assert.equal(hic.lastKnownPrice, null);
  assert.equal(hic.lastKnownPeriod, null);
  assert.equal(hic.totalChangePercentage, null);

  const changes = store.getItemHistory("karpuz").history.map((h) => h.monthlyChangePercentage);
  assert.deepEqual(changes, [null, null, 100, null]);
  assert.equal(store.getPricesByPeriod("2026-09").data[0].monthlyChangePercentage, null);

  console.log("[Test 5] sort=desc istatistikleri değiştirmez");
  const asc = store.getItemHistory("karpuz");
  const desc = store.getItemHistory("karpuz", { sort: "desc" });
  assert.deepEqual(desc.statistics, asc.statistics);
  assert.equal(desc.startPeriod, "2026-06");
  assert.deepEqual(desc.history, [...asc.history].reverse());

  console.log("[Test 6] Yayındaki sepette 0 fiyat yok, hata metni gerçek aralığı söyler");
  const live = (await both("/api/v1/items?limit=1000")).body;
  assert.ok(live.data.every((it) => it.latestPrice === null || it.latestPrice > 0));
  const missing = await both("/api/v1/prices?period=2099-01");
  assert.equal(missing.status, 404);
  assert.ok(missing.body.error.includes(live.meta.endPeriod));

  console.log("🎉 HESAPLAYICI VE EKSİK FİYAT TESTLERİ BAŞARIYLA GEÇTİ!");
} finally {
  server.close();
}
