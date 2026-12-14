import React, { useEffect, useState } from 'react'
import SalesBreakdown from './SalesBreakdown.jsx'

const emptyFilters = { from: '', through: '', productId: '' }

export default function SellerSales({ api, language, money, productText, products, t }) {
  const [draft, setDraft] = useState(emptyFilters)
  const [filters, setFilters] = useState(emptyFilters)
  const [page, setPage] = useState(1)
  const [report, setReport] = useState(null)
  const [status, setStatus] = useState('loading')
  const [error, setError] = useState('')
  const [grouping, setGrouping] = useState('byMonth')
  const [metric, setMetric] = useState('orderValue')
  const dateFormat = new Intl.DateTimeFormat(language + '-OM', { dateStyle: 'medium', timeZone: 'Asia/Muscat' })
  const numberFormat = new Intl.NumberFormat(language + '-OM')

  useEffect(() => {
    let active = true
    const query = new URLSearchParams({ page })
    for (const [name, value] of Object.entries(filters)) {
      if (value) query.set(name, value)
    }
    setStatus('loading')
    setError('')
    api('vendors/sales?' + query).then(result => {
      if (active) {
        setReport(result)
        setStatus('ready')
      }
    }).catch(problem => {
      if (active) {
        setError(problem.message)
        setStatus('error')
      }
    })
    return () => { active = false }
  }, [api, filters, page])

  function apply(event) {
    event.preventDefault()
    setReport(null)
    setPage(1)
    setFilters({ ...draft })
  }

  function clear() {
    setReport(null)
    setDraft(emptyFilters)
    setPage(1)
    setFilters({ ...emptyFilters })
  }

  const setField = event => {
    const { name, value } = event.target
    setDraft(previous => ({ ...previous, [name]: value }))
  }
  const totalPages = report ? Math.ceil(report.lineCount / report.pageSize) : 0

  return <div className="sales-dashboard">
    <form className="panel form sales-filters" onSubmit={apply} aria-label={t('Sales filters')}>
      <label>{t('From date')}<input type="date" name="from" value={draft.from} max={draft.through || undefined} onChange={setField} /></label>
      <label>{t('To date')}<input type="date" name="through" value={draft.through} min={draft.from || undefined} onChange={setField} /></label>
      <label>{t('Product')}<select name="productId" value={draft.productId} onChange={setField}>
        <option value="">{t('All products')}</option>
        {products.map(product => <option key={product.id} value={product.id}>{productText(product).name}</option>)}
      </select></label>
      <div className="seller-actions sales-filter-actions"><button className="primary" type="submit">{t('Apply filters')}</button>
        <button type="button" onClick={clear}>{t('Clear')}</button></div>
    </form>
    {status === 'loading' && <p className="muted" role="status">{t('Loading sales…')}</p>}
    {status === 'error' && <p className="error" role="alert">{t(error)}</p>}
    {report && <>
      <dl className="sales-totals">
        <div className="panel"><dt>{t('Orders received')}</dt><dd>{numberFormat.format(report.ordersReceived)}</dd></div>
        <div className="panel"><dt>{t('Units ordered')}</dt><dd>{numberFormat.format(report.unitsOrdered)}</dd></div>
        <div className="panel"><dt>{t('Order value')}</dt><dd><bdi>{money(report.orderValue)}</bdi></dd></div>
      </dl>
      <SalesBreakdown report={report} products={products} productText={productText} language={language}
        money={money} t={t} grouping={grouping} setGrouping={setGrouping} metric={metric} setMetric={setMetric} />
      <section className="panel sales-lines" aria-labelledby="sales-lines-title" aria-busy={status === 'loading'}>
        <h2 id="sales-lines-title">{t('Order lines')}</h2>
        {report.lines.length === 0 ? <p className="muted">{t('No orders match these filters.')}</p> :
        <div className="sales-table" role="region" aria-labelledby="sales-lines-title" tabIndex={0}>
          <table>
            <thead><tr>{['Order', 'Date', 'Product', 'Quantity', 'Subtotal'].map(label => <th key={label} scope="col">{t(label)}</th>)}</tr></thead>
            <tbody>{report.lines.map(line => <tr key={line.id}>
              <td><bdi>{line.orderNumber}</bdi></td><td>{dateFormat.format(new Date(line.placedAt))}</td>
              <td dir="auto">{line.productName}</td><td>{numberFormat.format(line.quantity)}</td><td><bdi>{money(line.subtotal)}</bdi></td>
            </tr>)}</tbody>
          </table>
        </div>}
        {totalPages > 1 && <nav className="seller-actions sales-pages" aria-label={t('Sales pages')}>
          <button type="button" disabled={page <= 1 || status === 'loading'} onClick={() => setPage(page - 1)}>{t('Previous')}</button>
          <bdi>{numberFormat.format(page)} / {numberFormat.format(totalPages)}</bdi>
          <button type="button" disabled={page >= totalPages || status === 'loading'} onClick={() => setPage(page + 1)}>{t('Next')}</button>
        </nav>}
      </section>
    </>}
  </div>
}
