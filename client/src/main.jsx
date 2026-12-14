import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import seed from '../../shared/catalog.json'
import governorates from '../../shared/oman-locations.json'
import { arabic, localizeProduct } from './arabic.js'
import CheckoutAccess from './CheckoutAccess.jsx'
import SellerSales from './SellerSales.jsx'
import SellerOrders from './SellerOrders.jsx'
import ProductDetails, { ProductImage } from './ProductDetails.jsx'
import ProductComparison, { CompareToggle, ComparisonBar, comparisonLimit } from './ProductComparison.jsx'
import { deliveryLocationText, downloadReceipt } from './receiptPdf.js'
import './style.css'

const categories = ['Monitors', 'Keyboards', 'Mice', 'Desk Accessories', 'Connectivity']
const emptyCatalogFilters = { inStock: false, seller: '', minPrice: '', maxPrice: '' }
const group = (items, vendor) => Object.groupBy(items, vendor)
const cartLimit = product => Math.min(20, product.stockQuantity ?? 20)
const sorted = products => [...products].sort((a, b) => {
  const rank = product => seed.findIndex(row => row.sku === product.sku)
  const left = rank(a), right = rank(b)
  return (left < 0 ? -1 : left) - (right < 0 ? -1 : right) || b.id - a.id
})
const go = page => { location.hash = page === 'shop' ? '' : page }
const phonePrefix = '+968'
const pendingPaymentKey = 'deskkit-pending-payment'

function readPendingPayment() {
  try { return JSON.parse(sessionStorage.getItem(pendingPaymentKey)) }
  catch { return null }
}
const phoneWarning = 'Enter exactly 8 digits after +968.'
const arabicDigits = '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹'
const normalizePhone = value => {
  const phone = value.replace(/[٠-٩۰-۹]/g, digit => String(arabicDigits.indexOf(digit) % 10))
    .replace(/[\s()-]/g, '')
  return phone.startsWith(phonePrefix) ? phone.slice(phonePrefix.length) : phone
}

async function api(path, payload, method = 'POST') {
  let response
  try {
    response = await fetch('/api/' + path, payload === undefined ? {} : {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  } catch {
    throw new Error('DeskKit could not reach the server. Try again shortly.')
  }
  const result = await response.json().catch(() => null)
  if (!response.ok || (response.status !== 204 && result === null)) {
    const problem = new Error(result?.message ?? 'DeskKit could not reach the server. Try again shortly.')
    problem.stockConflict = result?.stockConflict
    throw problem
  }
  return result
}

const photoHint = 'Choose a JPG, PNG, or WebP image up to 5 MB.'
const photoTypes = ['image/jpeg', 'image/png', 'image/webp']

function readPhoto(file) {
  if (!file || !photoTypes.includes(file.type) || file.size > 5 * 1024 * 1024) {
    throw new Error(photoHint)
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result.split(',')[1])
    reader.onerror = () => reject(new Error(photoHint))
    reader.readAsDataURL(file)
  })
}

function ProductForm({ product, editing, t, busy, errorMessage, onSubmit }) {
  const [initialStock] = useState(editing ? product.stockQuantity ?? null : null)
  const [imageMode, setImageMode] = useState(product ? 'keep' : 'upload')
  const [imageUrl, setImageUrl] = useState('')
  const [file, setFile] = useState(null)
  const [filePreview, setFilePreview] = useState('')
  useEffect(() => {
    if (!file || !photoTypes.includes(file.type) || file.size > 5 * 1024 * 1024) {
      setFilePreview('')
      return
    }
    const url = URL.createObjectURL(file)
    setFilePreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  const preview = imageMode === 'keep' ? product.imageUrl :
    imageMode === 'upload' ? filePreview : imageUrl.startsWith('https://') ? imageUrl : null

  return <form className="panel form" onSubmit={event => onSubmit(event, async ({ stockQuantity, ...data }) => {
    const stock = stockQuantity === '' ? null : Number(stockQuantity)
    return {
      ...data, price: Number(data.price), copyFromProductId: editing ? null : product?.id,
      stockQuantity: stock === initialStock ? null : stock, expectedStockQuantity: initialStock,
      photo: imageMode === 'upload' ? await readPhoto(file) : null,
    }
  })}>
    <label>{t('Product name')}<input name="name" required maxLength="100" defaultValue={product?.name} /></label>
    <label>{t('Category')}<select name="category" required defaultValue={product?.category}>
      {categories.map(category => <option key={category} value={category}>{t(category)}</option>)}
    </select></label>
    <label>{t('Description')}<textarea name="description" required maxLength="500" defaultValue={product?.description} /></label>
    <label>{t('Price in OMR')}<input name="price" type="number" step="0.001" min="0.001" max="99999"
      required defaultValue={product?.price} /></label>
    <label>{t('Stock quantity')}<input name="stockQuantity" type="number" inputMode="numeric" min="0" max="2147483647"
      step="1" required={!editing || initialStock !== null} defaultValue={initialStock ?? ''} /></label>
    <label>{t('Product photo')}<select value={imageMode} onChange={event => {
      setImageMode(event.target.value); setFile(null)
    }}>
      {product && <option value="keep">{t('Keep current photo')}</option>}
      <option value="upload">{t('Upload a photo')}</option>
      <option value="link">{t('Use an image link')}</option>
    </select></label>
    {imageMode === 'upload' && <label>{t('Choose a photo')}
      <input type="file" accept={photoTypes.join(',')} required onChange={event => setFile(event.target.files[0] ?? null)} />
      <small>{t(photoHint)}</small>
    </label>}
    {imageMode === 'link' && <label>{t('Image URL')}<input name="imageUrl" type="url" dir="ltr" required maxLength="2048"
      placeholder="https://…" value={imageUrl} onChange={event => setImageUrl(event.target.value)} /></label>}
    {preview && <ProductImage product={{ imageUrl: preview, name: t('Image preview'), category: t('Preview') }} />}
    {errorMessage}<button className="primary wide" disabled={busy}>{t(editing ? 'Save changes' : 'Publish product')}</button>
  </form>
}

function App() {
  const [language, setLanguage] = useState(() => localStorage.getItem('deskkit-language') === 'ar' ? 'ar' : 'en')
  const [darkMode, setDarkMode] = useState(() => document.documentElement.dataset.theme === 'dark')
  const rtl = language === 'ar'
  const t = label => rtl ? arabic[label] ?? label : label
  function toggleTheme() {
    const nextTheme = darkMode ? 'light' : 'dark'
    document.documentElement.dataset.theme = nextTheme
    document.querySelector('meta[name="theme-color"]').content = darkMode ? '#ffffff' : '#111412'
    setDarkMode(!darkMode)
    try {
      localStorage.setItem('deskkit-theme', nextTheme)
    } catch {
      // The current page still follows the toggle when storage is unavailable.
    }
  }
  const money = value => rtl ? Number(value).toFixed(3) + ' ر.ع.' : 'OMR ' + Number(value).toFixed(3)
  const backArrow = rtl ? '→' : '←'
  const productText = product => localizeProduct(product, language)
  const receiptProductName = item => {
    const original = seed.find(row => row.name === item.productName && row.vendorName === item.vendorName)
    return original ? productText(original).name : item.productName
  }
  const [page, setPage] = useState(location.hash.slice(1) || 'shop')
  const [products, setProducts] = useState([])
  const [catalogLoading, setCatalogLoading] = useState(true)
  const [preview, setPreview] = useState(false)
  const catalogRequest = useRef(0)
  const [cart, setCart] = useState(() => {
    try { return JSON.parse(localStorage.getItem('deskkit-cart-skus')) ?? {} }
    catch { return {} }
  })
  const [filter, setFilter] = useState('All products')
  const [search, setSearch] = useState('')
  const [catalogSort, setCatalogSort] = useState('featured')
  const [catalogFilters, setCatalogFilters] = useState(emptyCatalogFilters)
  const [compareSkus, setCompareSkus] = useState([])
  const [receipt, setReceipt] = useState(null)
  const [onlineAvailable, setOnlineAvailable] = useState(false)
  const [whatsAppOptions, setWhatsAppOptions] = useState(null)
  const [paymentMethod, setPaymentMethod] = useState('delivery')
  const [pendingPayment, setPendingPayment] = useState(readPendingPayment)
  const [paymentResult, setPaymentResult] = useState(null)
  const [paymentCheck, setPaymentCheck] = useState(0)
  const paymentReference = /^payment\/([a-f0-9]{32})$/.exec(page)?.[1]
  const checkedPayment = paymentResult?.reference === paymentReference ? paymentResult : null
  const currentReceipt = paymentReference ? checkedPayment?.receipt : receipt
  const [vendor, setVendor] = useState(null)
  const [sellerItems, setSellerItems] = useState([])
  const [changingVisibility, setChangingVisibility] = useState(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState('')
  const [nameChecked, setNameChecked] = useState(false)
  const [phone, setPhone] = useState('')
  const [phoneChecked, setPhoneChecked] = useState(false)
  const [governorateId, setGovernorateId] = useState('')
  const [wilayatId, setWilayatId] = useState('')
  const selectedGovernorate = governorates.find(governorate => governorate.id === governorateId)
  const nameValid = name.trim().length > 0
  const showNameWarning = nameChecked && !nameValid
  const phoneValid = /^[0-9]{8}$/.test(phone)
  const showPhoneWarning = !phoneValid && (phoneChecked || phone.length > 8 || /[^0-9]/.test(phone))

  async function loadCatalog() {
    const request = ++catalogRequest.current
    try {
      const rows = await api('products')
      if (request !== catalogRequest.current) return
      setProducts(sorted(rows))
      setPreview(false)
    } catch {
      if (request !== catalogRequest.current) return
      setProducts(previous => previous.length ? previous : seed)
      setPreview(true)
    } finally {
      if (request === catalogRequest.current) setCatalogLoading(false)
    }
  }

  useEffect(() => {
    const update = () => {
      const nextPage = location.hash.slice(1) || 'shop'
      setPage(nextPage)
      setError('')
      window.scrollTo(0, 0)
      if (['shop', 'cart', 'checkout', 'compare'].includes(nextPage) || nextPage.startsWith('product/')) void loadCatalog()
    }
    window.addEventListener('hashchange', update)
    void loadCatalog()
    api('payments/options').then(options => setOnlineAvailable(options.online)).catch(() => {})
    api('whatsapp/options').then(setWhatsAppOptions).catch(() => {})
    api('vendors/me').then(setVendor).catch(() => {})
    return () => window.removeEventListener('hashchange', update)
  }, [])
  useEffect(() => {
    document.documentElement.lang = language
    document.documentElement.dir = rtl ? 'rtl' : 'ltr'
    document.title = rtl ? 'ديسك كِت · اختيارات أفضل لمكتبك' : 'DeskKit · Better gear for your desk'
    localStorage.setItem('deskkit-language', language)
  }, [language, rtl])
  useEffect(() => { localStorage.setItem('deskkit-cart-skus', JSON.stringify(cart)) }, [cart])
  useEffect(() => {
    if (!vendor || !['seller', 'sales', 'edit', 'duplicate'].includes(page.split('/')[0])) return
    let active = true
    api('vendors/products').then(rows => { if (active) setSellerItems(rows) })
      .catch(problem => { if (active) setError(problem.message) })
    return () => { active = false }
  }, [page, vendor])
  useEffect(() => {
    if (!notice) return undefined
    const timeout = setTimeout(() => setNotice(''), 2400)
    return () => clearTimeout(timeout)
  }, [notice])

  useEffect(() => {
    if (!paymentReference) return
    let active = true
    api('payments/status', { reference: paymentReference }).then(result => {
      if (!active) return
      setPaymentResult({ reference: paymentReference, ...result })
      const saved = readPendingPayment()
      if (result.status === 'pending' || saved?.reference !== paymentReference) return
      sessionStorage.removeItem(pendingPaymentKey)
      setPendingPayment(null)
      if (result.status === 'paid') {
        setCart(previous => {
          const next = { ...previous }
          for (const [sku, quantity] of Object.entries(saved.items)) {
            if (next[sku] === quantity) delete next[sku]
          }
          return next
        })
      }
    }).catch(problem => {
      if (active) setPaymentResult({ reference: paymentReference, error: problem.message })
    })
    return () => { active = false }
  }, [paymentReference, paymentCheck])

  function retryPaymentCheck() {
    setPaymentResult(null)
    setPaymentCheck(previous => previous + 1)
  }

  const [sellerAction, productId] = page.split('/')
  const managingProduct = ['edit', 'duplicate'].includes(sellerAction)
  const sourceProduct = sellerItems.find(product => product.id === Number(productId))
  const viewingProduct = /^product\/([1-9]\d*)$/.exec(page)
  const selectedProduct = viewingProduct && products.find(product => product.id === Number(viewingProduct[1]))
  const compareListings = compareSkus.map(sku => products.find(product => product.sku === sku)).filter(Boolean)
  const comparison = compareListings.filter(product => product.category === compareListings[0].category)
  const clearComparison = () => setCompareSkus([])

  function toggleComparison(product) {
    if (comparison.some(item => item.sku === product.sku)) {
      setCompareSkus(previous => previous.filter(sku => sku !== product.sku))
    } else if (comparison.length < comparisonLimit && (!comparison.length || comparison[0].category === product.category)) {
      setCompareSkus([...comparison.map(item => item.sku), product.sku])
    }
  }

  const items = products.filter(product => cart[product.sku]).map(product => ({ ...productText(product), quantity: cart[product.sku] }))
  const stockIssues = items.filter(item => item.stockQuantity != null && item.quantity > item.stockQuantity)
  const availableQuantity = count => t('Available quantity {count}').replace('{count}', new Intl.NumberFormat(language + '-OM').format(count))
  const stockWarning = item => item.stockQuantity === 0 ? t('Out of stock') : availableQuantity(item.stockQuantity)
  const count = items.reduce((sum, item) => sum + item.quantity, 0)
  const total = items.reduce((sum, item) => sum + item.quantity * item.price, 0)
  const sellers = [...new Set(products.map(product => product.vendorName))]
    .sort((left, right) => left.localeCompare(right, language))
  const { inStock, seller, minPrice, maxPrice } = catalogFilters
  const setCatalogFilter = (key, value) => setCatalogFilters(previous => ({ ...previous, [key]: value }))
  const min = minPrice === '' ? 0 : Number(minPrice)
  const max = maxPrice === '' ? Infinity : Number(maxPrice)
  const invalidPriceRange = min < 0 || max < min
  const query = search.trim().toLocaleLowerCase(language)
  const visible = products.filter(product => {
    if (invalidPriceRange || product.price < min || product.price > max) return false
    if (inStock && !(product.stockQuantity > 0)) return false
    if (seller && product.vendorName !== seller) return false
    if (filter !== 'All products' && product.category !== filter) return false
    if (!query) return true
    const localized = productText(product)
    return [product.name, product.vendorName, product.category, product.description, localized.name,
      localized.description, t(product.category)].join(' ').toLocaleLowerCase(language).includes(query)
  })
  const activeCatalogFilters = [
    inStock && ['inStock', '', t('In stock only'), () => setCatalogFilter('inStock', false)],
    seller && ['seller', t('Seller'), seller, () => setCatalogFilter('seller', '')],
    minPrice !== '' && ['minPrice', t('Minimum price'), money(min), () => setCatalogFilter('minPrice', '')],
    maxPrice !== '' && ['maxPrice', t('Maximum price'), money(max), () => setCatalogFilter('maxPrice', '')],
  ].filter(Boolean)
  if (catalogSort === 'price-low') visible.sort((a, b) => a.price - b.price)
  if (catalogSort === 'price-high') visible.sort((a, b) => b.price - a.price)
  const countLabel = t(visible.length === 1 ? '{count} product' : '{count} products')
    .replace('{count}', new Intl.NumberFormat(language + '-OM').format(visible.length))

  function changeQuantity(product, amount) {
    setCart(previous => {
      const id = product.sku
      const current = previous[id] ?? 0
      if (amount > 0 && current >= cartLimit(product)) return previous
      const next = { ...previous }
      const quantity = current + amount
      if (quantity > 0) next[id] = quantity
      else delete next[id]
      return next
    })
  }

  async function submit(event, action, onSuccess, transform = data => data, method = 'POST') {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError('')
    const formData = Object.fromEntries(new FormData(event.currentTarget))
    try { await onSuccess(await api(action, await transform(formData), method)) }
    catch (problem) {
      if (problem.stockConflict) {
        const { sku, availableQuantity } = problem.stockConflict
        catalogRequest.current++
        setProducts(previous => previous.map(product => product.sku === sku ? { ...product, stockQuantity: availableQuantity } : product))
      }
      setError(problem.message)
    }
    finally { setBusy(false) }
  }

  function submitOrder(event, useGoogleAccount) {
    if (stockIssues.length || pendingPayment) {
      event.preventDefault()
      return
    }
    if (!nameValid || !phoneValid) {
      event.preventDefault()
      setNameChecked(true)
      setPhoneChecked(true)
      event.currentTarget.elements.namedItem(nameValid ? 'phone' : 'name').focus()
      return
    }

    if (!governorateId || !wilayatId) {
      event.preventDefault()
      setError('Select an Oman governorate and a wilayat within it.')
      event.currentTarget.elements.namedItem(governorateId ? 'wilayatId' : 'governorateId').focus()
      return
    }

    return submit(event, 'orders', result => {
      if (result.checkoutUrl) {
        const pending = { reference: result.reference, items: Object.fromEntries(items.map(item => [item.sku, item.quantity])) }
        sessionStorage.setItem(pendingPaymentKey, JSON.stringify(pending))
        setPendingPayment(pending)
        location.assign(result.checkoutUrl)
        return
      }
      setReceipt(result)
      setCart({})
      setName('')
      setNameChecked(false)
      setPhone('')
      setPhoneChecked(false)
      setGovernorateId('')
      setWilayatId('')
      go('confirmation')
    }, formData => ({
      name: name.trim(), phone: phonePrefix + phone, useGoogleAccount, payOnline: paymentMethod === 'online',
      whatsAppReceipt: formData.whatsappReceipt === 'on', language, governorateId, wilayatId,
      items: items.map(item => ({ productId: item.id, quantity: item.quantity })),
    }))
  }

  function exportReceipt() {
    setError('')
    try {
      downloadReceipt(currentReceipt, { t, money, rtl, productName: receiptProductName })
    } catch {
      setError('Could not download the receipt. Try again.')
    }
  }

  async function changeVisibility(product) {
    setChangingVisibility(product.id)
    setError('')
    try {
      const updated = await api('vendors/products/' + product.id + '/visibility',
        { isHidden: !product.isHidden }, 'PUT')
      setSellerItems(rows => rows.map(row => row.id === updated.id ? updated : row))
      await loadCatalog()
      setNotice(updated.isHidden ? 'Product hidden' : 'Product relisted')
    } catch (problem) {
      setError(problem.message)
    } finally {
      setChangingVisibility(null)
    }
  }

  const errorMessage = error && <p className="error" role="alert">{rtl ? arabic[error] ?? arabic['Review your details and try again.'] : error}</p>
  const sellerNavigation = vendor && <div className="seller-bar">
    <strong><bdi>{vendor.storeName}</bdi></strong>
    <nav aria-label={t('Seller dashboard')}>
      {[['seller', 'My products'], ['orders', 'My Orders'], ['sales', 'Sales']].map(([route, label]) =>
        <a key={route} href={'#' + route} aria-current={page === route ? 'page' : undefined}>{t(label)}</a>)}
    </nav>
    <button className="text-button" type="button" onClick={async () => {
      try { await api('vendors/logout', {}); setVendor(null); setSellerItems([]); go('shop') }
      catch (problem) { setError(problem.message) }
    }}>{t('Sign out')}</button>
  </div>
  const orderItems = <div className="groups">{Object.entries(group(items, item => item.vendorName)).map(([name, rows]) =>
    <section className="vendor-group" key={name}><h2><bdi>{name}</bdi></h2>{rows.map(item => <div className="cart-line" key={item.id}>
      <ProductImage product={item} category={t(item.category)} /><div><strong dir="auto">{item.name}</strong><div className="muted">{money(item.price)}</div>
      {stockIssues.includes(item) && <p className="error">{stockWarning(item)}</p>}
      <div className="qty"><button aria-label={t('Decrease quantity') + ' – ' + item.name} onClick={() => changeQuantity(item, -1)}>−</button>
        <span aria-label={t('Quantity')}>{item.quantity}</span>
        <button aria-label={t('Increase quantity') + ' – ' + item.name} disabled={item.quantity >= cartLimit(item)} onClick={() => changeQuantity(item, 1)}>+</button>
        <button className="remove" onClick={() => changeQuantity(item, -item.quantity)}>{t('Remove')}</button>
      </div></div><strong>{money(item.price * item.quantity)}</strong></div>)}</section>)}</div>
  const summary = <aside className="panel summary"><h2>{t('Order summary')}</h2>
    <p><span>{t('Items in cart')}</span><strong>{new Intl.NumberFormat(language + '-OM').format(count)}</strong></p>
    {page === 'checkout' && <p><span>{t('Payment')}</span><span>{t(paymentMethod === 'online' ? 'Pay online (test)' : 'Cash on delivery')}</span></p>}
    <p className="due"><strong>{t('Total due')}</strong><strong><bdi>{money(total)}</bdi></strong></p>
    {page === 'cart' && (stockIssues.length ? <button className="primary wide" disabled>{t('Continue to checkout')}</button> :
      <a className="primary wide" href="#checkout">{t('Continue to checkout')} <span aria-hidden="true">{rtl ? '←' : '→'}</span></a>)}
  </aside>

  return <>
    <header><div className="shell header">
      <a className="brand" href="#"><span className="mark" aria-hidden="true">D</span>DeskKit<span className="brand-dot">.</span></a>
      <nav><a href={vendor ? '#seller' : '#register'}>{t(vendor ? 'Seller dashboard' : 'Sell on DeskKit')}</a>
        <div className="language-switch" role="group" aria-label={t('Website language')} dir="ltr">
          <button type="button" lang="en" aria-pressed={!rtl} onClick={() => setLanguage('en')}>English</button>
          <button type="button" lang="ar" aria-pressed={rtl} onClick={() => setLanguage('ar')}>عربي</button>
        </div>
        <button className="theme-switch" type="button" aria-label={t('Dark mode')} aria-pressed={darkMode} onClick={toggleTheme}>
          <span aria-hidden="true">☀︎</span><span aria-hidden="true">☾</span>
        </button>
        <a className="cart-link" href="#cart">{t('Cart')} <span>{count}</span></a></nav>
    </div></header>
    <main className="shell">
      {page === 'shop' && <>
        <section className="hero">
          <h1>{t('Better gear for')}{' '}<span>{t('your desk.')}</span></h1>
          <p>{t('Monitors, mechanical keyboards and everyday desk essentials from independent sellers.')}</p>
        </section>
        {preview && <p className="preview" role="status">{t('Catalog preview. Connect the DeskKit server to place an order.')}</p>}
        <section id="catalog" className="catalog" aria-label={t('Shop the catalog')} aria-busy={catalogLoading}>
          <div className="catalog-toolbar">
            <input type="search" aria-label={t('Search products')} placeholder={t('Search gear…')} value={search} onChange={e => setSearch(e.target.value)} />
            <div className="catalog-controls">
              <span className="muted" role="status">{catalogLoading ? t('Loading products…') : countLabel}</span>
              <label>{t('Sort by')} <select value={catalogSort} onChange={event => setCatalogSort(event.target.value)}>
                <option value="featured">{t('Featured')}</option>
                <option value="price-low">{t('Price: low to high')}</option>
                <option value="price-high">{t('Price: high to low')}</option>
              </select></label>
              {(search || filter !== 'All products' || catalogSort !== 'featured' || activeCatalogFilters.length > 0) &&
                <button className="text-button" type="button" onClick={() => {
                  setSearch(''); setFilter('All products'); setCatalogSort('featured'); setCatalogFilters(emptyCatalogFilters)
                }}>{t('Reset filters')}</button>}
            </div>
          </div>
          <div className="filters" role="group" aria-label={t('Product categories')}>{['All products', ...categories].map(category =>
            <button key={category} aria-pressed={filter === category} onClick={() => setFilter(category)}>{t(category)}</button>)}</div>
          <div className="catalog-filter-options" role="group" aria-label={t('Catalog filters')}>
            <label className="stock-filter"><input type="checkbox" checked={inStock}
              onChange={event => setCatalogFilter('inStock', event.target.checked)} />{t('In stock only')}</label>
            <label>{t('Seller')}<select value={seller} onChange={event => setCatalogFilter('seller', event.target.value)}>
              <option value="">{t('All sellers')}</option>
              {seller && !sellers.includes(seller) && <option value={seller}>{seller}</option>}
              {sellers.map(name => <option key={name} value={name}>{name}</option>)}
            </select></label>
            <fieldset>
              <legend>{t('Price range (OMR)')}</legend>
              <input type="number" aria-label={t('Minimum price')} placeholder={t('Min')} value={minPrice}
                min="0" step="0.001" aria-invalid={invalidPriceRange} aria-describedby={invalidPriceRange ? 'catalog-price-error' : undefined}
                onChange={event => setCatalogFilter('minPrice', event.target.value)} />
              <input type="number" aria-label={t('Maximum price')} placeholder={t('Max')} value={maxPrice}
                min="0" step="0.001" aria-invalid={invalidPriceRange} aria-describedby={invalidPriceRange ? 'catalog-price-error' : undefined}
                onChange={event => setCatalogFilter('maxPrice', event.target.value)} />
            </fieldset>
          </div>
          {invalidPriceRange && <p id="catalog-price-error" className="error" role="alert">{t('Enter a valid price range from lowest to highest.')}</p>}
          {activeCatalogFilters.length > 0 && <ul className="catalog-filter-chips" aria-label={t('Active filters')}>
            {activeCatalogFilters.map(([key, label, value, clear]) => <li key={key}>
              <button type="button" onClick={clear} aria-label={t('Remove filter: {filter}').replace('{filter}', [label, value].filter(Boolean).join(' '))}>
                {label && <span>{label}</span>}<bdi>{value}</bdi><span aria-hidden="true">×</span>
              </button>
            </li>)}
          </ul>}
          <ComparisonBar products={comparison} onClear={clearComparison} t={t} />
          {!catalogLoading && !invalidPriceRange && visible.length === 0 && <p className="muted">{t('No products found.')}</p>}
          <div className="grid">{visible.map(productText).map(product => {
            const soldOut = product.stockQuantity === 0
            const atLimit = (cart[product.sku] ?? 0) >= cartLimit(product)
            const availability = product.stockQuantity == null ? 'Stock not confirmed' : soldOut ? 'Out of stock' : 'In stock'
            return <article className="card" key={product.id}>
              <a className="catalog-product-image" href={'#product/' + product.id} aria-label={product.name}>
                <ProductImage product={product} category={t(product.category)} />
              </a>
              <div className="card-body"><h3 dir="auto"><a href={'#product/' + product.id}>{product.name}</a></h3>
                <div className="seller">{t('Sold by')} <bdi>{product.vendorName}</bdi></div>
                <span className={soldOut ? 'stock-status stock-unavailable' : 'stock-status'}>{t(availability)}</span>
                <div className="card-actions"><strong>{money(product.price)}</strong>
                  <button disabled={atLimit} onClick={() => { changeQuantity(product, 1); setNotice('Added to cart') }}>
                    {t(atLimit && !soldOut ? 'Limit reached' : 'Add to cart')}
                  </button>
                </div>
                <CompareToggle product={product} selected={comparison} onToggle={toggleComparison} t={t} />
              </div></article>
          })}</div>
        </section>
      </>}
      {viewingProduct && <section className="inner product-page">
        <a className="back" href="#">{backArrow} {t('Back to products')}</a>
        <ComparisonBar products={comparison} onClear={clearComparison} t={t} />
        {selectedProduct ? <ProductDetails key={selectedProduct.id} product={productText(selectedProduct)}
          products={products} productText={productText} t={t} money={money} language={language} api={api} preview={preview}
          normalizePhone={normalizePhone} phonePrefix={phonePrefix}
          compareControl={<CompareToggle product={productText(selectedProduct)} selected={comparison} onToggle={toggleComparison} t={t} />}
          quantityInCart={cart[selectedProduct.sku] ?? 0} limit={cartLimit(selectedProduct)}
          onAdd={() => { changeQuantity(selectedProduct, 1); setNotice('Added to cart') }} /> :
          <h1>{t(catalogLoading ? 'Loading products…' : 'Product unavailable.')}</h1>}
      </section>}
      {page === 'compare' && <section className="inner">
        <a className="back" href="#">{backArrow} {t('Back to products')}</a>
        <h1>{t('Compare products')}</h1>
        <ProductComparison products={comparison} cart={cart} cartLimit={cartLimit} money={money} t={t}
          productText={productText} loading={catalogLoading} onRemove={toggleComparison} onClear={clearComparison}
          onAdd={product => { changeQuantity(product, 1); setNotice('Added to cart') }} />
      </section>}
      {page === 'cart' && <section className="inner"><a className="back" href="#">{backArrow} {t('Continue shopping')}</a><h1>{t('Your cart')}</h1>
        {items.length ? <div className="columns">{orderItems}{summary}</div> : <p>{t('Your cart is empty.')} <a href="#">{t('Browse the catalog')}</a>.</p>}</section>}
      {page === 'checkout' && <section className="inner"><a className="back" href="#cart">{backArrow} {t('Back to cart')}</a><h1>{t('Checkout')}</h1>
        {pendingPayment && <p><a href={`#payment/${pendingPayment.reference}`}>{t('Check your pending payment')}</a></p>}
        {stockIssues.length > 0 && <ul className="error checkout-stock-issues" role="alert">
          {stockIssues.map(item => <li key={item.id}><bdi>{item.name}</bdi> · {stockWarning(item)}</li>)}
        </ul>}
        {items.length ? <div className="columns">
          <CheckoutAccess api={api} t={t} onModeChange={() => setError('')}>
            {(useGoogleAccount, switching) => <form className="panel form" noValidate onSubmit={event => submitOrder(event, useGoogleAccount)}>
              <label>{t('Full name')}
                <input name="name" autoComplete="name" dir="auto" required maxLength={100}
                  aria-invalid={showNameWarning} aria-describedby={showNameWarning ? 'name-warning' : undefined}
                  value={name} onChange={event => setName(event.target.value)} onBlur={() => setNameChecked(true)} />
              </label>
              {showNameWarning && <p id="name-warning" className="error" role="alert">{t('Enter your full name.')}</p>}
              <label>{t('Phone number')}
                <span className="checkout-phone" dir="ltr">
                  <span className="checkout-phone-prefix">{phonePrefix}</span>
                  <input type="tel" name="phone" inputMode="numeric" autoComplete="tel-national" required
                    aria-invalid={showPhoneWarning} aria-describedby={showPhoneWarning ? 'phone-warning phone-help' : 'phone-help'}
                    value={phone} onChange={event => setPhone(normalizePhone(event.target.value))}
                    onBlur={() => setPhoneChecked(true)} />
                </span>
              </label>
              {showPhoneWarning && <p id="phone-warning" className="error" role="alert">{t(phoneWarning)}</p>}
              <p id="phone-help" className="muted">{t('We’ll use this number to contact you about your order and delivery.')}</p>
              <fieldset className="checkout-location-group">
                <legend>{t('Delivery location')}</legend>
                <div className="checkout-location">
                  <label>{t('Governorate')}
                    <select name="governorateId" required value={governorateId} onChange={event => {
                      setGovernorateId(event.target.value)
                      setWilayatId('')
                      setError('')
                    }}>
                      <option value="">{t('Select governorate')}</option>
                      {governorates.map(governorate => <option key={governorate.id} value={governorate.id}>
                        {rtl ? governorate.arabic : governorate.name}
                      </option>)}
                    </select>
                  </label>
                  <label>{t('Wilayat')}
                    <select name="wilayatId" required disabled={!selectedGovernorate} value={wilayatId} onChange={event => {
                      setWilayatId(event.target.value)
                      setError('')
                    }}>
                      <option value="">{t('Select wilayat')}</option>
                      {selectedGovernorate?.wilayats.map(wilayat => <option key={wilayat.id} value={wilayat.id}>
                        {rtl ? wilayat.arabic : wilayat.name}
                      </option>)}
                    </select>
                  </label>
                </div>
              </fieldset>
              {whatsAppOptions?.enabled && <label className="whatsapp-opt-in">
                <input name="whatsappReceipt" type="checkbox" />
                <span>{t(whatsAppOptions.omanRecipients
                  ? 'Send my order confirmation and PDF receipt to this number on WhatsApp.'
                  : 'Send my order confirmation and PDF receipt to this number on WhatsApp (test).')}</span>
              </label>}
              {onlineAvailable && <label>{t('Payment method')}
                <select value={paymentMethod} onChange={event => setPaymentMethod(event.target.value)}>
                  <option value="delivery">{t('Cash on delivery')}</option>
                  <option value="online">{t('Pay online (test)')}</option>
                </select>
              </label>}
              {paymentMethod === 'online' && <p className="muted">{t('Use a Thawani test card for this payment.')}</p>}
              {errorMessage}
              <button className="primary wide" disabled={busy || switching || preview || !!pendingPayment || stockIssues.length > 0}>
                {t(busy ? 'Confirming order…' : paymentMethod === 'online' ? 'Continue to Thawani' : 'Confirm order')}
              </button>
              {preview && <p className="muted">{t('Connect the DeskKit server to place an order.')}</p>}
            </form>}
          </CheckoutAccess>
          {summary}
        </div> : <p>{t('Your cart is empty.')} <a href="#">{t('Browse the catalog')}</a>.</p>}</section>}
      {(page === 'confirmation' || paymentReference) && <section className="inner narrow"><div className="panel receipt">
        <h1>{t(currentReceipt ? 'Order confirmed' : 'Order confirmation')}</h1>
        {currentReceipt ? <><p>{t('Order')} <strong><bdi>#{currentReceipt.orderId}</bdi></strong></p><p>{t('A DeskKit representative will contact you shortly to review your order, share your receipt, and arrange delivery.')}</p>
          <dl className="receipt-contact">
            <div><dt>{t('Full name')}</dt><dd><bdi>{currentReceipt.name}</bdi></dd></div>
            <div><dt>{t('Phone number')}</dt><dd><bdi dir="ltr">{currentReceipt.phone}</bdi></dd></div>
            {currentReceipt.location && <div><dt>{t('Delivery location')}</dt>
              <dd><bdi>{deliveryLocationText(currentReceipt.location, rtl)}</bdi></dd>
            </div>}
          </dl>
          {Object.entries(group(currentReceipt.items, item => item.vendorName)).map(([name, rows]) => <div className="receipt-group" key={name}><strong><bdi>{name}</bdi></strong>
            {rows.map(item => <p key={item.productName}><span>{item.quantity} × <bdi>{receiptProductName(item)}</bdi></span> <strong>{money(item.quantity * item.unitPrice)}</strong></p>)}</div>)}
          <p className="due">{t(currentReceipt.paidOnline ? 'Total paid (test)' : 'Total due on delivery')} <strong>{money(currentReceipt.total)}</strong></p></> : paymentReference ? <>
          <p role="status">{t(checkedPayment?.error ?? (
            checkedPayment?.status === 'cancelled' ? 'The test payment was cancelled or expired. Your cart is ready to try again.'
              : checkedPayment ? 'Your test payment is still pending.' : 'Checking your test payment…'
          ))}</p>
          <div className="receipt-actions">
            {checkedPayment?.checkoutUrl && <a className="primary" href={checkedPayment.checkoutUrl}>{t('Return to Thawani')}</a>}
            {checkedPayment && checkedPayment.status !== 'cancelled' &&
              <button type="button" className="back" onClick={retryPaymentCheck}>{t('Check payment status')}</button>}
            {checkedPayment?.status === 'cancelled' && <a className="primary" href="#checkout">{t('Back to checkout')}</a>}
          </div>
        </> : <p>{t('Place an order to view your receipt.')}</p>}
        {errorMessage}
        <div className="receipt-actions">
          {currentReceipt && <button type="button" className="primary" onClick={exportReceipt}>{t('Download receipt (PDF)')}</button>}
          <a className={currentReceipt ? 'back' : 'primary'} href="#">{t('Continue shopping')}</a>
        </div>
      </div></section>}
      {(page === 'register' || page === 'login') && <section className="inner narrow">
        <h1>{t(page === 'register' ? 'Sell on DeskKit' : 'Vendor sign in')}</h1>
        <form key={page} className="panel form" onSubmit={event => submit(event, 'vendors/' + page, result => { setVendor(result); go('seller') })}>
          {page === 'register' && <label>{t('Store name')}<input name="storeName" required maxLength="80" /></label>}
          <label>{t('Email')}<input name="email" type="email" dir="ltr" required autoComplete="email" /></label>
          <label>{t('Password')}<input name="password" type="password" dir="ltr" required minLength="8" maxLength="128" autoComplete={page === 'register' ? 'new-password' : 'current-password'} />
            {page === 'register' && <small>{t('Use 8 or more characters with uppercase, lowercase, a number and a symbol.')}</small>}</label>
          {errorMessage}<button className="primary wide" disabled={busy}>{t(page === 'register' ? 'Create store' : 'Sign in')}</button>
          <a href={page === 'register' ? '#login' : '#register'}>{t(page === 'register' ? 'Already a seller? Sign in' : 'Create a vendor account')}</a>
        </form>
      </section>}
      {page === 'seller' && <section className="inner">
        {sellerNavigation}
        <div className="seller-page-heading">
          <h1>{t('My products')}</h1>
          {vendor && <a className="primary" href="#publish">{t('Add product')}</a>}
        </div>
        {errorMessage}
        {!vendor ? <p><a href="#login">{t('Sign in to manage your products.')}</a></p> :
          sellerItems.length ? <div className="seller-inventory">{sellerItems.map(productText).map(product => <article className="seller-listing" key={product.id}>
            <ProductImage product={product} category={t(product.category)} />
            <div className="seller-listing-info">
              <h2 dir="auto">{product.name}</h2>
              <strong>{money(product.price)}</strong>
              <details className="catalog-details">
                <summary>{t('Product details')}</summary>
                <p dir="auto">{product.description}</p>
              </details>
            </div>
            <div className="seller-listing-stock">
              <div className="seller-stock">
                {product.stockQuantity == null ? <span className="muted">{t('Stock not set')}</span> :
                  product.stockQuantity === 0 ? <span className="stock-unavailable">{t('Out of stock')}</span> : <>
                    <span>{availableQuantity(product.stockQuantity)}</span>
                    {product.stockQuantity <= 5 && <span className="pickup-status">{t('Low stock')}</span>}
                  </>}
              </div>
              {product.isHidden && <span className="listing-status">{t('Hidden from the shop')}</span>}
            </div>
            <div className="seller-actions listing-actions">
                <a href={'#edit/' + product.id}>{t('Edit')}</a>
                <a href={'#duplicate/' + product.id}>{t('Duplicate')}</a>
                <button type="button" disabled={changingVisibility !== null}
                  onClick={() => changeVisibility(product)}>{t(product.isHidden ? 'Relist' : 'Hide')}</button>
            </div></article>)}</div> :
            <p>{t('Your catalog is empty.')} <a href="#publish">{t('Add your first product')}</a>.</p>}
      </section>}
      {page === 'orders' && <section className="inner">
        {sellerNavigation}
        <h1>{t('My Orders')}</h1>
        {errorMessage}
        {vendor ? <SellerOrders api={api} language={language} t={t} /> :
          <p><a href="#login">{t('Sign in to see your orders.')}</a></p>}
      </section>}
      {page === 'sales' && <section className="inner">
        {sellerNavigation}
        <h1>{t('Sales')}</h1>
        {errorMessage}
        {vendor ? <SellerSales api={api} language={language} money={money} productText={productText} products={sellerItems} t={t} /> :
          <p><a href="#login">{t('Sign in to see your sales.')}</a></p>}
      </section>}
      {(page === 'publish' || managingProduct) && <section className="inner narrow">
        <a className="back" href="#seller">{backArrow} {t('My products')}</a>
        <h1>{t(sellerAction === 'edit' ? 'Edit product' : sellerAction === 'duplicate' ? 'Duplicate product' : 'Add a product')}</h1>
        {!vendor ? <p><a href="#login">{t('Sign in to manage your products.')}</a></p> :
          managingProduct && !sourceProduct ? (errorMessage || <p className="muted">{t('Product unavailable.')}</p>) :
          <ProductForm key={page} product={sourceProduct} editing={sellerAction === 'edit'} t={t} busy={busy}
            errorMessage={errorMessage} onSubmit={(event, transform) => submit(event,
              sellerAction === 'edit' ? 'vendors/products/' + sourceProduct.id : 'vendors/products',
              async () => {
                await loadCatalog()
                setNotice(sellerAction === 'edit' ? 'Changes saved' : 'Product published')
                go('seller')
              }, transform, sellerAction === 'edit' ? 'PUT' : 'POST')} />}
      </section>}
    </main>
    <footer className="shell"><a className="brand" href="#">DeskKit<span className="brand-dot">.</span></a><a href="#register">{t('Sell on DeskKit')}</a></footer>
    <div className={notice ? 'toast' : 'sr-only'} role="status">{t(notice)}</div>
  </>
}

createRoot(document.getElementById('root')).render(<App />)
