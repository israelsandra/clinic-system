import { useState } from 'react'
import { HeartPulse } from 'lucide-react'

export default function InviteAcceptance({ supabase, session }) {
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [completed, setCompleted] = useState(false)
  const callbackError = new URLSearchParams(window.location.hash.slice(1)).get('error_description')
    || new URLSearchParams(window.location.search).get('error_description')

  async function submit(event) {
    event.preventDefault()
    setErrorMessage('')

    if (!session) {
      setErrorMessage(callbackError || 'This invitation link is invalid or has expired. Ask your clinic administrator to send a new invitation.')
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
      setErrorMessage(error.message || 'Could not save your password. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function continueToSignIn() {
    setIsSubmitting(true)
    setErrorMessage('')
    try {
      const { error } = await supabase.auth.signOut()
      if (error) throw error
      window.location.assign(new URL('/', window.location.origin).toString())
    } catch (error) {
      setErrorMessage(error.message || 'Your password was saved, but we could not return you to sign in.')
      setIsSubmitting(false)
    }
  }

  return (
    <main className="auth-shell">
      <section className="auth-card">
        <div className="auth-brand"><span className="brand-mark"><HeartPulse size={22} /></span><span>Care<span>Flow</span></span></div>
        <p className="eyebrow">Clinic account invitation</p>
        {completed ? (
          <>
            <h1>Password created</h1>
            <p className="auth-subtitle">Your invitation is accepted. Sign in with your new password to continue to doctor onboarding.</p>
            {errorMessage && <p className="auth-message error" role="alert">{errorMessage}</p>}
            <button className="primary-button full" disabled={isSubmitting} onClick={continueToSignIn}>{isSubmitting ? 'Signing out…' : 'Continue to sign in'}</button>
          </>
        ) : (
          <>
            <h1>Accept your invitation</h1>
            <p className="auth-subtitle">
              {session
                ? `Create a password${session.user.email ? ` for ${session.user.email}` : ''} to finish setting up your clinic account.`
                : 'Use the invitation link from your email to create your clinic password.'}
            </p>
            {session ? (
              <form className="auth-form" onSubmit={submit}>
                <label>Create password<input value={password} onChange={event => setPassword(event.target.value)} type="password" autoComplete="new-password" minLength="8" required /></label>
                <label>Confirm password<input value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} type="password" autoComplete="new-password" minLength="8" required /></label>
                {errorMessage && <p className="auth-message error" role="alert">{errorMessage}</p>}
                <button className="primary-button full" disabled={isSubmitting}>{isSubmitting ? 'Saving password…' : 'Accept invitation'}</button>
              </form>
            ) : (
              <>
                <p className="auth-message error" role="alert">
                  {callbackError || 'This invitation link is invalid or has expired. Ask your clinic administrator to send a new invitation.'}
                </p>
                <button className="secondary-button full" onClick={() => { window.location.href = '/' }}>Go to sign in</button>
              </>
            )}
          </>
        )}
      </section>
    </main>
  )
}
