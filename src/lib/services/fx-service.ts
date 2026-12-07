import { getDb } from "../db";

export interface FxRatesSnapshot {
  baseCurrency: string;
  source: string;
  sourceUrl: string;
  rateDate: string;
  rates: Record<string, number>;
  fetchedAt: string;
  freshness: "fresh" | "stale" | "unavailable";
  error?: string;
}

export function getCachedFxRates(base = "USD"): FxRatesSnapshot | null {
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM fx_rates WHERE base_currency = ?`)
    .get(base.toUpperCase()) as
    | {
        base_currency: string;
        source: string;
        source_url: string;
        rate_date: string;
        rates_json: string;
        fetched_at: string;
      }
    | undefined;

  if (!row) return null;

  const ageHours = (Date.now() - new Date(row.fetched_at).getTime()) / (1000 * 3600);
  return {
    baseCurrency: row.base_currency,
    source: row.source,
    sourceUrl: row.source_url,
    rateDate: row.rate_date,
    rates: JSON.parse(row.rates_json) as Record<string, number>,
    fetchedAt: row.fetched_at,
    freshness: ageHours <= 24 ? "fresh" : "stale",
  };
}

export async function refreshLiveFxRates(base = "USD"): Promise<FxRatesSnapshot> {
  const upperBase = base.toUpperCase();
  const url = `https://api.frankfurter.app/latest?from=${encodeURIComponent(upperBase)}`;
  const now = new Date().toISOString();

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`Frankfurter API HTTP ${res.status}`);
    const data = (await res.json()) as {
      base: string;
      date: string;
      rates: Record<string, number>;
    };

    const ratesWithBase = { [upperBase]: 1, ...data.rates };
    const db = getDb();
    db.prepare(
      `INSERT INTO fx_rates (base_currency, source, source_url, rate_date, rates_json, fetched_at)
       VALUES (?, 'Frankfurter (European Central Bank)', ?, ?, ?, ?)
       ON CONFLICT(base_currency) DO UPDATE SET
         source = excluded.source,
         source_url = excluded.source_url,
         rate_date = excluded.rate_date,
         rates_json = excluded.rates_json,
         fetched_at = excluded.fetched_at`
    ).run(upperBase, url, data.date, JSON.stringify(ratesWithBase), now);

    return {
      baseCurrency: upperBase,
      source: "Frankfurter (European Central Bank)",
      sourceUrl: url,
      rateDate: data.date,
      rates: ratesWithBase,
      fetchedAt: now,
      freshness: "fresh",
    };
  } catch (err) {
    const cached = getCachedFxRates(upperBase);
    if (cached) {
      return {
        ...cached,
        freshness: "stale",
        error: err instanceof Error ? err.message : "Live FX fetch failed; using cached rates.",
      };
    }
    return {
      baseCurrency: upperBase,
      source: "Frankfurter (European Central Bank)",
      sourceUrl: url,
      rateDate: "",
      rates: {},
      fetchedAt: now,
      freshness: "unavailable",
      error: err instanceof Error ? err.message : "Live FX rates unavailable.",
    };
  }
}

export function convertCurrencyAmount(
  amount: number,
  fromCurrency: string,
  targetCurrency: string,
  snapshot: FxRatesSnapshot | null
): number | null {
  const from = fromCurrency.toUpperCase();
  const to = targetCurrency.toUpperCase();
  if (from === to) return amount;
  if (!snapshot || snapshot.freshness === "unavailable") return null;

  const base = snapshot.baseCurrency.toUpperCase();
  const fromRate = from === base ? 1 : snapshot.rates[from];
  const toRate = to === base ? 1 : snapshot.rates[to];
  if (!fromRate || !toRate) return null;

  const inBase = amount / fromRate;
  return Number((inBase * toRate).toFixed(2));
}
