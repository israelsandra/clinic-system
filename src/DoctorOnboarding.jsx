import { useState } from 'react'
import { HeartPulse } from 'lucide-react'

export default function DoctorOnboarding({ supabase, user, doctor, onComplete }) {
  const metadata = user.user_metadata || {}
  const [firstName, setFirstName] = useState(doctor?.first_name || metadata.first_name || '')
  const [lastName, setLastName] = useState(doctor?.last_name || metadata.last_name || '')
  const [phone, setPhone] = useState(doctor?.phone || metadata.phone || '')
  const [bio, setBio] = useState(doctor?.bio || '')
  const [errorMessage, setErrorMessage] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function submit(event) {
    event.preventDefault()
    setErrorMessage('')
    setIsSubmitting(true)

    try {
      const { data, error } = await supabase.rpc('complete_doctor_onboarding', {
        first_name_input: firstName.trim(),
        last_name_input: lastName.trim(),
        phone_input: phone.trim() || null,
        bio_input: bio.trim() || null,
      })
      if (error) throw error
      const savedDoctor = data?.[0]
      if (!savedDoctor?.onboarded_at) {
        throw new Error('Your profile was not saved. Please try again.')
      }
      onComplete(savedDoctor)
    } catch (submitError) {
      setErrorMessage(submitError.message || 'Could not save your doctor profile. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="auth-shell">
      <section className="auth-card doctor-onboarding-card">
        <div className="auth-brand"><span className="brand-mark"><HeartPulse size={22} /></span><span>Care<span>Flow</span></span></div>
        <p className="eyebrow">Doctor account setup</p>
        <h1>Welcome, Dr. {firstName || 'Doctor'}</h1>
        <p className="auth-subtitle">Complete your profile to open your doctor dashboard. Your clinic has already assigned your specialty.</p>
        <form className="auth-form" onSubmit={submit}>
          <div className="field-row">
            <label>First name<input value={firstName} onChange={event => setFirstName(event.target.value)} autoComplete="given-name" maxLength="100" required /></label>
            <label>Last name<input value={lastName} onChange={event => setLastName(event.target.value)} autoComplete="family-name" maxLength="100" required /></label>
          </div>
          <label>Email address<input value={user.email || ''} type="email" autoComplete="email" readOnly /></label>
          <label>Specialty / category<input value={doctor?.specialization || 'Not provided by the clinic'} readOnly /></label>
          <label>Phone number (optional)<input value={phone} onChange={event => setPhone(event.target.value)} type="tel" autoComplete="tel" maxLength="40" /></label>
          <label>Brief professional bio (optional)<textarea value={bio} onChange={event => setBio(event.target.value)} rows="4" maxLength="2000" placeholder="Share a short introduction for your clinic profile" /></label>
          {errorMessage && <p className="auth-message error" role="alert">{errorMessage}</p>}
          <button className="primary-button full" disabled={isSubmitting}>{isSubmitting ? 'Saving your profile…' : 'Complete onboarding'}</button>
        </form>
      </section>
    </main>
  )
}
