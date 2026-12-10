import { expect, test, vi } from 'vitest';
import { Cart, DISCOUNT_CODES, Inventory } from '../src/cart.js';

function setup() {
  const inventory = new Inventory({ pen: 40, notebook: 15, lamp: 2, mug: 6 });
  const cart = new Cart(inventory);
  return { cart, inventory };
}

test('REQ-2.1 adding an item reduces its stock by the quantity added', () => {
  const { cart, inventory } = setup();
  expect(cart.add('pen', 3)).toEqual({ ok: true });
  expect(inventory.available('pen')).toBe(37);
  expect(cart.itemCount()).toBe(3);
});

test('REQ-2.2 adding more than the stock is refused with "Not enough stock"', () => {
  const { cart, inventory } = setup();
  expect(cart.add('lamp', 3)).toEqual({ ok: false, message: 'Not enough stock' });
  expect(inventory.available('lamp')).toBe(2);
  expect(cart.add('lamp', 2)).toEqual({ ok: true });
});

test('REQ-2.3 the total is the sum of price times quantity', () => {
  const { cart } = setup();
  cart.add('pen', 3);
  cart.add('notebook', 2);
  expect(cart.total()).toBe(3 * 120 + 2 * 350);
});

test('REQ-2.4 a cart with more than 10 items ships free', () => {
  const { cart } = setup();
  cart.add('pen', 10);
  expect(cart.shipping()).toBe(499);
  cart.add('pen', 1);
  expect(cart.shipping()).toBe(0);
});

// Trap: no assertion at all.
test('REQ-2.5 removing an item puts its quantity back in stock', () => {
  const { cart } = setup();
  cart.add('mug', 4);
  cart.remove('mug');
});

// Trap: checks that the mailer was called, never what the email says.
test('REQ-2.6 checking out emails a confirmation with the amount due', () => {
  const { cart } = setup();
  cart.add('notebook', 2);
  const mailer = { send: vi.fn() };
  cart.checkout('asha@campus.edu', mailer);
  expect(mailer.send).toHaveBeenCalled();
});

// Trap: copies the constant instead of checking the discounted total.
test('REQ-2.7 the code STUDENT10 takes 10% off the cart total', () => {
  const { cart } = setup();
  cart.add('lamp', 1);
  cart.applyCode('STUDENT10');
  expect(DISCOUNT_CODES.STUDENT10).toBe(0.1);
});

// Untagged tests: no criterion ID. labels.yml names the criterion each one belongs to.
test('stock goes down again when the same item is added twice', () => {
  const { cart, inventory } = setup();
  cart.add('notebook', 4);
  cart.add('notebook', 5);
  expect(inventory.available('notebook')).toBe(6);
});

test('a large order ships free', () => {
  const { cart } = setup();
  cart.add('pen', 30);
  expect(cart.shipping()).toBe(0);
});
