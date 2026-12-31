import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity, Ambulance, CalendarDays, Check, CircleDollarSign, Clock3,
  FileText, HeartPulse, LayoutDashboard, LogOut,
  ChevronLeft, ChevronRight, Menu, Plus, ReceiptText, RefreshCw, Search, ShieldCheck,
  Stethoscope, Users, X,
} from 'lucide-react'
import { createClient } from '../lib/client'
import AuthPanel from './AuthPanel'
import InviteAcceptance from './InviteAcceptance'
import PasswordRecovery from './PasswordRecovery'
import './App.css'

const clinics = [
  { name: 'Reddington Clinic', area: 'Victoria Island' },
  { name: 'Evercare Hospital', area: 'Lekki' },
  { name: 'Lagos Island Maternity', area: 'Lagos Island' },
]
const timeSlots = ['08:30 AM', '09:00 AM', '09:30 AM', '10:00 AM', '10:30 AM', '11:00 AM', '11:30 AM', '12:00 PM']
const consultationFee = 15000

function nigeriaDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

function nigeriaDayBounds(day) {
  const start = new Date(`${day}T00:00:00+01:00`)
  return { start: start.toISOString(), end: new Date(start.getTime() + 86400000).toISOString() }
}

function formatDate(value, options = { dateStyle: 'medium' }) {
  return new Intl.DateTimeFormat('en-NG', { ...options, timeZone: 'Africa/Lagos' }).format(new Date(value))
}

function formatTime(value) {
  return formatDate(value, { hour: '2-digit', minute: '2-digit' })
}

function formatNaira(value) {
  return new Intl.NumberFormat('en-NG', {
    style: 'currency', currency: 'NGN', maximumFractionDigits: 0,
  }).format(Number(value || 0))
}

function relation(row, key) {
  const value = row?.[key]
  return Array.isArray(value) ? value[0] : value
}

function displayName(person) {
  return [person?.first_name, person?.last_name].filter(Boolean).join(' ') || 'Patient'
}

async function functionErrorMessage(error) {
  if (error?.context instanceof Response) {
    try {
      const body = await error.context.clone().json()
      if (typeof body?.error === 'string') return body.error
      if (typeof body?.message === 'string') return body.message
    } catch (parseError) {
      return `${error.message || 'Edge Function request failed.'}: ${parseError.message}`
    }
  }
  return error?.message || 'Edge Function request failed.'
}

function toNigeriaTimestamp(day, time) {
  const [clock, period] = time.split(' ')
  let [hour, minute] = clock.split(':').map(Number)
  if (period === 'PM' && hour !== 12) hour += 12
  if (period === 'AM' && hour === 12) hour = 0
  return new Date(`${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+01:00`).toISOString()
}

function isAppointmentLate(appointment) {
  return Date.now() > new Date(appointment.starts_at).getTime() + 30 * 60 * 1000
}

function isInviteCallback() {
  const url = new URL(window.location.href)
  const hash = new URLSearchParams(url.hash.slice(1))
  return url.pathname.replace(/\/+$/, '') === '/accept-invite'
    || hash.get('type') === 'invite'
    || (url.searchParams.has('code') && url.pathname.replace(/\/+$/, '') !== '/reset-password')
}

function isPasswordRecoveryCallback() {
  const url = new URL(window.location.href)
  const hash = new URLSearchParams(url.hash.slice(1))
  return url.pathname.replace(/\/+$/, '') === '/reset-password'
    || hash.get('type') === 'recovery'
    || url.searchParams.get('type') === 'recovery'
}

function App() {
  const supabase = useMemo(() => createClient(), [])
  const [inviteCallback] = useState(isInviteCallback)
  const [passwordRecoveryCallback] = useState(isPasswordRecoveryCallback)
  const [session, setSession] = useState(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [profile, setProfile] = useState(null)
  const [patient, setPatient] = useState(null)
  const [profileOwnerId, setProfileOwnerId] = useState(null)
  const [profileError, setProfileError] = useState('')
  const [retryProfile, setRetryProfile] = useState(0)
  const [view, setView] = useState('patient')
  const [sidebarOpen, setSidebarOpen] = useState(false)

  useEffect(() => {
    let active = true
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (active) {
        setSession(nextSession)
        setProfileError('')
        setAuthLoading(false)
      }
    })

    supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return
      if (error) setProfileError(error.message)
      setSession(data.session)
      setAuthLoading(false)
    }).catch(error => {
      if (!active) return
      setProfileError(error.message || 'Could not load the current sign-in session.')
      setAuthLoading(false)
    })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [supabase])

  const user = session?.user
  useEffect(() => {
    if (!user) return undefined
    let active = true

    async function loadProfile() {
      let { data: currentProfile, error } = await supabase
        .from('profiles')
        .select('user_id, role')
        .eq('user_id', user.id)
        .maybeSingle()
      if (error) throw error

      if (!currentProfile) {
        const { data, error: createError } = await supabase
          .from('profiles')
          .insert({ user_id: user.id, role: 'patient' })
          .select('user_id, role')
          .single()
        if (createError) throw createError
        currentProfile = data
      }

      let currentPatient = null
      if (currentProfile.role === 'patient') {
        const { data, error: patientError } = await supabase
          .from('patients')
          .select('id, user_id, first_name, last_name, phone, email')
          .eq('user_id', user.id)
          .maybeSingle()
        if (patientError) throw patientError
        currentPatient = data

        if (!currentPatient) {
          const metadata = user.user_metadata || {}
          const firstName = String(metadata.first_name || '').trim()
          const lastName = String(metadata.last_name || '').trim()
          if (!firstName || !lastName) {
            throw new Error('Your patient profile is incomplete. Contact reception to complete it.')
          }
          const { data: createdPatient, error: createPatientError } = await supabase
            .from('patients')
            .insert({
              user_id: user.id,
              first_name: firstName,
              last_name: lastName,
              phone: metadata.phone || null,
              email: user.email || null,
            })
            .select('id, user_id, first_name, last_name, phone, email')
            .single()
          if (createPatientError) throw createPatientError
          currentPatient = createdPatient
        }
      }

      if (active) {
        setProfile(currentProfile)
        setPatient(currentPatient)
        setProfileOwnerId(user.id)
        setView(
          currentProfile.role === 'receptionist' ? 'reception'
            : currentProfile.role === 'doctor' ? 'doctor'
              : currentProfile.role === 'clinic_admin' ? 'admin' : 'patient-dashboard',
        )
      }
    }

    loadProfile().catch(error => {
      if (!active) return
      setProfileError(error.message || 'Could not load your clinic profile.')
    })

    return () => { active = false }
  }, [user, retryProfile, supabase])

  async function signOut() {
    const { error } = await supabase.auth.signOut()
    if (error) setProfileError(error.message)
  }

  if (authLoading) return <div className="app-loading">Loading your secure clinic session…</div>
  if (passwordRecoveryCallback) return <PasswordRecovery supabase={supabase} session={session} />
  if (inviteCallback) return <InviteAcceptance supabase={supabase} session={session} />
  if (!session) return <AuthPanel supabase={supabase} />
  if (profileOwnerId !== session.user.id && !profileError) return <div className="app-loading">Loading your clinic profile…</div>
  if (profileError) {
    return (
      <div className="app-loading">
        <div className="profile-error"><strong>Could not load your clinic profile</strong><p>{profileError}</p>
          <button className="primary-button" onClick={() => setRetryProfile(value => value + 1)}>Try again</button>
          <button className="secondary-button" onClick={signOut}>Sign out</button>
        </div>
      </div>
    )
  }
  if (!profile) return null

  const authUser = session.user
  const metadata = authUser.user_metadata || {}
  const staffName = [metadata.first_name, metadata.last_name].filter(Boolean).join(' ')
  const name = displayName(patient) !== 'Patient' ? displayName(patient) : staffName || authUser.email
  const isReception = profile.role === 'receptionist'
  const isDoctor = profile.role === 'doctor'
  const isClinicAdmin = profile.role === 'clinic_admin'
  const homeView = isReception ? 'reception' : isDoctor ? 'doctor' : isClinicAdmin ? 'admin' : 'patient-dashboard'

  return (
    <div className="app-shell">
      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <button className="brand" onClick={() => { setView(homeView); setSidebarOpen(false) }} aria-label="Clinic home">
          <span className="brand-mark"><HeartPulse size={21} /></span>
          <span>Care<span>Flow</span></span>
        </button>
        <nav className="side-nav">
          {isReception && <button className={view === 'reception' ? 'active' : ''} onClick={() => { setView('reception'); setSidebarOpen(false) }}><LayoutDashboard size={18} /> Reception</button>}
          {isClinicAdmin && <button className={view === 'admin' ? 'active' : ''} onClick={() => { setView('admin'); setSidebarOpen(false) }}><ShieldCheck size={18} /> Clinic admin</button>}
          {profile.role === 'patient' && <button className={view === 'patient-dashboard' ? 'active' : ''} onClick={() => { setView('patient-dashboard'); setSidebarOpen(false) }}><LayoutDashboard size={18} /> My appointments</button>}
          {profile.role === 'patient' && <button className={view === 'patient' ? 'active' : ''} onClick={() => { setView('patient'); setSidebarOpen(false) }}><CalendarDays size={18} /> Book appointment</button>}
          {isDoctor && <button className={view === 'doctor' ? 'active' : ''} onClick={() => { setView('doctor'); setSidebarOpen(false) }}><Stethoscope size={18} /> Doctor portal</button>}
          {isReception && <button className={view === 'payments' ? 'active' : ''} onClick={() => { setView('payments'); setSidebarOpen(false) }}><CircleDollarSign size={18} /> Payments</button>}
        </nav>
        <div className="sidebar-profile">
          <div className="avatar">{name.slice(0, 2).toUpperCase()}</div>
          <div><strong>{name}</strong><small>{profile.role.replace('_', ' ')}</small></div>
          <button className="signout-icon" onClick={signOut} aria-label="Sign out"><LogOut size={16} /></button>
        </div>
      </aside>
      {sidebarOpen && <button className="sidebar-backdrop" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} />}

      <main className="main">
        <header className="topbar">
          <button className="mobile-menu" aria-label="Toggle navigation" aria-expanded={sidebarOpen} onClick={() => setSidebarOpen(open => !open)}><Menu size={20} /></button>
          <div className="today"><CalendarDays size={17} /><span>{formatDate(new Date(), { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}</span></div>
          <div className="top-actions">
            {isReception && <button className="primary-small" onClick={() => setView('reception')}><Plus size={17} /> Reception</button>}
            <button className="icon-button" onClick={signOut} aria-label="Sign out"><LogOut size={17} /></button>
          </div>
        </header>
        {view === 'reception' && isReception && <Reception supabase={supabase} setView={setView} />}
        {view === 'admin' && isClinicAdmin && <ClinicAdminDashboard supabase={supabase} />}
        {view === 'patient-dashboard' && patient && <PatientAppointments supabase={supabase} patient={patient} setView={setView} />}
        {view === 'patient' && patient && <PatientBooking supabase={supabase} patient={patient} />}
        {view === 'doctor' && isDoctor && <DoctorDashboard supabase={supabase} name={name} />}
        {view === 'payments' && isReception && <Payments supabase={supabase} />}
      </main>
    </div>
  )
}

function Reception({ supabase, setView }) {
  const [appointments, setAppointments] = useState([])
  const [queue, setQueue] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [workingId, setWorkingId] = useState(null)
  const [showWalkin, setShowWalkin] = useState(false)

  const refresh = useCallback(async () => {
    const today = nigeriaDate()
    const bounds = nigeriaDayBounds(today)
    const [appointmentsResult, queueResult] = await Promise.all([
      supabase.from('appointments')
        .select('id, token, starts_at, status, clinic_name, department, patient_id, doctor_id, patients(first_name,last_name), doctors(first_name,last_name,specialization)')
        .gte('starts_at', bounds.start).lt('starts_at', bounds.end).order('starts_at'),
      supabase.from('queue')
        .select('id, queue_number, entry_type, status, priority, checked_in_at, appointments(token), patients(first_name,last_name)')
        .eq('service_date', today).order('priority', { ascending: false }).order('queue_number'),
    ])
    if (appointmentsResult.error) throw appointmentsResult.error
    if (queueResult.error) throw queueResult.error
    setAppointments(appointmentsResult.data || [])
    setQueue(queueResult.data || [])
    setError('')
  }, [supabase])

  useEffect(() => {
    let active = true
    const load = async () => {
      try {
        await refresh()
      } catch (loadError) {
        if (active) setError(loadError.message || 'Unable to load today’s reception data.')
      } finally {
        if (active) setLoading(false)
      }
    }
    load()
    const timer = window.setInterval(load, 20000)
    return () => { active = false; window.clearInterval(timer) }
  }, [refresh])

  async function checkIn(appointment) {
    setWorkingId(appointment.id)
    setError('')
    const late = isAppointmentLate(appointment)
    const { error: queueError } = await supabase.from('queue').insert({
      appointment_id: appointment.id,
      patient_id: appointment.patient_id,
      doctor_id: appointment.doctor_id,
      entry_type: 'appointment',
      service_date: nigeriaDate(),
      priority: late ? 0 : 10,
    })
    if (queueError) {
      setError(queueError.message)
      setWorkingId(null)
      return
    }
    const { error: appointmentError } = await supabase.from('appointments')
      .update({ status: 'checked_in' }).eq('id', appointment.id)
    if (appointmentError) setError(`Patient added to the queue, but appointment status could not be updated: ${appointmentError.message}`)
    try { await refresh() } catch (refreshError) { setError(refreshError.message) }
    setWorkingId(null)
  }

  async function addWalkin(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const fullName = String(form.get('name') || '').trim()
    const parts = fullName.split(/\s+/)
    const firstName = parts.shift()
    const lastName = parts.join(' ') || firstName
    const type = form.get('type') === 'emergency' ? 'emergency' : 'walk-in'
    setError('')

    const { data: patient, error: patientError } = await supabase.from('patients')
      .insert({ first_name: firstName, last_name: lastName, phone: String(form.get('phone') || '').trim() || null })
      .select('id').single()
    if (patientError) { setError(patientError.message); return }

    const { error: queueError } = await supabase.from('queue').insert({
      patient_id: patient.id,
      entry_type: type,
      service_date: nigeriaDate(),
      priority: type === 'emergency' ? 100 : 0,
    })
    if (queueError) {
      setError(`Patient record was created, but queue registration failed: ${queueError.message}`)
      return
    }

    setShowWalkin(false)
    try { await refresh() } catch (refreshError) { setError(refreshError.message) }
  }

  const waiting = queue.filter(item => item.status === 'waiting').length
  const checkedIn = appointments.filter(item => item.status === 'checked_in' || item.status === 'in_progress' || item.status === 'completed').length
  const emergencies = queue.filter(item => item.entry_type === 'emergency' && item.status === 'waiting').length

  return (
    <div className="content">
      <div className="page-heading">
        <div><p className="eyebrow">Reception</p><h1>Today's clinic activity</h1></div>
        <div className="heading-actions">
          <button className="secondary-button" onClick={() => setView('payments')}><CircleDollarSign size={17} /> Payments</button>
          <button className="primary-button" onClick={() => setShowWalkin(true)}><Plus size={17} /> Register walk-in</button>
        </div>
      </div>
      {error && <p className="inline-error" role="alert">{error}</p>}

      <section className="stats-grid">
        <Stat icon={<CalendarDays />} label="Appointments" value={loading ? '…' : appointments.length} detail="Scheduled for today" color="blue" />
        <Stat icon={<Users />} label="Checked in" value={loading ? '…' : checkedIn} detail="Appointments checked in" color="green" />
        <Stat icon={<Clock3 />} label="Waiting" value={loading ? '…' : waiting} detail="In the live queue" color="orange" />
        <Stat icon={<Ambulance />} label="Emergency" value={loading ? '…' : emergencies} detail="Priority attention" color="red" />
      </section>

      <section className="dashboard-grid">
        <div className="card appointments-card">
          <div className="card-header"><div><h2>Today's appointments</h2><p>{formatDate(new Date(), { weekday: 'long', day: 'numeric', month: 'long' })}</p></div><span className="live-dot"><i /> Synced</span></div>
          <div className="appointment-list">
            {!loading && appointments.length === 0 && <p className="empty-state">No appointments are booked for today.</p>}
            {appointments.map(appointment => {
              const patientRecord = relation(appointment, 'patients')
              const doctorRecord = relation(appointment, 'doctors')
              const checked = ['checked_in', 'in_progress', 'completed'].includes(appointment.status)
              const canCheckIn = ['scheduled', 'confirmed'].includes(appointment.status)
              return (
                <div className="appointment-row" key={appointment.id}>
                  <div className="time"><strong>{formatTime(appointment.starts_at)}</strong></div>
                  <div className="patient-avatar">{displayName(patientRecord).split(' ').map(part => part[0]).join('').slice(0, 2).toUpperCase()}</div>
                  <div className="appointment-person"><strong>{displayName(patientRecord)}</strong><small>{doctorRecord ? `Dr. ${displayName(doctorRecord)}` : appointment.department || appointment.clinic_name}</small></div>
                  <span className={`status ${appointment.status}`}>{appointment.status.replace('_', ' ')}</span>
                  {checked ? <span className="checked"><Check size={14} /> In queue</span> : canCheckIn ? <button className="checkin-button" disabled={workingId === appointment.id} onClick={() => checkIn(appointment)}>{workingId === appointment.id ? 'Saving…' : 'Check in'}</button> : <span className={`status ${appointment.status}`}>{appointment.status.replace('_', ' ')}</span>}
                </div>
              )
            })}
          </div>
        </div>

        <div className="card queue-card">
          <div className="card-header"><div><h2>Live queue</h2><p>{waiting} patients waiting</p></div><span className="live-dot"><i /> Live</span></div>
          <div className="queue-list">
            {!loading && queue.length === 0 && <p className="empty-state">Checked-in and walk-in patients will appear here.</p>}
            {queue.map((item, index) => {
              const patientRecord = relation(item, 'patients')
              const appointmentRecord = relation(item, 'appointments')
              const token = appointmentRecord?.token || `${item.entry_type === 'emergency' ? 'EMR' : 'WAL'}-${String(item.queue_number).padStart(3, '0')}`
              return (
                <div className={`queue-row ${item.entry_type}`} key={item.id}>
                  <div className="queue-position">{index + 1}</div>
                  <div className="queue-info"><strong>{displayName(patientRecord)}</strong><small>{token} · {formatTime(item.checked_in_at)}</small></div>
                  <span className={`queue-type ${item.entry_type}`}>{item.entry_type.replace('-', ' ')}</span>
                  <span className={item.status === 'waiting' ? 'queue-type waiting' : 'checked'}>{item.status}</span>
                </div>
              )
            })}
          </div>
          <div className="priority-note"><Activity size={15} /> Priority: Emergency → on-time appointment → walk-in</div>
        </div>
      </section>

      {showWalkin && (
        <Modal title="Register a patient" onClose={() => setShowWalkin(false)}>
          <form className="walkin-form" onSubmit={addWalkin}>
            <label>Patient name<input name="name" placeholder="Enter full name" required /></label>
            <label>Phone number<input name="phone" type="tel" placeholder="080 0000 0000" /></label>
            <label>Queue type<select name="type"><option value="walk-in">Walk-in</option><option value="emergency">Emergency</option></select></label>
            <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setShowWalkin(false)}>Cancel</button><button className="primary-button">Add to queue</button></div>
          </form>
        </Modal>
      )}
    </div>
  )
}

function PatientAppointments({ supabase, patient, setView }) {
  const [appointments, setAppointments] = useState([])
  const [doctors, setDoctors] = useState([])
  const [loading, setLoading] = useState(true)
  const [savingId, setSavingId] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [reschedule, setReschedule] = useState(null)
  const [now, setNow] = useState(null)

  const refresh = useCallback(async () => {
    const [appointmentsResult, doctorsResult] = await Promise.all([
      supabase.from('appointments')
        .select('id, token, starts_at, status, clinic_name, department, doctor_id, doctors(first_name,last_name,specialization)')
        .eq('patient_id', patient.id)
        .order('starts_at', { ascending: true }),
      supabase.from('doctors')
        .select('id, first_name, last_name, specialization')
        .eq('is_active', true)
        .order('first_name'),
    ])
    if (appointmentsResult.error) throw appointmentsResult.error
    if (doctorsResult.error) throw doctorsResult.error
    setAppointments(appointmentsResult.data || [])
    setDoctors(doctorsResult.data || [])
    setError('')
  }, [patient.id, supabase])

  useEffect(() => {
    let interval
    const timeout = window.setTimeout(() => {
      setNow(Date.now())
      interval = window.setInterval(() => setNow(Date.now()), 60000)
    }, 0)
    return () => {
      window.clearTimeout(timeout)
      window.clearInterval(interval)
    }
  }, [])

  useEffect(() => {
    let active = true
    async function load() {
      try {
        await refresh()
      } catch (loadError) {
        if (active) setError(loadError.message || 'Unable to load your appointments.')
      } finally {
        if (active) setLoading(false)
      }
    }
    load()
    return () => { active = false }
  }, [refresh])

  async function cancelAppointment(appointment) {
    setSavingId(appointment.id)
    setError('')
    setNotice('')
    const { data, error: cancelError } = await supabase.from('appointments')
      .update({ status: 'cancelled' })
      .eq('id', appointment.id)
      .select('id')
      .maybeSingle()
    if (cancelError) setError(cancelError.message)
    else if (!data) setError('This appointment can no longer be cancelled. Refresh and check its latest status.')
    else {
      setNotice(`${appointment.token} has been cancelled.`)
      await refresh().catch(loadError => setError(loadError.message))
    }
    setSavingId(null)
  }

  async function rescheduleAppointment(event) {
    event.preventDefault()
    if (!reschedule) return
    setSavingId(reschedule.appointment.id)
    setError('')
    setNotice('')
    const { data, error: updateError } = await supabase.from('appointments')
      .update({
        starts_at: toNigeriaTimestamp(reschedule.date, reschedule.time),
        doctor_id: Number(reschedule.doctorId),
      })
      .eq('id', reschedule.appointment.id)
      .select('id')
      .maybeSingle()
    if (updateError) setError(updateError.message)
    else if (!data) setError('This appointment can no longer be rescheduled. Refresh and check its latest status.')
    else {
      setNotice(`${reschedule.appointment.token} has been rescheduled.`)
      setReschedule(null)
      await refresh().catch(loadError => setError(loadError.message))
    }
    setSavingId(null)
  }

  const upcoming = appointments.filter(item =>
    item.status !== 'cancelled' && (now === null || new Date(item.starts_at).getTime() >= now))

  return (
    <div className="content">
      <div className="page-heading">
        <div><p className="eyebrow">Patient portal</p><h1>My appointments</h1></div>
        <button className="primary-button" onClick={() => setView('patient')}><Plus size={17} /> Book appointment</button>
      </div>
      {error && <p className="inline-error" role="alert">{error}</p>}
      {notice && <p className="auth-message success" role="status">{notice}</p>}
      <section className="stats-grid">
        <Stat icon={<CalendarDays />} label="Upcoming" value={loading ? '…' : upcoming.length} detail="Future clinic visits" color="blue" />
        <Stat icon={<Check />} label="Total bookings" value={loading ? '…' : appointments.length} detail="Appointment history" color="green" />
      </section>
      <div className="card patient-appointments-card">
        <div className="card-header"><div><h2>Appointment history</h2><p>Manage future appointments from your account</p></div></div>
        {loading && <p className="empty-state">Loading your appointments…</p>}
        {!loading && appointments.length === 0 && <p className="empty-state">You have no appointments yet. Book a visit to get started.</p>}
        {appointments.map(appointment => {
          const doctor = relation(appointment, 'doctors')
          const canManage = ['scheduled', 'confirmed'].includes(appointment.status)
            && (now === null || new Date(appointment.starts_at).getTime() > now)
          return (
            <div className="patient-appointment-row" key={appointment.id}>
              <div className="patient-appointment-date">
                <strong>{formatDate(appointment.starts_at, { day: '2-digit' })}</strong>
                <small>{formatDate(appointment.starts_at, { month: 'short' })}</small>
              </div>
              <div className="patient-appointment-info">
                <strong>{doctor ? `Dr. ${displayName(doctor)}` : 'Clinic doctor'}</strong>
                <small>{appointment.token} · {formatDate(appointment.starts_at)} · {formatTime(appointment.starts_at)}</small>
                <small>{appointment.department || doctor?.specialization || appointment.clinic_name}</small>
              </div>
              <span className={`status ${appointment.status}`}>{appointment.status.replace('_', ' ')}</span>
              {canManage && (
                <div className="patient-appointment-actions">
                  <button className="secondary-button" disabled={savingId === appointment.id} onClick={() => {
                    setError('')
                    setReschedule({
                      appointment,
                      date: nigeriaDate(new Date(appointment.starts_at)),
                      time: timeSlots.find(slot => slot.toLowerCase() === formatTime(appointment.starts_at).toLowerCase()) || timeSlots[2],
                      doctorId: doctors.some(item => String(item.id) === String(appointment.doctor_id))
                        ? String(appointment.doctor_id) : String(doctors[0]?.id || ''),
                    })
                  }}>Reschedule</button>
                  <button className="cancel-appointment-button" disabled={savingId === appointment.id} onClick={() => cancelAppointment(appointment)}>
                    {savingId === appointment.id ? 'Saving…' : 'Cancel'}
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </div>
      {reschedule && (
        <Modal title={`Reschedule · ${reschedule.appointment.token}`} onClose={() => setReschedule(null)}>
          <form className="walkin-form" onSubmit={rescheduleAppointment}>
            <label>Doctor<select value={reschedule.doctorId} onChange={event => setReschedule(current => ({ ...current, doctorId: event.target.value }))} required>
              {doctors.map(doctor => <option key={doctor.id} value={doctor.id}>{`Dr. ${displayName(doctor)}${doctor.specialization ? ` · ${doctor.specialization}` : ''}`}</option>)}
            </select></label>
            <label>Appointment date<input type="date" min={nigeriaDate()} value={reschedule.date} onChange={event => setReschedule(current => ({ ...current, date: event.target.value }))} required /></label>
            <label>Time slot<select value={reschedule.time} onChange={event => setReschedule(current => ({ ...current, time: event.target.value }))}>
              {timeSlots.map(slot => <option key={slot}>{slot}</option>)}
            </select></label>
            {!doctors.length && <p className="empty-state">No active doctors are available for rescheduling.</p>}
            <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setReschedule(null)}>Keep current booking</button><button className="primary-button" disabled={savingId === reschedule.appointment.id || !doctors.length}>{savingId === reschedule.appointment.id ? 'Saving…' : 'Save new time'}</button></div>
          </form>
        </Modal>
      )}
    </div>
  )
}

function ClinicAdminDashboard({ supabase }) {
  const [users, setUsers] = useState([])
  const [page, setPage] = useState(1)
  const [nextPage, setNextPage] = useState(null)
  const [loading, setLoading] = useState(true)
  const [savingId, setSavingId] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const loadUsers = useCallback(async (requestedPage = 1) => {
    setLoading(true)
    setError('')
    const { data, error: invokeError } = await supabase.functions.invoke('manage-staff', {
      body: { action: 'list_users', page: requestedPage, per_page: 50 },
    })
    if (invokeError) {
      setError(await functionErrorMessage(invokeError))
      setLoading(false)
      return
    }
    setUsers(data?.users || [])
    setPage(requestedPage)
    setNextPage(data?.next_page || null)
    setLoading(false)
  }, [supabase])

  useEffect(() => {
    const timeout = window.setTimeout(() => loadUsers(), 0)
    return () => window.clearTimeout(timeout)
  }, [loadUsers])

  async function createStaff(event) {
    event.preventDefault()
    const formElement = event.currentTarget
    const form = new FormData(formElement)
    setError('')
    setNotice('')
    const { data, error: invokeError } = await supabase.functions.invoke('manage-staff', {
      body: {
        action: 'create_user',
        email: String(form.get('email') || '').trim(),
        first_name: String(form.get('first_name') || '').trim(),
        last_name: String(form.get('last_name') || '').trim(),
        phone: String(form.get('phone') || '').trim(),
        role: String(form.get('role') || ''),
        specialization: String(form.get('specialization') || '').trim(),
      },
    })
    if (invokeError) {
      setError(await functionErrorMessage(invokeError))
      return
    }
    formElement.reset()
    setNotice(`Invitation sent to ${data?.email || 'the new user'}. They must accept it before signing in.`)
    await loadUsers(page)
  }

  async function assignRole(event, user) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setSavingId(user.id)
    setError('')
    setNotice('')
    const { error: invokeError } = await supabase.functions.invoke('manage-staff', {
      body: {
        action: 'assign_role',
        user_id: user.id,
        role: String(form.get('role') || ''),
        first_name: String(form.get('first_name') || '').trim(),
        last_name: String(form.get('last_name') || '').trim(),
        phone: String(form.get('phone') || '').trim(),
        specialization: String(form.get('specialization') || '').trim(),
      },
    })
    if (invokeError) setError(await functionErrorMessage(invokeError))
    else {
      setNotice(`Role updated for ${user.email}.`)
      await loadUsers(page)
    }
    setSavingId('')
  }

  return (
    <div className="content">
      <div className="page-heading"><div><p className="eyebrow">Clinic administration</p><h1>Staff & access</h1></div></div>
      {error && <p className="inline-error" role="alert">{error}</p>}
      {notice && <p className="auth-message success" role="status">{notice}</p>}

      <section className="card staff-create-card">
        <div className="card-header"><div><h2>Invite a clinic user</h2><p>Users receive a Supabase email invitation to set their password</p></div></div>
        <form className="staff-create-form" onSubmit={createStaff}>
          <label>First name<input name="first_name" autoComplete="given-name" required /></label>
          <label>Last name<input name="last_name" autoComplete="family-name" required /></label>
          <label>Email<input name="email" type="email" autoComplete="email" required /></label>
          <label>Phone<input name="phone" type="tel" autoComplete="tel" /></label>
          <label>Role<select name="role" defaultValue="receptionist">
            <option value="patient">Patient</option><option value="doctor">Doctor</option>
            <option value="receptionist">Receptionist</option><option value="clinic_admin">Clinic admin</option>
          </select></label>
          <label>Specialization<input name="specialization" placeholder="Required for doctors" /></label>
          <button className="primary-button"><Plus size={16} /> Send invitation</button>
        </form>
      </section>

      <section className="card staff-table-card">
        <div className="card-header"><div><h2>Clinic accounts</h2><p>Accounts come from Supabase Auth; users without a profile appear as unassigned.</p></div>
          <div className="staff-pagination">
            <span>Page {page}</span>
            <button className="receipt-button" aria-label="Refresh clinic accounts" title="Refresh clinic accounts" disabled={loading} onClick={() => loadUsers(page)}><RefreshCw size={15} className={loading ? 'spinning' : ''} /></button>
            <button className="receipt-button" aria-label="Previous page" disabled={loading || page <= 1} onClick={() => loadUsers(page - 1)}><ChevronLeft size={16} /></button>
            <button className="receipt-button" aria-label="Next page" disabled={loading || !nextPage} onClick={() => loadUsers(nextPage)}><ChevronRight size={16} /></button>
          </div>
        </div>
        {loading && <p className="empty-state">Loading clinic accounts…</p>}
        {!loading && !users.length && <p className="empty-state">No accounts found.</p>}
        {!loading && users.map(user => (
          <div className="staff-row" key={user.id}>
            <div className="staff-identity">
              <div className="patient-avatar">{`${user.first_name?.[0] || user.email?.[0] || '?'}${user.last_name?.[0] || ''}`.toUpperCase()}</div>
              <div><strong>{[user.first_name, user.last_name].filter(Boolean).join(' ') || user.email}</strong><small>{user.email} · joined {formatDate(user.created_at)}</small></div>
            </div>
            <form className="staff-role-form" onSubmit={event => assignRole(event, user)}>
              <label>Role<select name="role" defaultValue={user.role === 'unassigned' ? 'patient' : user.role}>
                <option value="patient">Patient</option><option value="doctor">Doctor</option>
                <option value="receptionist">Receptionist</option><option value="clinic_admin">Clinic admin</option>
              </select></label>
              <label>First name<input name="first_name" defaultValue={user.first_name} /></label>
              <label>Last name<input name="last_name" defaultValue={user.last_name} /></label>
              <label>Phone<input name="phone" type="tel" /></label>
              <label>Doctor specialization<input name="specialization" defaultValue={user.specialization} placeholder="Required for doctors" /></label>
              <button className="secondary-button" disabled={savingId === user.id}>{savingId === user.id ? 'Saving…' : 'Save role'}</button>
            </form>
            {user.role === 'doctor' && user.is_active === false && <small className="staff-inactive">Doctor account inactive</small>}
          </div>
        ))}
      </section>
    </div>
  )
}

function PatientBooking({ supabase, patient }) {
  const [clinic, setClinic] = useState(clinics[0].name)
  const [department, setDepartment] = useState('General Medicine')
  const [doctorId, setDoctorId] = useState('')
  const [date, setDate] = useState(nigeriaDate())
  const [slot, setSlot] = useState(timeSlots[2])
  const [doctors, setDoctors] = useState([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [booked, setBooked] = useState(null)

  useEffect(() => {
    let active = true
    supabase.from('doctors')
      .select('id, first_name, last_name, specialization, is_active')
      .eq('is_active', true)
      .order('first_name')
      .then(({ data, error: doctorError }) => {
        if (!active) return
        if (doctorError) setError(doctorError.message)
        else {
          setDoctors(data || [])
          if (data?.length) {
            setDoctorId(String(data[0].id))
            setDepartment(data[0].specialization || 'General Medicine')
          }
        }
        setLoading(false)
      })
    return () => { active = false }
  }, [supabase])

  const selectedDoctor = doctors.find(doctor => String(doctor.id) === doctorId)

  async function createAppointment(event) {
    event.preventDefault()
    if (!selectedDoctor) return
    setSaving(true)
    setError('')
    const { data: appointment, error: appointmentError } = await supabase.from('appointments')
      .insert({
        patient_id: patient.id,
        doctor_id: selectedDoctor.id,
        starts_at: toNigeriaTimestamp(date, slot),
        status: 'scheduled',
        clinic_name: clinic,
        department,
        fee_amount: consultationFee,
      })
      .select('id, token, starts_at, doctor_id')
      .single()

    if (appointmentError) {
      setError(appointmentError.message)
      setSaving(false)
      return
    }

    const { error: paymentError } = await supabase.from('payments').insert({
      appointment_id: appointment.id,
      patient_id: patient.id,
      amount: consultationFee,
      currency: 'NGN',
      method: 'pay_at_clinic',
      status: 'pending',
    })
    if (paymentError) {
      const { error: cancelError } = await supabase.from('appointments')
        .update({ status: 'cancelled' }).eq('id', appointment.id)
      setError(cancelError
        ? `Appointment ${appointment.token} was saved, but payment setup failed and it could not be cancelled: ${paymentError.message}; ${cancelError.message}`
        : `Payment setup failed, so appointment ${appointment.token} was cancelled: ${paymentError.message}`)
      setSaving(false)
      return
    }

    setBooked(appointment)
    setSaving(false)
  }

  if (booked) {
    return (
      <div className="content success-page">
        <div className="success-card">
          <div className="success-icon"><Check size={32} /></div>
          <p className="eyebrow">Booking confirmed</p>
          <h1>Your appointment is booked</h1>
          <p className="success-copy">Your booking and pay-at-clinic balance are saved. Please arrive 15 minutes before your appointment.</p>
          <div className="ticket">
            <div><small>Appointment token</small><strong>{booked.token}</strong></div>
            <div><small>Date & time</small><strong>{formatDate(booked.starts_at)} · {formatTime(booked.starts_at)}</strong></div>
            <div><small>Doctor</small><strong>{selectedDoctor ? `Dr. ${displayName(selectedDoctor)}` : 'Clinic doctor'}</strong></div>
          </div>
          <button className="primary-button" onClick={() => setBooked(null)}>Book another appointment</button>
        </div>
      </div>
    )
  }

  return (
    <div className="content booking-page">
      <div className="page-heading"><div><p className="eyebrow">Patient booking</p><h1>Book an appointment</h1></div></div>
      {error && <p className="inline-error" role="alert">{error}</p>}
      <form className="booking-grid" onSubmit={createAppointment}>
        <div className="booking-form card">
          <div className="form-section"><span className="step">1</span><div><h3>Choose a clinic</h3><p>Select the location you prefer</p></div></div>
          <div className="clinic-options">
            {clinics.map(item => (
              <button type="button" className={clinic === item.name ? 'selected' : ''} key={item.name} onClick={() => setClinic(item.name)}>
                <span className="clinic-icon"><HeartPulse size={18} /></span><span><strong>{item.name}</strong><small>{item.area}</small></span>{clinic === item.name && <Check size={17} />}
              </button>
            ))}
          </div>

          <div className="form-section"><span className="step">2</span><div><h3>Department & doctor</h3><p>Choose an active clinic doctor</p></div></div>
          <div className="field-row">
            <label>Department<select value={department} onChange={event => setDepartment(event.target.value)}><option>General Medicine</option><option>Cardiology</option><option>Paediatrics</option><option>Dermatology</option></select></label>
            <label>Doctor<select value={doctorId} onChange={event => {
              const nextDoctor = doctors.find(item => String(item.id) === event.target.value)
              setDoctorId(event.target.value)
              if (nextDoctor?.specialization) setDepartment(nextDoctor.specialization)
            }} required disabled={loading || !doctors.length}>
              {doctors.map(doctor => <option value={doctor.id} key={doctor.id}>{`Dr. ${displayName(doctor)}${doctor.specialization ? ` · ${doctor.specialization}` : ''}`}</option>)}
            </select></label>
          </div>
          {!loading && !doctors.length && <p className="empty-state">No active doctors are available yet. Please contact the clinic.</p>}

          <div className="form-section"><span className="step">3</span><div><h3>Date & time</h3><p>Select your preferred slot</p></div></div>
          <label className="date-input-label">Appointment date<input type="date" min={nigeriaDate()} value={date} onChange={event => setDate(event.target.value)} required /></label>
          <div className="slots">
            {timeSlots.map(time => <button type="button" key={time} className={slot === time ? 'selected' : ''} onClick={() => setSlot(time)}>{time}</button>)}
          </div>
        </div>

        <aside className="booking-summary card">
          <h2>Booking summary</h2>
          <div className="summary-doctor"><div className="doctor-avatar">{selectedDoctor ? selectedDoctor.first_name.slice(0, 1) + selectedDoctor.last_name.slice(0, 1) : 'CF'}</div><div><strong>{selectedDoctor ? `Dr. ${displayName(selectedDoctor)}` : 'Choose a doctor'}</strong><small>{selectedDoctor?.specialization || department}</small></div></div>
          <dl>
            <div><dt>Clinic</dt><dd>{clinic}</dd></div>
            <div><dt>Date</dt><dd>{date ? formatDate(`${date}T12:00:00+01:00`) : 'Choose a date'}</dd></div>
            <div><dt>Time</dt><dd>{slot}</dd></div>
            <div><dt>Department</dt><dd>{department}</dd></div>
          </dl>
          <div className="summary-total"><span>Consultation fee</span><strong>{formatNaira(consultationFee)}</strong></div>
          <button className="primary-button full" disabled={saving || loading || !selectedDoctor}>{saving ? 'Saving booking…' : 'Confirm · pay at clinic'}</button>
          <p className="payment-note">Paystack checkout is not enabled yet. No online payment will be attempted.</p>
        </aside>
      </form>
    </div>
  )
}

function DoctorDashboard({ supabase, name }) {
  const [appointments, setAppointments] = useState([])
  const [selectedId, setSelectedId] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [consultationOpen, setConsultationOpen] = useState(false)
  const [saving, setSaving] = useState(false)

  const refresh = useCallback(async () => {
    const { data, error: queryError } = await supabase.from('appointments')
      .select('id, token, starts_at, status, diagnosis, prescription, follow_up_at, patients(first_name,last_name)')
      .order('starts_at', { ascending: true })
      .limit(50)
    if (queryError) throw queryError
    setAppointments(data || [])
    setSelectedId(current => current || data?.[0]?.id || null)
    setError('')
  }, [supabase])

  useEffect(() => {
    let active = true
    async function load() {
      try {
        await refresh()
      } catch (queryError) {
        if (active) setError(queryError.message)
      } finally {
        if (active) setLoading(false)
      }
    }
    load()
    return () => { active = false }
  }, [refresh])

  const selected = appointments.find(appointment => appointment.id === selectedId)

  async function saveConsultation(event) {
    event.preventDefault()
    if (!selected) return
    const form = new FormData(event.currentTarget)
    setSaving(true)
    setError('')
    const followUpDate = String(form.get('follow_up_at') || '')
    const { error: saveError } = await supabase.rpc('save_consultation', {
      target_appointment_id: selected.id,
      diagnosis_text: String(form.get('diagnosis') || '').trim(),
      prescription_text: String(form.get('prescription') || '').trim(),
      follow_up_timestamp: followUpDate ? new Date(`${followUpDate}T09:00:00+01:00`).toISOString() : null,
    })
    if (saveError) {
      setError(saveError.message)
      setSaving(false)
      return
    }
    setConsultationOpen(false)
    await refresh().catch(queryError => setError(queryError.message))
    setSaving(false)
  }

  return (
    <div className="content">
      <div className="page-heading"><div><p className="eyebrow">Doctor portal</p><h1>{name}</h1></div>{selected && <button className="primary-button" onClick={() => setConsultationOpen(true)}><FileText size={17} /> Consultation</button>}</div>
      {error && <p className="inline-error" role="alert">{error}</p>}
      <section className="doctor-grid">
        <div className="card calendar-card">
          <div className="card-header"><div><h2>Appointments</h2><p>Assigned patients from Supabase</p></div><span className="live-dot"><i /> Synced</span></div>
          {loading && <p className="empty-state">Loading your appointments…</p>}
          {!loading && appointments.length === 0 && <p className="empty-state">No appointments have been assigned to your doctor account.</p>}
          {appointments.map(appointment => {
            const patientRecord = relation(appointment, 'patients')
            return (
              <button className={`doctor-patient ${selectedId === appointment.id ? 'selected' : ''}`} key={appointment.id} onClick={() => setSelectedId(appointment.id)}>
                <span className="queue-position"><CalendarDays size={13} /></span>
                <span className="patient-avatar">{displayName(patientRecord).split(' ').map(part => part[0]).join('').slice(0, 2).toUpperCase()}</span>
                <span><strong>{displayName(patientRecord)}</strong><small>{appointment.token} · {formatDate(appointment.starts_at)} {formatTime(appointment.starts_at)}</small></span>
                <span className={`status ${appointment.status}`}>{appointment.status.replace('_', ' ')}</span>
              </button>
            )
          })}
        </div>

        <div className="card doctor-queue">
          <div className="card-header"><div><h2>Patient details</h2><p>{selected?.token || 'Select an appointment'}</p></div></div>
          {selected ? (
            <div className="patient-detail">
              <h3>{displayName(relation(selected, 'patients'))}</h3>
              <p>{formatDate(selected.starts_at)} · {formatTime(selected.starts_at)}</p>
              <div><span>Diagnosis</span><p>{selected.diagnosis || 'Not recorded'}</p></div>
              <div><span>Prescription</span><p>{selected.prescription || 'Not recorded'}</p></div>
              {selected.follow_up_at && <div><span>Follow-up</span><p>{formatDate(selected.follow_up_at)}</p></div>}
            </div>
          ) : <p className="empty-state">Your assigned appointments appear here.</p>}
        </div>
      </section>
      {consultationOpen && selected && (
        <Modal title={`Consultation · ${selected.token}`} onClose={() => setConsultationOpen(false)}>
          <form className="consultation-form" onSubmit={saveConsultation}>
            <label>Diagnosis<input name="diagnosis" placeholder="Enter diagnosis" defaultValue={selected.diagnosis || ''} required /></label>
            <label>Prescription<textarea name="prescription" placeholder="Medicine, dosage and instructions" defaultValue={selected.prescription || ''} /></label>
            <label>Follow-up date<input name="follow_up_at" type="date" min={nigeriaDate()} defaultValue={selected.follow_up_at ? nigeriaDate(new Date(selected.follow_up_at)) : ''} /></label>
            <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setConsultationOpen(false)}>Cancel</button><button className="primary-button" disabled={saving}>{saving ? 'Saving…' : 'Save consultation'}</button></div>
          </form>
        </Modal>
      )}
    </div>
  )
}

function Payments({ supabase }) {
  const [payments, setPayments] = useState([])
  const [receipt, setReceipt] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [workingId, setWorkingId] = useState(null)
  const [search, setSearch] = useState('')

  const refresh = useCallback(async () => {
    const { data, error: queryError } = await supabase.from('payments')
      .select('id, appointment_id, patient_id, amount, currency, method, status, transaction_reference, paid_at, created_at, patients(first_name,last_name), appointments(token)')
      .order('created_at', { ascending: false })
      .limit(100)
    if (queryError) throw queryError
    setPayments(data || [])
  }, [supabase])

  useEffect(() => {
    let active = true
    async function load() {
      try {
        await refresh()
      } catch (queryError) {
        if (active) setError(queryError.message)
      } finally {
        if (active) setLoading(false)
      }
    }
    load()
    return () => { active = false }
  }, [refresh])

  async function markPaid(payment) {
    setWorkingId(payment.id)
    const { error: updateError } = await supabase.from('payments')
      .update({ status: 'paid', paid_at: new Date().toISOString(), method: payment.method || 'pay_at_clinic' })
      .eq('id', payment.id)
    if (updateError) setError(updateError.message)
    else {
      setError('')
      await refresh().catch(queryError => setError(queryError.message))
    }
    setWorkingId(null)
  }

  const today = nigeriaDate()
  const todayPayments = payments.filter(payment => nigeriaDate(new Date(payment.created_at)) === today)
  const paidToday = todayPayments.filter(payment => payment.status === 'paid')
  const pendingToday = todayPayments.filter(payment => payment.status === 'pending')
  const collected = paidToday.reduce((sum, payment) => sum + Number(payment.amount), 0)
  const filtered = payments.filter(payment => {
    const patientName = displayName(relation(payment, 'patients')).toLowerCase()
    const token = (relation(payment, 'appointments')?.token || '').toLowerCase()
    const query = search.toLowerCase()
    return patientName.includes(query) || token.includes(query) || String(payment.id).includes(query)
  })

  return (
    <div className="content">
      <div className="page-heading"><div><p className="eyebrow">Billing</p><h1>Payments</h1></div></div>
      {error && <p className="inline-error" role="alert">{error}</p>}
      <section className="stats-grid">
        <Stat icon={<CircleDollarSign />} label="Collected today" value={formatNaira(collected)} detail="Payments marked paid" color="blue" />
        <Stat icon={<Check />} label="Paid" value={paidToday.length} detail="Today's receipts" color="green" />
        <Stat icon={<Clock3 />} label="Pending" value={pendingToday.length} detail="Awaiting clinic payment" color="orange" />
      </section>
      <div className="card payment-table-card">
        <div className="card-header"><div><h2>Recent payments</h2><p>Records from the clinic database</p></div><div className="search-box"><Search size={16} /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search payments" /></div></div>
        <div className="payment-table">
          <div className="payment-head"><span>Receipt</span><span>Patient</span><span>Appointment</span><span>Amount</span><span>Method</span><span>Status</span><span /></div>
          {loading && <p className="empty-state">Loading payment records…</p>}
          {!loading && !filtered.length && <p className="empty-state">No matching payment records.</p>}
          {filtered.map(payment => {
            const appointment = relation(payment, 'appointments')
            const row = {
              ...payment,
              receipt: `RCPT-${String(payment.id).padStart(4, '0')}`,
              patientName: displayName(relation(payment, 'patients')),
              token: appointment?.token || 'Clinic visit',
            }
            return (
              <div className="payment-row" key={payment.id}>
                <strong>{row.receipt}</strong><span>{row.patientName}</span><span>{row.token}</span><strong>{formatNaira(payment.amount)}</strong><span>{payment.method?.replaceAll('_', ' ') || '—'}</span><span className={`status ${payment.status}`}>{payment.status}</span>
                <div className="payment-actions">
                  {payment.status === 'pending' && <button className="receipt-button settle-button" onClick={() => markPaid(payment)} disabled={workingId === payment.id}>{workingId === payment.id ? '…' : 'Paid'}</button>}
                  <button className="receipt-button" onClick={() => setReceipt(row)} aria-label="View receipt"><ReceiptText size={16} /></button>
                </div>
              </div>
            )
          })}
        </div>
      </div>
      {receipt && (
        <Modal title="Payment receipt" onClose={() => setReceipt(null)}>
          <div className="receipt">
            <div className="receipt-brand"><span className="brand-mark"><HeartPulse size={19} /></span><strong>CareFlow Clinic</strong></div>
            <h2>Payment receipt</h2>
            <p>{receipt.receipt} · {formatDate(receipt.paid_at || receipt.created_at)}</p>
            <dl><div><dt>Patient</dt><dd>{receipt.patientName}</dd></div><div><dt>Appointment</dt><dd>{receipt.token}</dd></div><div><dt>Payment method</dt><dd>{receipt.method?.replaceAll('_', ' ') || '—'}</dd></div><div><dt>Status</dt><dd>{receipt.status}</dd></div></dl>
            <div className="receipt-total"><span>Amount</span><strong>{formatNaira(receipt.amount)}</strong></div>
            <button className="primary-button full" onClick={() => window.print()}><ReceiptText size={16} /> Print receipt</button>
          </div>
        </Modal>
      )}
    </div>
  )
}

function Stat({ icon, label, value, detail, color }) {
  return <div className="stat card"><div className={`stat-icon ${color}`}>{icon}</div><div><p>{label}</p><strong>{value}</strong><small>{detail}</small></div></div>
}

function Modal({ title, onClose, children }) {
  return <div className="modal-backdrop" role="presentation" onMouseDown={onClose}><div className="modal" role="dialog" aria-modal="true" onMouseDown={event => event.stopPropagation()}><div className="modal-header"><h2>{title}</h2><button onClick={onClose} aria-label="Close"><X size={18} /></button></div>{children}</div></div>
}

export default App
