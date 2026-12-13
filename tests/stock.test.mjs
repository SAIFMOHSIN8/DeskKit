import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

const base = process.env.DESKKIT_STOCK_TEST_URL
const operatorCookie = process.env.DESKKIT_STOCK_TEST_OPERATOR_COOKIE

async function request(path, { method = 'GET', body, cookie } = {}) {
  const response = await fetch(new URL('/api/' + path, base), {
    method,
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(cookie && { Cookie: cookie }),
    },
    body: body && JSON.stringify(body),
    redirect: 'manual',
    signal: AbortSignal.timeout(15_000),
  })
  const cookies = response.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ')
  const result = await response.json().catch(() => null)
  return { status: response.status, result, cookies }
}

test('stock updates, competing orders, rollback, and cancellation', {
  skip: !base && 'Set DESKKIT_STOCK_TEST_URL to a disposable DeskKit instance backed by SQL Server.',
}, async t => {
  const run = randomUUID()
  const registered = await request('vendors/register', {
    method: 'POST', body: { storeName: `Stock test ${run}`, email: `${run}@example.test`, password: `Test-${run}-9!` },
  })
  assert.equal(registered.status, 200)
  const cookie = registered.cookies
  assert.ok(cookie, 'Vendor registration should return a session cookie')

  const listing = (name, stockQuantity) => ({
    name: `${name} ${run}`, stockQuantity, category: 'Mice', description: 'Inventory test fixture',
    price: 1, imageUrl: 'https://example.test/mouse.jpg',
  })
  async function addListing(name, stockQuantity) {
    const created = await request('vendors/products', { method: 'POST', cookie, body: listing(name, stockQuantity) })
    assert.equal(created.status, 200)
    assert.equal(created.result.stockQuantity, stockQuantity)
    return created.result
  }
  async function catalogStock(id) {
    const catalog = await request('products')
    assert.equal(catalog.status, 200)
    return catalog.result.find(product => product.id === id)?.stockQuantity
  }
  function placeOrder(...products) {
    return request('orders', {
      method: 'POST', body: {
        name: 'DeskKit test', phone: '+96800000000',
        items: products.map(product => ({ productId: product.id, quantity: 1 })),
      },
    })
  }

  const lastUnit = await addListing('Last unit', 2)
  const edit = await request(`vendors/products/${lastUnit.id}`, {
    method: 'PUT', cookie, body: { ...listing('Last unit', 1), expectedStockQuantity: 2 },
  })
  assert.equal(edit.status, 200)
  assert.equal(await catalogStock(lastUnit.id), 1)

  const attempts = await Promise.all([placeOrder(lastUnit), placeOrder(lastUnit)])
  assert.deepEqual(attempts.map(attempt => attempt.status).sort(), [200, 409])
  const { orderId } = attempts.find(attempt => attempt.status === 200).result
  assert.deepEqual(attempts.find(attempt => attempt.status === 409).result.stockConflict,
    { sku: lastUnit.sku, availableQuantity: 0 })
  assert.equal(await catalogStock(lastUnit.id), 0)

  const staleEdit = await request(`vendors/products/${lastUnit.id}`, {
    method: 'PUT', cookie, body: { ...listing('Last unit', 4), expectedStockQuantity: 1 },
  })
  assert.equal(staleEdit.status, 409)
  assert.equal(await catalogStock(lastUnit.id), 0)

  const available = await addListing('Available item', 1)
  const soldOut = await addListing('Sold out item', 0)
  const mixed = await placeOrder(available, soldOut)
  assert.equal(mixed.status, 409)
  assert.deepEqual(mixed.result.stockConflict, { sku: soldOut.sku, availableQuantity: 0 })
  assert.equal(await catalogStock(available.id), 1, 'A failed order must roll back earlier reservations')

  const orderNumber = Number(orderId.replace(/^DK-/, ''))
  const cancellationPath = `operations/orders/${orderNumber}/cancel`
  const denied = await request(cancellationPath, { method: 'PUT', cookie })
  assert.equal(denied.status, 403)

  await t.test('a cancellation restores the reserved unit once', {
    skip: !operatorCookie && 'Supply the configured test operator session to exercise cancellation.',
  }, async () => {
    const cancellations = await Promise.all([1, 2].map(() =>
      request(cancellationPath, { method: 'PUT', cookie: operatorCookie })))
    assert.deepEqual(cancellations.map(response => response.status), [204, 204])
    assert.equal(await catalogStock(lastUnit.id), 1)
    const orders = await request('vendors/orders', { cookie })
    assert.equal(orders.result.orders.find(order => order.id === orderNumber)?.cancelled, true)
    const ready = await request(`vendors/orders/${orderNumber}/ready`, { method: 'PUT', cookie })
    assert.equal(ready.status, 409)
  })
})
