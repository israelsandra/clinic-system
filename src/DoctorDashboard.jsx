import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  CalendarDays, Check, Clock3, FileText, Plus, RefreshCw, Stethoscope, UserRound, Users, X,
} from 'lucide-react'

const clinicLocations = ['Reddington Clinic', 'Evercare Hospital', 'Lagos Island Maternity']
const emptyMedicine = () => ({ name: '', dose: '', route: '', frequency: '', duration: '', instructions: '' })

function relation(row, key) {
  const value = row?.[key]
  return Array.isArray(value) ? value[0] : value
}

function formatDate(value, options = { dateStyle: 'medium' }) {
  return new Intl.DateTimeFormat('en-NG', { ...options, timeZone: 'Africa/Lagos' }).format(new Date(value))
}

function formatTime(value) {
  return formatDate(value, { hour: '2-digit', minute: '2-digit' })
}

function nigeriaDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

function displayName(person) {
  return [person?.first_name, person?.last_name].filter(Boolean).join(' ') || 'Patient'
}

function localDateTime(day, time) {
  return new Date(`${day}T${time}:00+01:00`)
}

export default function DoctorDashboard({ supabase, user, name: fallbackName }) {
  const [doctor, setDoctor] = useState(null)
  const [appointments, setAppointments] = useState([])
  const [followUps, setFollowUps] = useState([])
  const [queue, setQueue] = useState([])
  const [slots, setSlots] = useState([])
  const [page, setPage] = useState('overview')
  const [calendarDate, setCalendarDate] = useState(nigeriaDate())
  const [selectedId, setSelectedId] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [consultationOpen, setConsultationOpen] = useState(false)
  const [selectedQueueId, setSelectedQueueId] = useState(null)
  const [medicines, setMedicines] = useState([emptyMedicine()])
  const [availabilityDate, setAvailabilityDate] = useState(nigeriaDate())
  const [availabilityStart, setAvailabilityStart] = useState('09:00')
  const [availabilityEnd, setAvailabilityEnd] = useState('12:00')
  const [availabilityClinic, setAvailabilityClinic] = useState(clinicLocations[0])

  const refresh = useCallback(async () => {
    setError('')
    const { data: profileRows, error: doctorError } = await supabase.rpc('get_own_doctor_profile')
    if (doctorError) throw doctorError
    const doctorRecord = profileRows?.[0] || null
    if (!doctorRecord) throw new Error('Your doctor profile was not found. Ask the clinic administrator to check your doctor role.')

    const todayStart = new Date(`${nigeriaDate()}T00:00:00+01:00`).toISOString()
    const [appointmentsResult, queueResult, slotsResult, followUpsResult, queueFollowUpsResult] = await Promise.all([
      supabase.from('appointments')
        .select('id, token, starts_at, ends_at, status, clinic_name, department, diagnosis, prescription, prescription_items, follow_up_at, patients(id, first_name, last_name, phone, email)')
        .eq('doctor_id', doctorRecord.id)
        .gte('starts_at', todayStart)
        .order('starts_at')
        .limit(100),
      supabase.from('queue')
        .select('id, appointment_id, queue_number, entry_type, status, priority, checked_in_at, called_at, diagnosis, prescription_items, follow_up_at, patients(id, first_name, last_name, phone), appointments(id, token, status, starts_at)')
        .eq('doctor_id', doctorRecord.id)
        .eq('service_date', nigeriaDate())
        .in('status', ['waiting', 'called', 'in_service', 'completed'])
        .order('priority', { ascending: false })
        .order('checked_in_at'),
      supabase.from('doctor_availability_slots')
        .select('id, starts_at, ends_at, clinic_name')
        .eq('doctor_id', doctorRecord.id)
        .gte('starts_at', new Date().toISOString())
        .order('starts_at')
        .limit(100),
      supabase.from('appointments')
        .select('id, token, starts_at, follow_up_at, status, patients(first_name,last_name)')
        .eq('doctor_id', doctorRecord.id)
        .gte('follow_up_at', new Date().toISOString())
        .not('status', 'in', '(cancelled,no_show)')
        .order('follow_up_at')
        .limit(50),
      supabase.from('queue')
        .select('id, queue_number, checked_in_at, follow_up_at, patients(first_name,last_name)')
        .eq('doctor_id', doctorRecord.id)
        .gte('follow_up_at', new Date().toISOString())
        .order('follow_up_at')
        .limit(50),
    ])
    const queryError = appointmentsResult.error || queueResult.error || slotsResult.error
      || followUpsResult.error || queueFollowUpsResult.error
    if (queryError) throw queryError

    setDoctor(doctorRecord)
    setAppointments(appointmentsResult.data || [])
    setQueue(queueResult.data || [])
    setSlots(slotsResult.data || [])
    setFollowUps([
      ...(followUpsResult.data || []),
      ...(queueFollowUpsResult.data || []).map(item => ({
        ...item,
        token: `Queue ${item.queue_number}`,
        starts_at: item.checked_in_at,
      })),
    ].sort((first, second) => new Date(first.follow_up_at) - new Date(second.follow_up_at)))
    setSelectedId(current => current || appointmentsResult.data?.[0]?.id || null)
  }, [supabase])

  useEffect(() => {
    let active = true
    async function load() {
      try {
        await refresh()
      } catch (loadError) {
        if (active) setError(loadError.message || 'Could not load your doctor dashboard.')
      } finally {
        if (active) setLoading(false)
      }
    }
    load()
    return () => { active = false }
  }, [refresh])

  useEffect(() => {
    const timer = window.setInterval(() => {
      refresh().catch(loadError => setError(loadError.message || 'Could not refresh the doctor dashboard.'))
    }, 20000)
    return () => window.clearInterval(timer)
  }, [refresh])

  const selected = appointments.find(appointment => appointment.id === selectedId)
  const selectedQueueItem = queue.find(item => item.id === selectedQueueId)
  const todayAppointments = useMemo(() => {
    const today = nigeriaDate()
    return appointments.filter(appointment => nigeriaDate(new Date(appointment.starts_at)) === today)
  }, [appointments])
  const calendarAppointments = useMemo(
    () => appointments.filter(appointment => nigeriaDate(new Date(appointment.starts_at)) === calendarDate),
    [appointments, calendarDate],
  )
  const waitingQueue = queue.filter(item => item.status === 'waiting')
  const inService = queue.filter(item => item.status === 'in_service')
  const completedToday = todayAppointments.filter(item => ['completed', 'discharged'].includes(item.status))
  const doctorName = doctor ? displayName(doctor) : fallbackName

  async function runAction(action, successMessage) {
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const { error: actionError } = await action()
      if (actionError) throw actionError
      setNotice(successMessage)
      await refresh()
    } catch (actionError) {
      setError(actionError.message || 'The requested action could not be completed.')
    } finally {
      setSaving(false)
    }
  }

  async function updateVisit(appointment, status) {
    const labels = {
      cancelled: 'Appointment cancelled.',
      no_show: 'Patient marked as no-show.',
      in_progress: 'Consultation started.',
      discharged: 'Patient discharged.',
    }
    await runAction(
      () => supabase.rpc('doctor_update_visit_status', {
        target_appointment_id: appointment.id,
        next_status: status,
      }),
      labels[status],
    )
  }

  async function updateQueueItem(item, status) {
    await runAction(
      () => status === 'called'
        ? supabase.rpc('doctor_call_queue', { target_queue_id: item.id })
        : supabase.rpc('doctor_update_queue_status', {
          target_queue_id: item.id,
          next_status: status,
        }),
      status === 'called' ? 'Patient called.' : status === 'in_service' ? 'Patient consultation started.' : 'Queue visit completed.',
    )
  }

  function openConsultation(appointment) {
    const existing = Array.isArray(appointment.prescription_items) ? appointment.prescription_items : []
    setMedicines(existing.length ? existing.map(item => ({
      name: item.name || '',
      dose: item.dose || '',
      route: item.route || '',
      frequency: item.frequency || '',
      duration: item.duration || '',
      instructions: item.instructions || '',
    })) : [emptyMedicine()])
    setSelectedQueueId(null)
    setSelectedId(appointment.id)
    setConsultationOpen(true)
  }

  function openQueueConsultation(item) {
    const existing = Array.isArray(item.prescription_items) ? item.prescription_items : []
    setMedicines(existing.length ? existing.map(medicine => ({
      name: medicine.name || '',
      dose: medicine.dose || '',
      route: medicine.route || '',
      frequency: medicine.frequency || '',
      duration: medicine.duration || '',
      instructions: medicine.instructions || '',
    })) : [emptyMedicine()])
    setSelectedQueueId(item.id)
    setConsultationOpen(true)
  }

  async function saveConsultation(event) {
    event.preventDefault()
    if (!selected && !selectedQueueItem) return
    const form = new FormData(event.currentTarget)
    const followUpDate = String(form.get('follow_up_at') || '')
    const prescriptionItems = medicines
      .filter(item => item.name.trim())
      .map(item => Object.fromEntries(Object.entries(item).map(([key, value]) => [key, value.trim()])))
    if (prescriptionItems.some(item => !item.dose || !item.route || !item.frequency || !item.duration)) {
      setError('Complete the dose, route, frequency, and duration for each medicine.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const diagnosis = String(form.get('diagnosis') || '').trim()
      if (selectedQueueItem) {
        const { error: saveError } = await supabase.rpc('save_queue_consultation', {
          target_queue_id: selectedQueueItem.id,
          diagnosis_text: diagnosis,
          prescription_items_json: prescriptionItems,
          follow_up_timestamp: followUpDate ? localDateTime(followUpDate, '09:00').toISOString() : null,
        })
        if (saveError) throw saveError
      } else {
        const { error: saveError } = await supabase.rpc('save_consultation', {
          target_appointment_id: selected.id,
          diagnosis_text: diagnosis,
          prescription_text: '',
          follow_up_timestamp: followUpDate ? localDateTime(followUpDate, '09:00').toISOString() : null,
          prescription_items_json: prescriptionItems,
        })
        if (saveError) throw saveError
      }
      setConsultationOpen(false)
      setNotice('Consultation saved and patient checked out.')
      setSelectedQueueId(null)
      await refresh()
    } catch (saveError) {
      setError(saveError.message || 'Could not save this consultation.')
    } finally {
      setSaving(false)
    }
  }

  async function saveProfile(event) {
    event.preventDefault()
    if (!doctor) return
    const form = new FormData(event.currentTarget)
    await runAction(async () => {
      const { error: updateError } = await supabase.rpc('update_own_doctor_profile', {
        phone_input: String(form.get('phone') || '').trim() || null,
        bio_input: String(form.get('bio') || '').trim() || null,
      })
      return { error: updateError }
    }, 'Profile updated.')
  }

  async function publishAvailability(event) {
    event.preventDefault()
    if (!doctor) return
    const start = localDateTime(availabilityDate, availabilityStart)
    const end = localDateTime(availabilityDate, availabilityEnd)
    if (end <= start) {
      setError('Choose an end time after the start time.')
      return
    }
    if (start <= new Date()) {
      setError('Availability must be in the future.')
      return
    }
    if ((start.getMinutes() % 30) !== 0 || (end.getMinutes() % 30) !== 0) {
      setError('Availability times must be on 30-minute boundaries.')
      return
    }

    const slotsToInsert = []
    for (let cursor = start; cursor.getTime() + 30 * 60000 <= end.getTime(); cursor = new Date(cursor.getTime() + 30 * 60000)) {
      slotsToInsert.push({
        doctor_id: doctor.id,
        starts_at: cursor.toISOString(),
        ends_at: new Date(cursor.getTime() + 30 * 60000).toISOString(),
        clinic_name: availabilityClinic,
      })
    }
    if (!slotsToInsert.length) {
      setError('The selected time range must contain at least one 30-minute slot.')
      return
    }

    await runAction(
      () => supabase.from('doctor_availability_slots').insert(slotsToInsert),
      `${slotsToInsert.length} appointment slot${slotsToInsert.length === 1 ? '' : 's'} published.`,
    )
  }

  async function removeAvailability(slot) {
    await runAction(
      () => supabase.from('doctor_availability_slots').delete().eq('id', slot.id),
      'Availability removed.',
    )
  }

  if (loading) return <div className="content"><p className="empty-state">Loading your doctor dashboard…</p></div>
  if (!doctor) return <div className="content"><p className="inline-error" role="alert">{error || 'Doctor profile could not be loaded.'}</p></div>

  return (
    <div className="content doctor-dashboard">
      <div className="page-heading doctor-heading">
        <div><p className="eyebrow">Doctor workspace</p><h1>Dr. {doctorName}</h1><p className="doctor-specialization">{doctor.specialization || 'Clinic doctor'}</p></div>
        <button className="secondary-button" disabled={saving} onClick={() => runAction(() => refresh(), 'Dashboard refreshed.')}><RefreshCw size={15} /> Refresh</button>
      </div>
      {error && <p className="inline-error" role="alert">{error}</p>}
      {notice && <p className="auth-message success doctor-notice" role="status">{notice}</p>}
      <nav className="doctor-tabs" aria-label="Doctor workspace">
        <button className={page === 'overview' ? 'active' : ''} onClick={() => setPage('overview')}><Stethoscope size={16} /> Overview</button>
        <button className={page === 'appointments' ? 'active' : ''} onClick={() => setPage('appointments')}><CalendarDays size={16} /> Appointments & queue</button>
        <button className={page === 'availability' ? 'active' : ''} onClick={() => setPage('availability')}><Clock3 size={16} /> Availability</button>
        <button className={page === 'profile' ? 'active' : ''} onClick={() => setPage('profile')}><UserRound size={16} /> Profile</button>
      </nav>

      {page === 'overview' && (
        <>
          <section className="doctor-metrics">
            <DoctorMetric icon={<CalendarDays />} label="Today's appointments" value={todayAppointments.length} />
            <DoctorMetric icon={<Users />} label="Waiting in queue" value={waitingQueue.length} />
            <DoctorMetric icon={<Clock3 />} label="In consultation" value={inService.length} />
            <DoctorMetric icon={<Check />} label="Completed today" value={completedToday.length} />
            <DoctorMetric icon={<RefreshCw />} label="Upcoming follow-ups" value={followUps.length} />
          </section>
          <div className="doctor-workspace-grid">
            <section className="card doctor-section">
              <div className="card-header"><div><h2>Today's calendar</h2><p>{formatDate(new Date(), { weekday: 'long', day: 'numeric', month: 'long' })}</p></div></div>
              <DoctorAppointmentList appointments={todayAppointments} selectedId={selectedId} onSelect={setSelectedId} />
            </section>
            <DoctorQueue queue={queue} saving={saving} onAction={updateQueueItem} onConsultation={openQueueConsultation} />
          </div>
          <DoctorPatientDetails
            appointment={selected}
            onStart={() => updateVisit(selected, 'in_progress')}
            onCancel={() => updateVisit(selected, 'cancelled')}
            onNoShow={() => updateVisit(selected, 'no_show')}
            onDischarge={() => updateVisit(selected, 'discharged')}
            onConsultation={() => openConsultation(selected)}
          />
          <DoctorFollowUps followUps={followUps} />
        </>
      )}

      {page === 'appointments' && (
        <div className="doctor-workspace-grid">
          <section className="card doctor-section">
            <div className="card-header doctor-calendar-header">
              <div><h2>Doctor calendar</h2><p>Appointments assigned to your doctor account</p></div>
              <label>View date<input type="date" min={nigeriaDate()} value={calendarDate} onChange={event => setCalendarDate(event.target.value)} /></label>
            </div>
            <DoctorAppointmentList appointments={calendarAppointments} selectedId={selectedId} onSelect={setSelectedId} />
            <DoctorPatientDetails
              appointment={selected}
              onStart={() => updateVisit(selected, 'in_progress')}
              onCancel={() => updateVisit(selected, 'cancelled')}
              onNoShow={() => updateVisit(selected, 'no_show')}
              onDischarge={() => updateVisit(selected, 'discharged')}
              onConsultation={() => openConsultation(selected)}
            />
          </section>
          <DoctorQueue queue={queue} saving={saving} onAction={updateQueueItem} onConsultation={openQueueConsultation} />
        </div>
      )}

      {page === 'availability' && (
        <section className="card doctor-section">
          <div className="card-header"><div><h2>Publish appointment availability</h2><p>Each time range is divided into bookable 30-minute appointments.</p></div></div>
          <form className="doctor-availability-form" onSubmit={publishAvailability}>
            <label>Date<input type="date" min={nigeriaDate()} value={availabilityDate} onChange={event => setAvailabilityDate(event.target.value)} required /></label>
            <label>Clinic<select value={availabilityClinic} onChange={event => setAvailabilityClinic(event.target.value)}>{clinicLocations.map(location => <option key={location}>{location}</option>)}</select></label>
            <label>Start time<input type="time" step="1800" value={availabilityStart} onChange={event => setAvailabilityStart(event.target.value)} required /></label>
            <label>End time<input type="time" step="1800" value={availabilityEnd} onChange={event => setAvailabilityEnd(event.target.value)} required /></label>
            <button className="primary-button" disabled={saving}><Plus size={16} /> Publish slots</button>
          </form>
          <div className="doctor-slot-list">
            <div className="doctor-list-heading"><h3>Upcoming availability</h3><span>{slots.length} slots</span></div>
            {!slots.length && <p className="empty-state">You haven’t published any future appointment times.</p>}
            {slots.map(slot => (
              <div className="doctor-slot-row" key={slot.id}>
                <CalendarDays size={17} />
                <div><strong>{formatDate(slot.starts_at)} · {formatTime(slot.starts_at)}</strong><small>{slot.clinic_name}</small></div>
                <button className="secondary-button" disabled={saving} onClick={() => removeAvailability(slot)}>Remove</button>
              </div>
            ))}
          </div>
        </section>
      )}

      {page === 'profile' && (
        <section className="card doctor-profile-card">
          <div className="doctor-profile-heading">
            <div className="doctor-profile-avatar">{doctor.first_name?.[0]}{doctor.last_name?.[0]}</div>
            <div><p className="eyebrow">Doctor profile</p><h2>Dr. {doctorName}</h2><span>{doctor.specialization || 'Clinic doctor'}</span></div>
          </div>
          <dl className="doctor-profile-details">
            <div><dt>Full name</dt><dd>Dr. {doctorName}</dd></div>
            <div><dt>Email</dt><dd>{doctor.email || user.email}</dd></div>
            <div><dt>Specialization</dt><dd>{doctor.specialization || 'Not set by clinic administrator'}</dd></div>
            <div><dt>Clinic locations</dt><dd>Choose a clinic when publishing availability.</dd></div>
          </dl>
          <form className="doctor-profile-form" onSubmit={saveProfile}>
            <label>Phone number<input name="phone" type="tel" defaultValue={doctor.phone || ''} /></label>
            <label>Professional biography<textarea name="bio" defaultValue={doctor.bio || ''} rows="4" placeholder="Add a short professional introduction" /></label>
            <button className="primary-button" disabled={saving}>Save profile</button>
          </form>
        </section>
      )}

      {consultationOpen && (selected || selectedQueueItem) && (
        <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setConsultationOpen(false) }}>
          <section className="modal doctor-consultation-modal" role="dialog" aria-modal="true" aria-labelledby="doctor-consultation-title">
            <div className="modal-header"><h2 id="doctor-consultation-title">Consultation · {selected?.token || `Queue ${selectedQueueItem?.queue_number}`}</h2><button onClick={() => setConsultationOpen(false)} aria-label="Close"><X size={18} /></button></div>
            <form className="consultation-form doctor-consultation-form" onSubmit={saveConsultation}>
              <label>Diagnosis<input name="diagnosis" placeholder="Enter diagnosis" defaultValue={selected?.diagnosis || selectedQueueItem?.diagnosis || ''} required /></label>
              <div className="doctor-medicine-heading"><h3>Medication prescriptions</h3><button type="button" className="secondary-button" onClick={() => setMedicines(current => [...current, emptyMedicine()])}><Plus size={14} /> Add medicine</button></div>
              {medicines.map((medicine, index) => (
                <fieldset className="doctor-medicine" key={index}>
                  <legend>Medicine {index + 1}</legend>
                  <button type="button" className="doctor-remove-medicine" aria-label={`Remove medicine ${index + 1}`} onClick={() => setMedicines(current => current.filter((_, itemIndex) => itemIndex !== index))}><X size={15} /></button>
                  {[
                    ['name', 'Medicine name', true],
                    ['dose', 'Dose', true],
                    ['route', 'Route', true],
                    ['frequency', 'Frequency', true],
                    ['duration', 'Duration', true],
                    ['instructions', 'Instructions', false],
                  ].map(([field, label, required]) => (
                    <label key={field}>{label}<input value={medicine[field]} required={required} onChange={event => setMedicines(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, [field]: event.target.value } : item))} /></label>
                  ))}
                </fieldset>
              ))}
              <label>Follow-up date<input name="follow_up_at" type="date" min={nigeriaDate()} defaultValue={(selected?.follow_up_at || selectedQueueItem?.follow_up_at) ? nigeriaDate(new Date(selected?.follow_up_at || selectedQueueItem.follow_up_at)) : ''} /></label>
              <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setConsultationOpen(false)}>Cancel</button><button className="primary-button" disabled={saving}>{saving ? 'Saving…' : 'Save & check out patient'}</button></div>
            </form>
          </section>
        </div>
      )}
    </div>
  )
}

function DoctorMetric({ icon, label, value }) {
  return <article className="card doctor-metric"><span className="doctor-metric-icon">{icon}</span><div><small>{label}</small><strong>{value}</strong></div></article>
}

function DoctorAppointmentList({ appointments, selectedId, onSelect }) {
  if (!appointments.length) return <p className="empty-state">No appointments are scheduled in this view.</p>
  return (
    <div className="doctor-appointment-list">
      {appointments.map(appointment => (
        <button className={`doctor-appointment-row ${selectedId === appointment.id ? 'selected' : ''}`} key={appointment.id} onClick={() => onSelect(appointment.id)}>
          <span className="doctor-appointment-time">{formatTime(appointment.starts_at)}</span>
          <span className="patient-avatar">{displayName(relation(appointment, 'patients')).split(' ').map(part => part[0]).join('').slice(0, 2).toUpperCase()}</span>
          <span className="doctor-appointment-person"><strong>{displayName(relation(appointment, 'patients'))}</strong><small>{appointment.token} · {appointment.clinic_name}</small></span>
          <span className={`status ${appointment.status}`}>{appointment.status.replace('_', ' ')}</span>
        </button>
      ))}
    </div>
  )
}

function DoctorPatientDetails({ appointment, onStart, onCancel, onNoShow, onDischarge, onConsultation }) {
  if (!appointment) return null
  const patient = relation(appointment, 'patients')
  const canStart = appointment.status === 'checked_in'
    || (['scheduled', 'confirmed'].includes(appointment.status)
      && new Date(appointment.starts_at) <= new Date())
  return (
    <article className="card doctor-patient-details">
      <div className="card-header"><div><h2>Patient & visit details</h2><p>{appointment.token} · {formatDate(appointment.starts_at)} at {formatTime(appointment.starts_at)}</p></div><span className={`status ${appointment.status}`}>{appointment.status.replace('_', ' ')}</span></div>
      <div className="doctor-patient-detail-grid">
        <div><span>Patient</span><strong>{displayName(patient)}</strong></div>
        <div><span>Phone</span><strong>{patient?.phone || 'Not provided'}</strong></div>
        <div><span>Clinic</span><strong>{appointment.clinic_name}</strong></div>
        <div><span>Department</span><strong>{appointment.department || 'Not specified'}</strong></div>
        {appointment.diagnosis && <div className="doctor-detail-wide"><span>Diagnosis</span><strong>{appointment.diagnosis}</strong></div>}
        {appointment.prescription_items?.length > 0 && <div className="doctor-detail-wide"><span>Prescription</span>{appointment.prescription_items.map((medicine, index) => <p key={`${medicine.name}-${index}`}><strong>{medicine.name}</strong> · {medicine.dose} · {medicine.route} · {medicine.frequency} · {medicine.duration}{medicine.instructions ? ` · ${medicine.instructions}` : ''}</p>)}</div>}
        {!appointment.prescription_items?.length && appointment.prescription && <div className="doctor-detail-wide"><span>Previous prescription</span><p>{appointment.prescription}</p></div>}
        {appointment.follow_up_at && <div className="doctor-detail-wide"><span>Follow-up</span><strong>{formatDate(appointment.follow_up_at)}</strong></div>}
      </div>
      <div className="doctor-visit-actions">
        {canStart && <button className="primary-button" onClick={onStart}>Start consultation</button>}
        {['scheduled', 'confirmed'].includes(appointment.status) && <button className="secondary-button" onClick={onCancel}>Cancel appointment</button>}
        {['scheduled', 'confirmed', 'checked_in'].includes(appointment.status) && new Date(appointment.starts_at) <= new Date() && <button className="secondary-button" onClick={onNoShow}>Mark no-show</button>}
        {appointment.status === 'in_progress' && <button className="primary-button" onClick={onConsultation}><FileText size={16} /> Record consultation</button>}
        {appointment.status === 'completed' && <button className="secondary-button" onClick={onDischarge}>Discharge patient</button>}
      </div>
    </article>
  )
}

function DoctorQueue({ queue, saving, onAction, onConsultation }) {
  return (
    <section className="card doctor-section">
      <div className="card-header"><div><h2>Clinic queue</h2><p>Patients assigned to you today</p></div><span className="live-dot"><i /> Live</span></div>
      {!queue.length && <p className="empty-state">No patients are currently waiting in your queue.</p>}
      {queue.map(item => {
        const patient = relation(item, 'patients')
        const appointment = relation(item, 'appointments')
        return (
          <div className="doctor-queue-row" key={item.id}>
            <span className="queue-position">{item.queue_number}</span>
            <div><strong>{displayName(patient)}</strong><small>{appointment?.token || item.entry_type} · {formatTime(item.checked_in_at)}</small></div>
            <span className={`status ${item.status}`}>{item.status.replace('_', ' ')}</span>
            {item.status === 'waiting' && <button className="secondary-button" disabled={saving} onClick={() => onAction(item, 'called')}>Call patient</button>}
            {item.status === 'called' && <button className="secondary-button" disabled={saving} onClick={() => onAction(item, 'in_service')}>Start visit</button>}
            {item.status === 'in_service' && !appointment && <button className="secondary-button" disabled={saving} onClick={() => onConsultation(item)}><FileText size={14} /> Document & check out</button>}
            {item.status === 'completed' && !appointment && <button className="secondary-button" disabled={saving} onClick={() => onAction(item, 'discharged')}>Discharge patient</button>}
          </div>
        )
      })}
    </section>
  )
}

function DoctorFollowUps({ followUps }) {
  return (
    <section className="card doctor-section doctor-follow-ups">
      <div className="card-header"><div><h2>Upcoming follow-ups</h2><p>Patients with a follow-up date recorded</p></div></div>
      {!followUps.length && <p className="empty-state">No upcoming follow-ups have been recorded.</p>}
      {followUps.map(appointment => (
        <div className="doctor-follow-up-row" key={appointment.id}>
          <span className="patient-avatar"><CalendarDays size={16} /></span>
          <div><strong>{displayName(relation(appointment, 'patients'))}</strong><small>{appointment.token} · visit {formatDate(appointment.starts_at)}</small></div>
          <span>{formatDate(appointment.follow_up_at)}</span>
        </div>
      ))}
    </section>
  )
}
