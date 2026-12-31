// Amounts are integer fen; one percentage point is 100 basis points.
type BillAmount = { status: string; amount: number | null; amount_fen?: number | null };
export const billFenOf = (b: BillAmount) => b.amount_fen ?? Math.round(Number(b.amount) * 100);
export const isBillConfirmed = (b: BillAmount) => b.status === 'confirmed' &&
  (b.amount_fen != null || b.amount != null) && Number.isSafeInteger(billFenOf(b));
export const pctBp = (part: number, total: number) => total > 0 ? Math.round(part * 10000 / total) : null;
export const pct = (part: number, total: number) => (pctBp(part, total) ?? 0) / 100;
export const cappedCount = (done: number, target: number) => Math.min(done, target);
export const noteCharacters = (text: string) => text.replace(/\s+/g, '').length;
