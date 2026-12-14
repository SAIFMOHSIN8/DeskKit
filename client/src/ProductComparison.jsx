import React from 'react'
import { ProductImage } from './ProductDetails.jsx'
import { comparisonSpecs } from './comparisonSpecs.js'

export const comparisonLimit = 3

export function CompareToggle({ product, selected, onToggle, t }) {
  const included = selected.some(item => item.sku === product.sku)
  const blocked = selected.length >= comparisonLimit || (selected.length > 0 && selected[0].category !== product.category)
  return <button type="button" className="compare-toggle" aria-pressed={included}
    aria-label={t('Compare {product}').replace('{product}', product.name)}
    aria-describedby={selected.length > 0 ? 'comparison-guide' : undefined}
    disabled={!included && blocked} onClick={() => onToggle(product)}>
    {t(included ? 'Selected for comparison' : 'Compare')}
  </button>
}

export function ComparisonBar({ products, onClear, t }) {
  if (!products.length) return null
  return <aside className="comparison-bar" aria-label={t('Product comparison')}>
    <p id="comparison-guide" aria-live="polite">
      <strong>{t('Compare')} · {t(products[0].category)}</strong>
      <span>{t('{count} of 3 selected').replace('{count}', products.length)}</span>
    </p>
    <div>
      <button type="button" className="text-button" onClick={onClear}>{t('Clear comparison')}</button>
      {products.length >= 2 && <a className="primary" href="#compare">{t('Compare products')}</a>}
      {products.length === 1 && <span className="muted">{t('Select one more product to compare.')}</span>}
    </div>
  </aside>
}

export default function ProductComparison({ products, cart, cartLimit, money, t, productText, onRemove, onAdd, onClear, loading }) {
  if (loading) return <p role="status">{t('Loading products…')}</p>
  if (!products.length) return <p className="muted">{t('Select two or three products from the same category to compare.')}</p>

  const listings = products.map(raw => ({ raw, ...productText(raw) }))
  const specs = comparisonSpecs(products)
  const availability = item => item.stockQuantity == null ? 'Stock not confirmed' : item.stockQuantity === 0 ? 'Out of stock' : 'In stock'
  const rows = [
    ['Price', item => <bdi>{money(item.price)}</bdi>],
    ['Seller', item => <bdi>{item.vendorName}</bdi>],
    ['Availability', item => t(availability(item))],
    ...specs.map(([label, values]) => [label, (_item, index) => values[index]
      ? <bdi>{t(values[index])}</bdi> : t('Not specified')]),
    ['Description', item => <p dir="auto">{item.description}</p>],
  ]

  return <>
    <div className="comparison-heading">
      <p className="muted">{t(products[0].category)}</p>
      <button type="button" className="text-button" onClick={onClear}>{t('Clear comparison')}</button>
    </div>
    {products.length === 1 && <p className="muted">{t('Select one more product to compare.')}</p>}
    <div className="comparison-table-scroll" role="region" aria-label={t('Product comparison')} tabIndex={0}>
      <table className="comparison-table">
        <thead><tr>
          <th scope="col">{t('Product')}</th>
          {listings.map(item => <th scope="col" key={item.sku}>
            <a href={'#product/' + item.id} aria-label={item.name}>
              <ProductImage product={item} category={t(item.category)} />
              <bdi>{item.name}</bdi>
            </a>
            <button className="text-button" type="button" onClick={() => onRemove(item.raw)}
              aria-label={t('Remove {product} from comparison').replace('{product}', item.name)}>{t('Remove')}</button>
          </th>)}
        </tr></thead>
        <tbody>
          {rows.map(([label, render]) => <tr key={label}>
            <th scope="row">{t(label)}</th>
            {listings.map((item, index) => <td key={item.sku}>{render(item, index)}</td>)}
          </tr>)}
          <tr>
            <th scope="row">{t('Cart')}</th>
            {listings.map(item => <td key={item.sku}>
              <button className="primary" type="button" disabled={(cart[item.sku] ?? 0) >= cartLimit(item)}
                onClick={() => onAdd(item.raw)}>{t(item.stockQuantity === 0 ? 'Out of stock' :
                  (cart[item.sku] ?? 0) >= cartLimit(item) ? 'Limit reached' : 'Add to cart')}</button>
            </td>)}
          </tr>
        </tbody>
      </table>
    </div>
  </>
}
