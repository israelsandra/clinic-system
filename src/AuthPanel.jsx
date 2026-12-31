import { useState } from 'react'
import { HeartPulse } from 'lucide-react'

export default function AuthPanel({ supabase }) {
  const [mode, setMode] = useState('sign-in')
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function submit(event) {
    event.preventDefault()
    setErrorMessage('')
    setMessage('')
    setIsSubmitting(true)

    try {
      if (mode === 'forgot-password') {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: `${window.location.origin}/reset-password`,
        })
        if (error) throw error
        setMessage('If an account exists for this email, a password reset link has been sent.')
      } else if (mode === 'sign-up') {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: window.location.origin,
            data: { first_name: firstName.trim(), last_name: lastName.trim(), phone: phone.trim() },
          },
        })

        if (error) throw error
        if (data.session) {
          setMessage('Your account is ready. Loading your clinic profile…')
        } else {
          setMessage('Check your email to confirm your account, then sign in here.')
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password })
        if (error) throw error
      }
    } catch (error) {
      setErrorMessage(error.message || 'Authentication failed. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const isSignUp = mode === 'sign-up'
  const isForgotPassword = mode === 'forgot-password'

  return (
    <main className="auth-shell">
      <section className="auth-card">
        <div className="auth-brand"><span className="brand-mark"><HeartPulse size={22} /></span><span>Care<span>Flow</span></span></div>
        <p className="eyebrow">Clinic management</p>
        <h1>{isForgotPassword ? 'Reset your password' : isSignUp ? 'Create your patient account' : 'Welcome back'}</h1>
        <p className="auth-subtitle">{isForgotPassword ? 'Enter your account email and we’ll send a password reset link.' : isSignUp ? 'Book and manage your clinic visits securely.' : 'Sign in to continue to your clinic portal.'}</p>

        <form className="auth-form" onSubmit={submit}>
          {isSignUp && (
            <div className="field-row">
              <label>First name<input value={firstName} onChange={event => setFirstName(event.target.value)} autoComplete="given-name" required /></label>
              <label>Last name<input value={lastName} onChange={event => setLastName(event.target.value)} autoComplete="family-name" required /></label>
            </div>
          )}
          {isSignUp && <label>Phone number<input value={phone} onChange={event => setPhone(event.target.value)} type="tel" autoComplete="tel" placeholder="080 0000 0000" /></label>}
          <label>Email address<input value={email} onChange={event => setEmail(event.target.value)} type="email" autoComplete="email" required /></label>
          {!isForgotPassword && <label>Password<input value={password} onChange={event => setPassword(event.target.value)} type="password" autoComplete={isSignUp ? 'new-password' : 'current-password'} minLength="8" required /></label>}
          {errorMessage && <p className="auth-message error" role="alert">{errorMessage}</p>}
          {message && <p className="auth-message success" role="status">{message}</p>}
          <button className="primary-button full" disabled={isSubmitting}>{isSubmitting ? 'Please wait…' : isForgotPassword ? 'Send reset link' : isSignUp ? 'Create account' : 'Sign in'}</button>
        </form>

        <p className="auth-switch">
          {isForgotPassword ? 'Remembered your password?' : isSignUp ? 'Already have an account?' : 'New to CareFlow?'}
          <button type="button" onClick={() => { setMode(isForgotPassword || isSignUp ? 'sign-in' : 'sign-up'); setErrorMessage(''); setMessage('') }}>
            {isForgotPassword || isSignUp ? 'Sign in' : 'Create patient account'}
          </button>
        </p>
        {!isSignUp && !isForgotPassword && <p className="auth-forgot"><button type="button" onClick={() => { setMode('forgot-password'); setErrorMessage(''); setMessage('') }}>Forgot password?</button></p>}
        <p className="auth-staff">Clinic staff sign in with their staff account. Roles are managed by your clinic administrator.</p>
      </section>
    </main>
  )
}
