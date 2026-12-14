import React, { useState } from 'react'

const groupings = [
  ['byMonth', 'By month'],
  ['byProduct', 'By product'],
  ['byCategory', 'By category'],
]
const metrics = [
  ['orderValue', 'Order value'],
  ['unitsOrdered', 'Units ordered'],
]
const productPreviewSize = 8

export default function SalesBreakdown({ report, products, productText, language, money, t }) {
  const [grouping, setGrouping] = useState('byMonth')
  const [metric, setMetric] = useState('orderValue')
  const [showAllProducts, setShowAllProducts] = useState(false)
  const number = new Intl.NumberFormat(language + '-OM')
  const monthFormat = new Intl.DateTimeFormat(language + '-OM', {
    month: 'short', year: 'numeric', calendar: 'gregory', timeZone: 'UTC',
  })
  const productNames = new Map(products.map(product => [product.id, productText(product).name]))
  const breakdown = report[grouping]
  const entries = (breakdown ?? []).map(row => {
    if (grouping === 'byMonth') {
      const month = String(row.month).padStart(2, '0')
      const year = String(row.year).padStart(4, '0')
      return { key: year + '-' + month, label: monthFormat.format(new Date(year + '-' + month + '-01T00:00:00Z')), value: row[metric] }
    }
    if (grouping === 'byProduct') {
      return { key: row.productId + ':' + row.name, label: productNames.get(row.productId) ?? row.name, value: row[metric] }
    }
    return { key: row.category ?? '', label: t(row.category ?? 'Uncategorized'), value: row[metric] }
  })
  if (grouping !== 'byMonth') entries.sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, language))
  const canExpand = grouping === 'byProduct' && entries.length > productPreviewSize
  const visible = canExpand && !showAllProducts ? entries.slice(0, productPreviewSize) : entries
  const largestValue = entries.reduce((max, row) => Math.max(max, row.value), 0)
  const formatValue = value => metric === 'orderValue' ? money(value) : number.format(value)

  return <section className="panel sales-breakdown" aria-labelledby="sales-breakdown-title">
    <div className="sales-breakdown-heading">
      <h2 id="sales-breakdown-title">{t('Sales breakdown')}</h2>
      <div className="sales-chart-controls" role="group" aria-label={t('Chart metric')}>
        {metrics.map(([key, label]) => <button type="button" key={key}
          aria-pressed={metric === key} onClick={() => setMetric(key)}>{t(label)}</button>)}
      </div>
    </div>
    <div className="sales-chart-controls sales-chart-groupings" role="group" aria-label={t('Group sales by')}>
      {groupings.map(([key, label]) => <button type="button" key={key}
        aria-pressed={grouping === key} onClick={() => setGrouping(key)}>{t(label)}</button>)}
    </div>
    {!breakdown ? <p className="muted">{t('Sales breakdown is unavailable.')}</p> :
      visible.length === 0 ? <p className="muted">{t('No orders match these filters.')}</p> :
      <ul className="sales-chart" id="sales-chart">
        {visible.map(row => <li className="sales-chart-row" key={row.key}>
          <bdi className="sales-chart-label">{row.label}</bdi>
          <span className="sales-chart-track" aria-hidden="true">
            <span style={{ inlineSize: largestValue > 0 ? (row.value / largestValue * 100) + '%' : '0%' }} />
          </span>
          <bdi className="sales-chart-value">{formatValue(row.value)}</bdi>
        </li>)}
      </ul>}
    {canExpand && <button className="text-button" type="button" aria-controls="sales-chart" aria-expanded={showAllProducts}
      onClick={() => setShowAllProducts(previous => !previous)}>
      {showAllProducts ? t('Show top products') : t('Show all {count} products').replace('{count}', number.format(entries.length))}
    </button>}
  </section>
}
