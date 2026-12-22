import { appendFileSync } from "node:fs";
import { fetchTufeData } from "../engine/tufeSource.js";
import { dataStore } from "../engine/dataStore.js";
import { syncItemsFromGithub } from "../engine/syncItemsService.js";

/**
 * Geçici hatalar (ağ kesintisi, GitHub 5xx) önce tekrar denenir. Yine olmazsa
 * senkronizasyon durmaz: veri olduğu gibi kalır, akışın geri kalanı (test,
 * yayın) sürer. Ama hata CI'a "failed" çıktısıyla bildirilir ve iş sonunda
 * kırmızı biter; güncellenemeyen veri "başarılı" görünmez. Ancak err.fatal
 * işaretli hatalar insan müdahalesi gerektirir (ör. CSV'nin yanlış depoya
 * yüklenmesi) - bunlar sessizce geçilmez, çalışma başarısız olur.
 */
async function withRetry(fn, attempts = 3, delayMs = 5000) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (err.fatal || i >= attempts) throw err;
      console.warn(`Deneme ${i}/${attempts} başarısız (${err.message}), tekrar deneniyor...`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

/** Ölümcül olmayan hatayı GitHub Actions'ta görünür kılar. */
function reportFailure(label, err) {
  console.error(`::error::${label} güncellenemedi: ${err.message.split("\n")[0]}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, "failed=true\n");
}

async function main() {
  console.log("==========================================");
  console.log("   KKTC TÜFE & Sepet Veri Senkronizasyonu");
  console.log("==========================================");

  const fatalErrors = [];
  let failed = false;

  try {
    await dataStore.init();

    console.log("1. Genel TÜFE verisi kktc_tufe veri deposundan çekiliyor...");
    try {
      const { records, meta } = await withRetry(() => fetchTufeData(dataStore.getMeta()));
      const result = await dataStore.save(records, meta);
      console.log(`✓ Genel TÜFE tamamlandı: ${records.length} kayıt (Değişiklik: ${result.changed ? "EVET" : "HAYIR"}) [${meta.dataSource}]`);
    } catch (tufeErr) {
      if (tufeErr.fatal) fatalErrors.push(tufeErr);
      else {
        failed = true;
        reportFailure("Genel TÜFE", tufeErr);
      }
    }

    console.log("\n2. Sepet Madde Fiyatları kktc_tufe veri deposundan çekiliyor...");
    try {
      const itemResult = await withRetry(syncItemsFromGithub);
      console.log(`✓ Sepet Madde Fiyatları tamamlandı: ${itemResult.itemCount} kalem (${itemResult.startPeriod} - ${itemResult.endPeriod}) (Değişiklik: ${itemResult.changed ? "EVET" : "HAYIR"})`);
    } catch (itemErr) {
      if (itemErr.fatal) fatalErrors.push(itemErr);
      else {
        failed = true;
        reportFailure("Sepet fiyatları", itemErr);
      }
    }

    if (fatalErrors.length > 0) {
      console.error("\n==========================================");
      console.error("   ❌ SENKRONİZASYON DURDURULDU");
      console.error("==========================================");
      for (const err of fatalErrors) {
        console.error(`\n${err.message}`);
        // GitHub Actions özet panelinde kırmızı olarak görünür
        console.error(`::error::${err.message.split("\n")[0]}`);
      }
      process.exit(1);
    }

    console.log("\n==========================================");
    console.log(failed ? "   ⚠️ Senkronizasyon EKSİK: mevcut veri korundu" : "   Senkronizasyon Başarıyla Tamamlandı!");
    console.log("==========================================");
  } catch (err) {
    console.error("Senkronizasyon sırasında hata oluştu:", err.message);
    process.exit(1);
  }
}

main();
