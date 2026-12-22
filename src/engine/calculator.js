import { REDENOMINATION } from "../constants.js";

/**
 * KKTC TÜFE Finansal ve Kümülatif Hesaplama Motoru
 */

/**
 * Verilen aylık oranlar dizisi için bileşik kümülatif değişim oranını (%) hesaplar.
 * Formül: [ ∏ (1 + r_i / 100) - 1 ] * 100
 * @param {number[]} monthlyRates 
 * @returns {number}
 */
export function compoundRates(monthlyRates) {
  if (!monthlyRates || monthlyRates.length === 0) return 0;
  let multiplier = 1;
  for (const rate of monthlyRates) {
    if (rate !== null && rate !== undefined && !Number.isNaN(rate)) {
      multiplier *= (1 + rate / 100);
    }
  }
  const cumulativePct = (multiplier - 1) * 100;
  return Math.round(cumulativePct * 10000) / 10000;
}

/**
 * Belirli bir yıla ait 1. Dönem (Ocak-Haziran) ve 2. Dönem (Temmuz-Aralık)
 * maaş ve hayat pahalılığı kümülatif oranlarını hesaplar.
 * @param {Array} records Yıla ait veya tüm kayıtlar
 * @param {number} year Hesaplanacak yıl
 */
export function calculateYearPeriods(records, year) {
  const yearRecords = records.filter((r) => r.year === year);
  const byMonth = new Map(yearRecords.map((r) => [r.month, r]));

  // 1. Dönem: Ocak - Haziran (Aylar: 1, 2, 3, 4, 5, 6)
  const p1Rates = [];
  let p1AvailableMonths = 0;
  for (let m = 1; m <= 6; m++) {
    if (byMonth.has(m) && byMonth.get(m).aylikYuzde !== null) {
      p1Rates.push(byMonth.get(m).aylikYuzde);
      p1AvailableMonths++;
    }
  }

  // Eğer Haziran verisi varsa, resmi Haziran yılbaşından bu yana (yilBasindanYuzde) değeri direkt 1. Dönem kümülatifidir.
  const juneRecord = byMonth.get(6);
  const period1Rate = juneRecord && juneRecord.yilBasindanYuzde !== null
    ? juneRecord.yilBasindanYuzde
    : compoundRates(p1Rates);

  // 2. Dönem: Temmuz - Aralık (Aylar: 7, 8, 9, 10, 11, 12)
  const p2Rates = [];
  let p2AvailableMonths = 0;
  for (let m = 7; m <= 12; m++) {
    if (byMonth.has(m) && byMonth.get(m).aylikYuzde !== null) {
      p2Rates.push(byMonth.get(m).aylikYuzde);
      p2AvailableMonths++;
    }
  }
  const period2Rate = compoundRates(p2Rates);

  return {
    year,
    period1: {
      name: "1. Dönem (Ocak - Haziran)",
      isComplete: p1AvailableMonths === 6,
      availableMonths: p1AvailableMonths,
      cumulativeRate: period1Rate,
      officialJuneYtd: juneRecord ? juneRecord.yilBasindanYuzde : null,
    },
    period2: {
      name: "2. Dönem (Temmuz - Aralık)",
      isComplete: p2AvailableMonths === 6,
      availableMonths: p2AvailableMonths,
      cumulativeRate: period2Rate,
      calculationMethod: "Temmuz-Aralık aylık oranlarının bileşik çarpımı",
    },
    annualTotal: {
      availableTotalMonths: p1AvailableMonths + p2AvailableMonths,
      decemberYtd: byMonth.get(12) ? byMonth.get(12).yilBasindanYuzde : null,
      compoundedAnnual: compoundRates([...p1Rates, ...p2Rates]),
    },
  };
}

/** Dönemin para birimi: 2005-01 öncesi eski TL (TRL), sonrası TL (TRY). */
function currencyOf(period) {
  return period >= REDENOMINATION.from ? "TRY" : "TRL";
}

function toPeriod(year, month) {
  return `${year}-${String(month).padStart(2, "0")}`;
}

/** Uzun aralıklarda oran 4 ondalığa sığmaz ve 0 görünür; o durumda 4 anlamlı basamak verilir. */
function roundRatio(ratio) {
  return ratio >= 0.1 ? Math.round(ratio * 10000) / 10000 : Number(ratio.toPrecision(4));
}

/**
 * İki tarih arasındaki kümülatif enflasyonu ve girilen tutarın hedef tarihteki karşılığını hesaplar.
 *
 * Başlangıç ayının kendi enflasyonu sayılmaz: sonuç, iki ayın fiyat düzeyleri
 * arasındaki orandır. Aynı ay seçilirse tutar değişmez. Reel asgari ücret
 * (wageStore.getReal) de aynı yöntemi kullanır.
 *
 * Tutar başlangıç döneminin para biriminde okunur, sonuç bitiş döneminin para
 * birimindedir; 2005'teki altı sıfır atılması burada uygulanır.
 *
 * @param {Array} allRecords Tüm TÜFE kayıtları (kronolojik sıralı)
 * @param {number} startYear Başlangıç yılı
 * @param {number} startMonth Başlangıç ayı
 * @param {number} endYear Bitiş yılı
 * @param {number} endMonth Bitiş ayı
 * @param {number} [amount=100] Değerlenecek para tutarı
 */
export function calculateInflationBetween(allRecords, startYear, startMonth, endYear, endMonth, amount = 100) {
  if (![startYear, startMonth, endYear, endMonth].every(Number.isInteger) || !Number.isFinite(amount)) {
    throw new Error("Sayısal değerler geçersiz.");
  }
  if (startMonth < 1 || startMonth > 12 || endMonth < 1 || endMonth > 12) {
    throw new Error("Aylar 1 ile 12 arasında olmalıdır.");
  }
  if (allRecords.length === 0) {
    throw new Error("Yüklü TÜFE verisi bulunamadı.");
  }

  const startKey = startYear * 100 + startMonth;
  const endKey = endYear * 100 + endMonth;

  if (startKey > endKey) {
    throw new Error("Başlangıç tarihi bitiş tarihinden sonra olamaz.");
  }

  const keyOf = (r) => r.year * 100 + r.month;
  const first = allRecords[0];
  const last = allRecords[allRecords.length - 1];
  if (startKey < keyOf(first) || endKey > keyOf(last)) {
    throw new Error(
      `Seçilen tarihler TÜFE serisinin dışında. Kapsam: ` +
        `${toPeriod(first.year, first.month)} - ${toPeriod(last.year, last.month)}.`
    );
  }

  const monthlyRates = allRecords
    .filter((r) => keyOf(r) > startKey && keyOf(r) <= endKey)
    .map((r) => r.aylikYuzde);

  const startDate = toPeriod(startYear, startMonth);
  const endDate = toPeriod(endYear, endMonth);
  const initialCurrency = currencyOf(startDate);
  const revaluedCurrency = currencyOf(endDate);
  const redenomination = initialCurrency === revaluedCurrency ? 1 : REDENOMINATION.factor;

  const cumulativePercentage = compoundRates(monthlyRates);
  const multiplier = 1 + cumulativePercentage / 100;
  const revaluedAmount = Math.round((amount * multiplier * 100) / redenomination) / 100;

  const label = (currency) => (currency === "TRL" ? "eski TL" : "TL");

  return {
    query: {
      startDate,
      endDate,
      initialAmount: amount,
      initialCurrency,
    },
    result: {
      monthCount: monthlyRates.length,
      cumulativeInflationPct: cumulativePercentage,
      multiplier: Math.round(multiplier * 10000) / 10000,
      revaluedAmount,
      revaluedCurrency,
      purchasingPowerRatio: roundRatio(1 / multiplier),
      note:
        `${startDate} dönemindeki ${amount.toLocaleString("tr-TR")} ${label(initialCurrency)}, ` +
        `${endDate} döneminde ${revaluedAmount.toLocaleString("tr-TR")} ${label(revaluedCurrency)} tutarına eşdeğerdir.`,
    },
  };
}
