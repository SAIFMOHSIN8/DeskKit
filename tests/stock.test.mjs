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
  function placeOrderAt(location, ...products) {
    return request('orders', {
      method: 'POST', body: {
        name: 'DeskKit test', phone: '+96800000000', ...location,
        items: products.map(product => ({ productId: product.id, quantity: 1 })),
      },
    })
  }

  const muscatSeeb = { governorateId: 'muscat', wilayatId: 'seeb' }
  const placeOrder = (...products) => placeOrderAt(muscatSeeb, ...products)
  const lastUnit = await addListing('Last unit', 2)
  const edit = await request(`vendors/products/${lastUnit.id}`, {
    method: 'PUT', cookie, body: { ...listing('Last unit', 1), expectedStockQuantity: 2 },
  })
  assert.equal(edit.status, 200)
  assert.equal(await catalogStock(lastUnit.id), 1)

  for (const location of [{}, { governorateId: 'muscat', wilayatId: 'salalah' }]) {
    const invalid = await placeOrderAt(location, lastUnit)
    assert.equal(invalid.status, 400)
    assert.equal(invalid.result.message, 'Select an Oman governorate and a wilayat within it.')
  }
  assert.equal(await catalogStock(lastUnit.id), 1, 'Invalid delivery locations must not reserve stock')

  const attempts = await Promise.all([placeOrder(lastUnit), placeOrder(lastUnit)])
  assert.deepEqual(attempts.map(attempt => attempt.status).sort(), [200, 409])
  const { orderId, location } = attempts.find(attempt => attempt.status === 200).result
  assert.deepEqual(location, { governorate: 'Muscat', governorateArabic: 'مسقط', wilayat: 'Seeb', wilayatArabic: 'السيب' })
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

  await t.test('sales breakdowns follow product filters and include all matching pages', async () => {
    const path = `vendors/sales?productId=${lastUnit.id}`
    const sales = await request(path, { cookie })
    assert.equal(sales.status, 200)
    assert.equal(sales.result.ordersReceived, 1)
    assert.equal(sales.result.lines.length, 1)
    const amounts = { unitsOrdered: 1, orderValue: 1 }
    assert.deepEqual(sales.result.byProduct, [{
      productId: lastUnit.id, name: lastUnit.name, category: 'Mice', ...amounts,
    }])
    assert.deepEqual(sales.result.byCategory, [{ category: 'Mice', ...amounts }])
    const dateParts = new Intl.DateTimeFormat('en', {
      timeZone: 'Asia/Muscat', year: 'numeric', month: 'numeric',
    }).formatToParts(new Date(sales.result.lines[0].placedAt))
    const part = type => Number(dateParts.find(entry => entry.type === type).value)
    assert.deepEqual(sales.result.byMonth, [{ year: part('year'), month: part('month'), ...amounts }])

    const next = await request(path + '&page=2', { cookie })
    assert.equal(next.status, 200)
    assert.deepEqual(next.result.lines, [])
    for (const key of ['byProduct', 'byCategory', 'byMonth']) {
      assert.deepEqual(next.result[key], sales.result[key])
    }
  })

  await t.test('product reviews verify purchases and keep order details private', async () => {
    const detailsPath = `products/${lastUnit.id}/details`
    const before = await request(detailsPath)
    assert.equal(before.status, 200)
    assert.deepEqual(before.result.reviews, [])
    assert.deepEqual(before.result.relatedProductIds.sort((a, b) => a - b), [available.id, soldOut.id])

    const review = { orderNumber: orderId, phone: '+96800000000', rating: 5, comment: 'Works well.' }
    const submitReview = (product, body = review) => request(`products/${product.id}/reviews`, { method: 'POST', body })
    assert.equal((await submitReview(lastUnit, { ...review, rating: 6 })).status, 400)
    assert.equal((await submitReview(lastUnit, { ...review, phone: '+96899999999' })).status, 400)
    assert.equal((await submitReview(available)).status, 400)

    const submitted = await Promise.all([submitReview(lastUnit), submitReview(lastUnit)])
    assert.deepEqual(submitted.map(response => response.status).sort(), [200, 409])
    const after = await request(detailsPath)
    assert.equal(after.result.reviews.length, 1)
    const [published] = after.result.reviews
    assert.deepEqual(Object.keys(published).sort(), ['comment', 'id', 'publishedAt', 'rating'])
    assert.equal(published.comment, review.comment)
    assert.equal(published.rating, review.rating)

    const hidden = await request(`vendors/products/${soldOut.id}/visibility`, { method: 'PUT', cookie, body: { isHidden: true } })
    assert.equal(hidden.status, 200)
    assert.deepEqual((await request(detailsPath)).result.relatedProductIds, [available.id])
    assert.equal((await request(`products/${soldOut.id}/details`)).status, 404)
  })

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
