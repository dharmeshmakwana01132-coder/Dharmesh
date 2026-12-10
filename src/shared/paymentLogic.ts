export interface UpiUriParams {
  upiId: string;
  payeeName: string;
  amountPaise: number;
  orderNumber: string;
  note?: string;
}

const UPI_VPA_REGEX = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,32}$/;
const UPI_UTR_REGEX = /^[A-Za-z0-9]{10,24}$/;

export function isValidUpiId(vpa: string): boolean {
  const trimmed = vpa.trim();
  if (!trimmed || trimmed.length > 100) return false;
  return UPI_VPA_REGEX.test(trimmed);
}

export function isValidUpiUtr(utr: string): boolean {
  const cleaned = utr.trim().replace(/\s+/g, '');
  return UPI_UTR_REGEX.test(cleaned);
}

export function normalizeUpiUtr(utr: string): string {
  return utr.trim().replace(/\s+/g, '').toUpperCase();
}

export function formatInrExactDecimals(amountPaise: number): string {
  return (Math.max(0, Number(amountPaise || 0)) / 100).toFixed(2);
}

export function buildUpiIntentUri(params: UpiUriParams): string {
  const upiId = params.upiId.trim();
  if (!isValidUpiId(upiId)) {
    throw new Error('A valid UPI ID (e.g. name@okaxis) is required to build a UPI payment link.');
  }

  const payeeName = (params.payeeName || 'Project Market').trim().slice(0, 60) || 'Project Market';
  const amount = formatInrExactDecimals(params.amountPaise);
  const txnRef = params.orderNumber.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 35) || 'PMORDER';
  const note = (params.note || `Project Market Order ${params.orderNumber}`)
    .replace(/[\r\n]/g, ' ')
    .trim()
    .slice(0, 80);

  const query = new URLSearchParams({
    pa: upiId,
    pn: payeeName,
    tr: txnRef,
    tn: note,
    am: amount,
    cu: 'INR',
  });

  return `upi://pay?${query.toString()}`;
}
