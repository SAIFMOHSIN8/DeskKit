import React, { useEffect, useState } from 'react'

const emptyFilters = { from: '', through: '', productId: '' }

export default function SellerSales({ api, language, money, productText, products, t }) {
  const [draft, setDraft] = useState(emptyFilters)
  const [filters, setFilters] = useState(emptyFilters)
  const [page, setPage] = useState(1)
  const [report, setReport] = useState(null)
  const [status, setStatus] = useState('loading')
  const [error, setError] = useState('')
  const dateFormat = new Intl.DateTimeFormat(language + '-OM', { dateStyle: 'medium', timeZone: 'Asia/Muscat' })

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
    setPage(1)
    setFilters({ ...draft })
  }

  function clear() {
    setDraft(emptyFilters)
    setPage(1)
    setFilters({ ...emptyFilters })
  }

  const setField = event => {
    const { name, value } = event.target
    setDraft(previous => ({ ...previous, [name]: value }))
  }
  const totalPages = report ? Math.ceil(report.lineCount / report.pageSize) : 0

  return <>
    <form className="panel form sales-filters" onSubmit={apply}>
      <label>{t('From date')}<input type="date" name="from" value={draft.from} max={draft.through || undefined} onChange={setField} /></label>
      <label>{t('To date')}<input type="date" name="through" value={draft.through} min={draft.from || undefined} onChange={setField} /></label>
      <label>{t('Product')}<select name="productId" value={draft.productId} onChange={setField}>
        <option value="">{t('All products')}</option>
        {products.map(product => <option key={product.id} value={product.id}>{productText(product).name}</option>)}
      </select></label>
      <div className="seller-actions"><button className="primary" type="submit">{t('Apply filters')}</button>
        <button type="button" onClick={clear}>{t('Clear')}</button></div>
    </form>
    {status === 'loading' && <p className="muted sales-state" role="status">{t('Loading sales…')}</p>}
    {status === 'error' && <p className="error sales-state" role="alert">{t(error)}</p>}
    {status === 'ready' && <>
      <dl className="sales-totals">
        <div className="panel"><dt>{t('Orders received')}</dt><dd>{report.ordersReceived}</dd></div>
        <div className="panel"><dt>{t('Units ordered')}</dt><dd>{report.unitsOrdered}</dd></div>
        <div className="panel"><dt>{t('Order value')}</dt><dd>{money(report.orderValue)}</dd></div>
      </dl>
      {report.lines.length === 0 ? <p className="muted">{t('No orders match these filters.')}</p> :
        <div className="panel sales-table" role="region" aria-label={t('Sales by product')} tabIndex={0}>
          <table>
            <thead><tr>{['Order', 'Date', 'Product', 'Quantity', 'Subtotal'].map(label => <th key={label} scope="col">{t(label)}</th>)}</tr></thead>
            <tbody>{report.lines.map(line => <tr key={line.id}>
              <td><bdi>{line.orderNumber}</bdi></td><td>{dateFormat.format(new Date(line.placedAt))}</td>
              <td dir="auto">{line.productName}</td><td>{line.quantity}</td><td>{money(line.subtotal)}</td>
            </tr>)}</tbody>
          </table>
        </div>}
      {totalPages > 1 && <nav className="seller-actions sales-pages" aria-label={t('Sales pages')}>
        <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t('Previous')}</button>
        <span>{page} / {totalPages}</span>
        <button type="button" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>{t('Next')}</button>
      </nav>}
    </>}
  </>
}
