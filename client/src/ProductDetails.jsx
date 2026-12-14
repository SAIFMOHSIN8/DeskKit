import React, { useEffect, useState } from 'react'

export function ProductImage({ product, category = product.category, loading = 'lazy' }) {
  return <div className="product-image">
    <img key={product.imageUrl} src={product.imageUrl} alt={product.name} loading={loading}
      onError={event => { event.currentTarget.hidden = true }} />
    <span>{category}</span>
  </div>
}

export default function ProductDetails({
  product, products, productText, t, money, language, api, preview, quantityInCart, limit, onAdd,
  normalizePhone, phonePrefix, compareControl,
}) {
  const [details, setDetails] = useState(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [savingReview, setSavingReview] = useState(false)
  const [reviewError, setReviewError] = useState('')
  const [reviewPosted, setReviewPosted] = useState(false)

  useEffect(() => {
    if (preview) return
    let active = true
    api('products/' + product.id + '/details').then(result => {
      if (active) setDetails(result)
    }).catch(() => {
      if (active) setFailed(true)
    })
    return () => { active = false }
  }, [api, product.id, preview, attempt])

  const relatedIds = details?.relatedProductIds ?? []
  const related = products.filter(item => preview
    ? item.id !== product.id && item.vendorName === product.vendorName
    : relatedIds.includes(item.id))
  const soldOut = product.stockQuantity === 0
  const availability = soldOut ? 'Out of stock' : product.stockQuantity == null ? 'Stock not confirmed' : 'In stock'
  const dateFormat = new Intl.DateTimeFormat(language + '-OM', { dateStyle: 'medium', timeZone: 'Asia/Muscat' })
  const numberFormat = new Intl.NumberFormat(language + '-OM')

  async function submitReview(event) {
    event.preventDefault()
    if (savingReview) return
    const form = event.currentTarget
    const fields = new FormData(form)
    const phone = normalizePhone(fields.get('phone'))
    setReviewError('')
    setReviewPosted(false)
    if (!/^[0-9]{8}$/.test(phone)) {
      setReviewError('Enter exactly 8 digits after +968.')
      return
    }
    setSavingReview(true)
    try {
      const review = await api('products/' + product.id + '/reviews', {
        orderNumber: fields.get('orderNumber'),
        phone: phonePrefix + phone,
        rating: Number(fields.get('rating')),
        comment: fields.get('comment'),
      })
      setDetails(previous => ({ ...previous, reviews: [review, ...previous.reviews].slice(0, 30) }))
      form.reset()
      setReviewPosted(true)
    } catch (error) {
      setReviewError(error.message)
    } finally {
      setSavingReview(false)
    }
  }

  return <>
    <div className="product-overview">
      <ProductImage product={product} category={t(product.category)} loading="eager" />
      <div className="product-info">
        <p className="muted">{t(product.category)}</p>
        <h1 dir="auto">{product.name}</h1>
        <p>{t('Sold by')} <bdi>{product.vendorName}</bdi></p>
        <bdi className="product-price">{money(product.price)}</bdi>
        <span className={soldOut ? 'stock-status stock-unavailable' : 'stock-status'}>{t(availability)}</span>
        <div className="product-purchase-actions">
          <button className="primary" type="button" onClick={onAdd} disabled={quantityInCart >= limit}>
            {t(soldOut ? 'Out of stock' : quantityInCart >= limit ? 'Limit reached' : 'Add to cart')}
          </button>
          {compareControl}
        </div>
        <p className="product-description" dir="auto">{product.description}</p>
      </div>
    </div>
    <section className="product-section" aria-labelledby="product-reviews-title">
      <h2 id="product-reviews-title">{t('Customer reviews')}</h2>
      {preview ? <p className="muted">{t('Reviews are unavailable in catalog preview.')}</p> : failed ?
        <p>{t('Could not load product reviews and seller listings.')} <button type="button" className="text-button"
          onClick={() => { setFailed(false); setAttempt(previous => previous + 1) }}>{t('Try again')}</button></p> : !details ?
        <p className="muted" role="status">{t('Loading product details…')}</p> :
        details.reviews.length ? <ul className="product-reviews">
          {details.reviews.map(review => <li key={review.id}>
            <div className="product-review-heading">
              <strong>{t('{rating} out of 5').replace('{rating}', numberFormat.format(review.rating))}</strong>
              <span>{t('Verified buyer')}</span>
              <time dateTime={review.publishedAt}>{dateFormat.format(new Date(review.publishedAt))}</time>
            </div>
            <p dir="auto">{review.comment}</p>
          </li>)}
        </ul> : <p className="muted">{t('No reviews yet.')}</p>}
      {details && !preview && !failed && <details className="product-review-form">
        <summary>{t('Write a review')}</summary>
        <p className="muted">{t('Use your order number and checkout phone. Only your rating and review will be public.')}</p>
        <form className="form" onSubmit={submitReview}>
          <div className="checkout-location">
            <label>{t('Order number')}
              <input name="orderNumber" required maxLength={13} placeholder="DK-0001" dir="ltr" autoCapitalize="characters" />
            </label>
            <label>{t('Checkout phone')}
              <span className="checkout-phone" dir="ltr">
                <span className="checkout-phone-prefix" aria-hidden="true">{phonePrefix}</span>
                <input name="phone" type="tel" inputMode="numeric" autoComplete="tel-national" required maxLength={24} />
              </span>
            </label>
          </div>
          <label>{t('Rating')}
            <select name="rating" defaultValue="" required>
              <option value="">{t('Choose a rating')}</option>
              {[5, 4, 3, 2, 1].map(rating => <option key={rating} value={rating}>
                {t('{rating} out of 5').replace('{rating}', numberFormat.format(rating))}
              </option>)}
            </select>
          </label>
          <label>{t('Your review')}<textarea name="comment" dir="auto" required maxLength={1000} /></label>
          {reviewError && <p className="error" role="alert">{t(reviewError)}</p>}
          <button className="primary" type="submit" disabled={savingReview}>{t(savingReview ? 'Publishing review…' : 'Publish review')}</button>
          {reviewPosted && <p role="status">{t('Your review was published.')}</p>}
        </form>
      </details>}
    </section>
    {related.length > 0 && <section className="product-section" aria-labelledby="related-products-title">
      <h2 id="related-products-title">{t('More from')} <bdi>{product.vendorName}</bdi></h2>
      <div className="grid related-products">
        {related.map(item => {
          const listing = productText(item)
          return <a className="related-product" key={listing.id} href={'#product/' + listing.id}>
            <ProductImage product={listing} category={t(listing.category)} />
            <h3 dir="auto">{listing.name}</h3>
            <bdi>{money(listing.price)}</bdi>
          </a>
        })}
      </div>
    </section>}
  </>
}
