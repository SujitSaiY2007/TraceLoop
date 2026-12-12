// Cart and stock for the campus store (REQ-2). Prices are in paise.

export const PRICES: Record<string, number> = { pen: 120, notebook: 350, lamp: 2499, mug: 899 };
export const FREE_SHIPPING_MIN_ITEMS = 10;
export const SHIPPING_FEE = 499;
export const DISCOUNT_CODES: Record<string, number> = { STUDENT10: 0.1 };

export interface Mailer {
  send(to: string, subject: string, body: string): void;
}

export type AddResult = { ok: true } | { ok: false; message: string };

export class Inventory {
  private stock = new Map<string, number>();

  constructor(initial: Record<string, number>) {
    for (const [sku, qty] of Object.entries(initial)) {
      this.stock.set(sku, qty);
    }
  }

  available(sku: string): number {
    return this.stock.get(sku) ?? 0;
  }

  take(sku: string, qty: number): void {
    this.stock.set(sku, this.available(sku) - qty);
  }

  putBack(sku: string, qty: number): void {
    this.stock.set(sku, this.available(sku) + qty);
  }
}

export class Cart {
  private lines = new Map<string, number>();
  private discount = 0;

  constructor(private inventory: Inventory) {}

  add(sku: string, qty: number): AddResult {
    if (qty > this.inventory.available(sku)) {
      return { ok: false, message: 'Not enough stock' };
    }
    this.inventory.take(sku, qty);
    this.lines.set(sku, (this.lines.get(sku) ?? 0) + qty);
    return { ok: true };
  }

  remove(sku: string): void {
    const qty = this.lines.get(sku) ?? 0;
    this.lines.delete(sku);
    this.inventory.putBack(sku, qty);
  }

  itemCount(): number {
    let count = 0;
    for (const qty of this.lines.values()) {
      count += qty;
    }
    return count;
  }

  total(): number {
    let sum = 0;
    for (const [sku, qty] of this.lines) {
      sum += (PRICES[sku] ?? 0) * qty;
    }
    return sum;
  }

  shipping(): number {
    if (this.itemCount() > FREE_SHIPPING_MIN_ITEMS) {
      return 0;
    }
    return SHIPPING_FEE;
  }

  applyCode(code: string): boolean {
    const rate = DISCOUNT_CODES[code];
    if (rate === undefined) {
      return false;
    }
    this.discount = rate;
    return true;
  }

  amountDue(): number {
    return Math.round(this.total() * (1 - this.discount)) + this.shipping();
  }

  checkout(email: string, mailer: Mailer): number {
    const due = this.amountDue();
    mailer.send(email, 'Order confirmed', `Thanks for your order. Amount due: ${formatPrice(due)}`);
    return due;
  }
}

export function formatPrice(paise: number): string {
  return `Rs ${(paise / 100).toFixed(2)}`;
}
