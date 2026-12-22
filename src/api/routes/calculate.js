import { Router } from "express";
import { dataStore } from "../../engine/dataStore.js";
import { calculatePayload } from "../../engine/calculatePayload.js";

const router = Router();

/**
 * GET /api/v1/calculate
 * İki tarih arasındaki bileşik enflasyonu ve girilen tutarın bugünkü/hedef tarihteki alım gücü karşılığını hesaplar.
 * Query parametreleri:
 *  - start_year (zorunlu)
 *  - start_month (zorunlu, 1-12)
 *  - end_year (opsiyonel, varsayılan: en son kaydın yılı)
 *  - end_month (opsiyonel, varsayılan: en son kaydın ayı)
 *  - amount (opsiyonel, varsayılan: 100)
 */
router.get("/calculate", (req, res, next) => {
  try {
    return res.json(calculatePayload(dataStore.records, req.query));
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ success: false, error: err.message });
    }
    return next(err);
  }
});

export default router;
