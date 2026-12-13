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
    return <div className="panel checkout-options">
      <h2>{t('How would you like to check out?')}</h2>
      {errorMessage}
      {session?.googleEnabled && <a className="checkout-google" href="/api/checkout/google">
        <svg className="checkout-google-icon" viewBox="0 0 18 18" aria-hidden="true" focusable="false">
          <path fill="#4285F4" d="M17.64 9.205c0-.639-.057-1.252-.164-1.841H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.258h2.909c1.702-1.567 2.683-3.874 2.683-6.614Z" />
          <path fill="#34A853" d="M9 18c2.43 0 4.467-.806 5.957-2.181l-2.909-2.258c-.806.54-1.836.859-3.048.859-2.344 0-4.328-1.583-5.036-3.71H.957v2.332A9 9 0 0 0 9 18Z" />
          <path fill="#FBBC05" d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A9 9 0 0 0 0 9c0 1.452.348 2.826.957 4.042l3.007-2.332Z" />
          <path fill="#EA4335" d="M9 3.58c1.321 0 2.508.454 3.441 1.346l2.582-2.582C13.463.891 11.426 0 9 0A9 9 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58Z" />
        </svg>
        <span>{t('Continue with Google')}</span>
      </a>}
      <button type="button" className="primary checkout-guest" onClick={continueAsGuest}>{t('Continue as a guest')}</button>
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
