import React, { useEffect, useState } from 'react'

const guestSession = { googleEnabled: false, customer: null }

export default function CheckoutAccess({ api, t, onModeChange, children }) {
  const [session, setSession] = useState(null)
  const [guest, setGuest] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [error, setError] = useState(() => new URLSearchParams(location.search).get('checkoutSignIn') === 'failed'
    ? 'Google sign-in didn’t finish. Try again or continue as a guest.' : '')

  useEffect(() => {
    let active = true
    const url = new URL(location.href)
    if (url.searchParams.has('checkoutSignIn')) {
      url.searchParams.delete('checkoutSignIn')
      history.replaceState(history.state, '', url)
    }

    api('checkout/session').then(result => {
      if (active) setSession(result)
    }).catch(() => {
      if (active) setSession(guestSession)
    })
    return () => { active = false }
  }, [api])

  async function continueAsGuest() {
    setError('')
    setSwitching(true)
    try {
      if (session?.customer) {
        await api('checkout/session', {}, 'DELETE')
        setSession(previous => ({ ...previous, customer: null }))
      }
      onModeChange()
      setGuest(true)
    } catch (problem) {
      setError(problem.message)
    } finally {
      setSwitching(false)
    }
  }

  const errorMessage = error && <p role="alert" className="error">{t(error)}</p>
  const customer = guest ? null : session?.customer
  const choosing = !guest && !customer && (!session || session.googleEnabled)

  if (choosing) {
    return <div className="panel form checkout-options">
      <h2>{t('How would you like to check out?')}</h2>
      {errorMessage}
      {session?.googleEnabled && <a className="primary wide" href="/api/checkout/google">{t('Continue with Google')}</a>}
      <button type="button" className="checkout-secondary" onClick={continueAsGuest}>{t('Continue as a guest')}</button>
    </div>
  }

  return <div className="checkout-main">
    {errorMessage}
    {customer && <div className="panel checkout-account">
      <p><strong>{t('Signed in with Google')}</strong>{customer.name && <> <bdi>{customer.name}</bdi></>}</p>
      <button type="button" disabled={switching} className="checkout-secondary" onClick={continueAsGuest}>
        {t('Continue as a guest')}
      </button>
    </div>}
    {guest && session?.googleEnabled && !session.customer && <p>
      <button type="button" className="checkout-secondary" onClick={() => {
        onModeChange()
        setGuest(false)
      }}>{t('Change checkout option')}</button>
    </p>}
    {children(Boolean(customer), switching)}
  </div>
}
