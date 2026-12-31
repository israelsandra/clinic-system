import { useState } from 'react'
import { HeartPulse } from 'lucide-react'

export default function PasswordRecovery({ supabase, session }) {
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [completed, setCompleted] = useState(false)
  const url = new URL(window.location.href)
  const callbackError = new URLSearchParams(url.hash.slice(1)).get('error_description')
    || url.searchParams.get('error_description')

  async function submit(event) {
    event.preventDefault()
    setErrorMessage('')

    if (!session) {
      setErrorMessage(callbackError || 'This password reset link is invalid or has expired. Request a new reset link.')
      return
    }
    if (password !== confirmPassword) {
      setErrorMessage('The passwords do not match.')
      return
    }

    setIsSubmitting(true)
    try {
      const { error } = await supabase.auth.updateUser({ password })
      if (error) setErrorMessage(error.message)
      else setCompleted(true)
    } catch (error) {
      setErrorMessage(error.message || 'Could not update your password. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function continueToSignIn() {
    const { error } = await supabase.auth.signOut()
    if (error) {
      setErrorMessage(error.message)
      setCompleted(false)
      return
    }

    const nextUrl = new URL(window.location.href)
    nextUrl.pathname = '/'
    nextUrl.search = ''
    nextUrl.hash = ''
    window.location.assign(nextUrl.toString())
  }

  function returnToSignIn() {
    const nextUrl = new URL(window.location.href)
    nextUrl.pathname = '/'
    nextUrl.search = ''
    nextUrl.hash = ''
    window.location.assign(nextUrl.toString())
  }

  return (
    <main className="auth-shell">
      <section className="auth-card">
        <div className="auth-brand"><span className="brand-mark"><HeartPulse size={22} /></span><span>Care<span>Flow</span></span></div>
        <p className="eyebrow">Account security</p>
        {completed ? (
          <>
            <h1>Password updated</h1>
            <p className="auth-subtitle">Your password has been changed. Continue to sign in with your new password.</p>
            {errorMessage && <p className="auth-message error" role="alert">{errorMessage}</p>}
            <button className="primary-button full" onClick={continueToSignIn}>Continue to sign in</button>
          </>
        ) : (
          <>
            <h1>Choose a new password</h1>
            <p className="auth-subtitle">
              {session
                ? `Set a new password${session.user.email ? ` for ${session.user.email}` : ''}.`
                : 'Open the password reset link from your email to continue.'}
            </p>
            {session ? (
              <form className="auth-form" onSubmit={submit}>
                <label>New password<input value={password} onChange={event => setPassword(event.target.value)} type="password" autoComplete="new-password" minLength="8" required /></label>
                <label>Confirm new password<input value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} type="password" autoComplete="new-password" minLength="8" required /></label>
                {errorMessage && <p className="auth-message error" role="alert">{errorMessage}</p>}
                <button className="primary-button full" disabled={isSubmitting}>{isSubmitting ? 'Saving password…' : 'Update password'}</button>
              </form>
            ) : (
              <>
                <p className="auth-message error" role="alert">
                  {callbackError || 'This password reset link is invalid or has expired. Request a new reset link.'}
                </p>
                <button className="secondary-button full" onClick={returnToSignIn}>Back to sign in</button>
              </>
            )}
          </>
        )}
      </section>
    </main>
  )
}
