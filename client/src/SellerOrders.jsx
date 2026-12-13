import React, { useEffect, useState } from 'react'

export default function SellerOrders({ api, language, t }) {
  const [page, setPage] = useState(1)
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(null)
  const [error, setError] = useState('')
  const dateFormat = new Intl.DateTimeFormat(language + '-OM', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Muscat',
  })

  useEffect(() => {
    let active = true
    api('vendors/orders?page=' + page).then(data => {
      if (active) setResult(data)
    }).catch(problem => {
      if (active) setError(problem.message)
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [api, page])

  function changePage(nextPage) {
    setLoading(true)
    setError('')
    setResult(null)
    setPage(nextPage)
  }

  async function markReady(orderId) {
    setSaving(orderId)
    setError('')
    try {
      await api('vendors/orders/' + orderId + '/ready', {}, 'PUT')
      setResult(previous => ({
        ...previous,
        orders: previous.orders.map(order => order.id === orderId ? { ...order, readyForPickup: true } : order),
      }))
    } catch (problem) {
      setError(problem.message)
    } finally {
      setSaving(null)
    }
  }

  return <>
    {error && <p className="error" role="alert">{t(error)}</p>}
    {loading && <p className="muted" role="status">{t('Loading orders…')}</p>}
    {!loading && result?.orders.length === 0 && <p className="muted">{t('No orders yet.')}</p>}
    {!loading && result?.orders.length > 0 && <div className="seller-orders">
      {result.orders.map(order => <article className="panel seller-order" key={order.id}>
        <div className="seller-order-heading">
          <div>
            <h2><bdi>{order.orderNumber}</bdi></h2>
            <time className="muted" dateTime={order.placedAt}>{dateFormat.format(new Date(order.placedAt))}</time>
          </div>
          <span className={'pickup-status' + (!order.cancelled && order.readyForPickup ? ' is-ready' : '')} aria-live="polite">
            {t(order.cancelled ? 'Cancelled' : order.readyForPickup ? 'Ready for pickup' : 'Preparing')}
          </span>
        </div>
        <ul className="seller-order-items">
          {order.items.map(item => <li key={item.id}>
            <bdi>{item.productName}</bdi><span><bdi>× {item.quantity}</bdi></span>
          </li>)}
        </ul>
        {!order.cancelled && !order.readyForPickup && <button type="button" className="primary" disabled={saving !== null}
          onClick={() => markReady(order.id)}>
          {t(saving === order.id ? 'Saving…' : 'Mark as ready for pickup')}
        </button>}
      </article>)}
    </div>}
    {(page > 1 || result?.hasNext) && <nav className="seller-actions sales-pages" aria-label={t('Order pages')}>
      <button type="button" disabled={loading || saving !== null || page === 1}
        onClick={() => changePage(page - 1)}>{t('Previous')}</button>
      <span>{page}</span>
      <button type="button" disabled={loading || saving !== null || !result?.hasNext}
        onClick={() => changePage(page + 1)}>{t('Next')}</button>
    </nav>}
  </>
}
