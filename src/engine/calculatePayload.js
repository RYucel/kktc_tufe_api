import { calculateInflationBetween } from "./calculator.js";

/**
 * GET /api/v1/calculate yanıtı.
 *
 * Express ve Cloudflare Worker aynı fonksiyonu çağırır; doğrulama tek yerde
 * yaşar ve iki çalışma ortamı aynı hatayı aynı şekilde reddeder.
 */

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

const isBlank = (value) => value === undefined || value === null || String(value).trim() === "";

function readNumber(value, fallback) {
  return isBlank(value) ? fallback : Number(value);
}

export function calculatePayload(records, query = {}) {
  if (isBlank(query.start_year) || isBlank(query.start_month)) {
    throw badRequest(
      "start_year ve start_month parametreleri zorunludur. " +
        "Örnek: /api/v1/calculate?start_year=2023&start_month=1&end_year=2024&end_month=12&amount=10000"
    );
  }

  const latest = records[records.length - 1];

  try {
    return {
      success: true,
      ...calculateInflationBetween(
        records,
        readNumber(query.start_year),
        readNumber(query.start_month),
        readNumber(query.end_year, latest?.year),
        readNumber(query.end_month, latest?.month),
        readNumber(query.amount, 100)
      ),
    };
  } catch (err) {
    throw badRequest(err.message);
  }
}
