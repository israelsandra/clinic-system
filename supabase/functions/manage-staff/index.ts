import "@supabase/functions-js/edge-runtime.d.ts"
import { withSupabase } from "@supabase/server"

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
}

const clinicRoles = ["patient", "doctor", "receptionist", "clinic_admin"] as const
type ClinicRole = typeof clinicRoles[number]

function isClinicRole(value: unknown): value is ClinicRole {
  return typeof value === "string" && clinicRoles.some(role => role === value)
}

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  return value as Record<string, unknown>
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return Response.json(body, { status, headers: corsHeaders })
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

const authenticatedHandler = withSupabase({ auth: "user" }, async (request, ctx) => {
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405)

  const callerId = ctx.userClaims?.id
  if (typeof callerId !== "string") return jsonResponse({ error: "Authentication is required." }, 401)

  const { data: callerProfile, error: profileError } = await ctx.supabase
    .from("profiles")
    .select("role")
    .eq("user_id", callerId)
    .maybeSingle()
  if (profileError) return jsonResponse({ error: profileError.message }, 500)
  if (callerProfile?.role !== "clinic_admin") return jsonResponse({ error: "Clinic-admin access is required." }, 403)

  let input: Record<string, unknown>
  try {
    input = asObject(await request.json())
  } catch {
    return jsonResponse({ error: "Request body must be valid JSON." }, 400)
  }

  const action = text(input.action)
  const admin = ctx.supabaseAdmin

  if (action === "list_users") {
    const page = Math.max(1, Math.floor(Number(input.page) || 1))
    const perPage = Math.min(100, Math.max(1, Math.floor(Number(input.per_page) || 50)))
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage })
    if (error) return jsonResponse({ error: error.message }, 502)

    const userIds = data.users.map(user => user.id)
    if (!userIds.length) return jsonResponse({ users: [], next_page: data.nextPage })

    const [
      { data: profiles, error: profilesError },
      { data: doctors, error: doctorsError },
      { data: patients, error: patientsError },
    ] = await Promise.all([
      admin.from("profiles").select("user_id, role").in("user_id", userIds),
      admin.from("doctors").select("user_id, first_name, last_name, specialization, is_active").in("user_id", userIds),
      admin.from("patients").select("user_id, first_name, last_name").in("user_id", userIds),
    ])
    if (profilesError) return jsonResponse({ error: profilesError.message }, 502)
    if (doctorsError) return jsonResponse({ error: doctorsError.message }, 502)
    if (patientsError) return jsonResponse({ error: patientsError.message }, 502)

    const profileByUser = new Map((profiles || []).map(profile => [profile.user_id, profile]))
    const doctorByUser = new Map((doctors || []).map(doctor => [doctor.user_id, doctor]))
    const patientByUser = new Map((patients || []).map(patient => [patient.user_id, patient]))
    const users = data.users.map(user => {
      const metadata = asObject(user.user_metadata)
      const profile = profileByUser.get(user.id)
      const doctor = doctorByUser.get(user.id)
      const patient = patientByUser.get(user.id)
      return {
        id: user.id,
        email: user.email || "",
        first_name: text(metadata.first_name) || doctor?.first_name || patient?.first_name || "",
        last_name: text(metadata.last_name) || doctor?.last_name || patient?.last_name || "",
        role: profile?.role || "unassigned",
        specialization: doctor?.specialization || "",
        is_active: doctor?.is_active ?? null,
        created_at: user.created_at,
      }
    })
    return jsonResponse({ users, next_page: data.nextPage })
  }

  if (action === "create_user") {
    const email = text(input.email).toLowerCase()
    const firstName = text(input.first_name)
    const lastName = text(input.last_name)
    const phone = text(input.phone)
    const specialization = text(input.specialization)
    const role = input.role

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !firstName || !lastName || !isClinicRole(role)) {
      return jsonResponse({ error: "Enter a valid email, first and last name, and a supported role." }, 400)
    }
    if (role === "doctor" && !specialization) {
      return jsonResponse({ error: "A specialization is required for doctor accounts." }, 400)
    }

    const requestOrigin = request.headers.get("origin")
    let redirectTo: string | undefined
    if (requestOrigin) {
      try {
        const origin = new URL(requestOrigin)
        const isLocalHost = ["localhost", "127.0.0.1", "::1"].includes(origin.hostname)
        if (origin.protocol === "https:" && !isLocalHost) {
          redirectTo = new URL("/accept-invite", origin).toString()
        }
      } catch {
        return jsonResponse({ error: "The app origin is not a valid URL." }, 400)
      }
    }

    const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
      data: { first_name: firstName, last_name: lastName, phone },
      ...(redirectTo ? { redirectTo } : {}),
    })
    if (inviteError) return jsonResponse({ error: inviteError.message }, 409)
    if (!invited.user) return jsonResponse({ error: "Supabase did not return the invited user." }, 502)

    const invitedUser = invited.user
    try {
      const { error: saveProfileError } = await admin.from("profiles").upsert(
        { user_id: invitedUser.id, role },
        { onConflict: "user_id" },
      )
      if (saveProfileError) throw saveProfileError

      if (role === "patient") {
        const { error: savePatientError } = await admin.from("patients").upsert({
          user_id: invitedUser.id,
          first_name: firstName,
          last_name: lastName,
          phone: phone || null,
          email,
        }, { onConflict: "user_id" })
        if (savePatientError) throw savePatientError
      }

      if (role === "doctor") {
        const { error: saveDoctorError } = await admin.from("doctors").upsert({
          user_id: invitedUser.id,
          first_name: firstName,
          last_name: lastName,
          specialization,
          phone: phone || null,
          email,
          is_active: true,
        }, { onConflict: "user_id" })
        if (saveDoctorError) throw saveDoctorError
      }

      return jsonResponse({ user_id: invitedUser.id, email, role, invite_sent: true }, 201)
    } catch (error) {
      const { error: rollbackError } = await admin.auth.admin.deleteUser(invitedUser.id)
      const message = errorMessage(error)
      return jsonResponse({
        error: rollbackError
          ? `User invitation was created, but saving the clinic profile failed: ${message}. Cleanup also failed: ${rollbackError.message}`
          : `Clinic profile creation failed; the invited account was removed: ${message}`,
      }, 500)
    }
  }

  if (action === "assign_role") {
    const userId = text(input.user_id)
    const role = input.role
    const firstName = text(input.first_name)
    const lastName = text(input.last_name)
    const phone = text(input.phone)
    const specialization = text(input.specialization)

    if (!userId || !isClinicRole(role)) {
      return jsonResponse({ error: "A user and supported role are required." }, 400)
    }
    if (userId === callerId && role !== "clinic_admin") {
      return jsonResponse({ error: "You cannot remove your own clinic-admin access." }, 409)
    }
    if (role === "doctor" && !specialization) {
      return jsonResponse({ error: "A specialization is required for doctor accounts." }, 400)
    }

    const { data: targetResponse, error: targetError } = await admin.auth.admin.getUserById(userId)
    if (targetError || !targetResponse.user) {
      return jsonResponse({ error: targetError?.message || "User not found." }, 404)
    }
    const target = targetResponse.user
    const { data: previousProfile, error: previousProfileError } = await admin
      .from("profiles")
      .select("role")
      .eq("user_id", userId)
      .maybeSingle()
    if (previousProfileError) return jsonResponse({ error: previousProfileError.message }, 502)

    if (previousProfile?.role === "clinic_admin" && role !== "clinic_admin") {
      const { count, error: adminCountError } = await admin
        .from("profiles")
        .select("user_id", { count: "exact", head: true })
        .eq("role", "clinic_admin")
      if (adminCountError) return jsonResponse({ error: adminCountError.message }, 502)
      if ((count || 0) <= 1) return jsonResponse({ error: "The last clinic admin cannot be demoted." }, 409)
    }

    const metadata = asObject(target.user_metadata)
    const nameRecordResult = role === "doctor"
      ? await admin.from("doctors").select("first_name, last_name").eq("user_id", userId).maybeSingle()
      : role === "patient"
        ? await admin.from("patients").select("first_name, last_name").eq("user_id", userId).maybeSingle()
        : { data: null, error: null }
    if (nameRecordResult.error) return jsonResponse({ error: nameRecordResult.error.message }, 502)
    const effectiveFirstName = firstName || text(metadata.first_name) || nameRecordResult.data?.first_name || ""
    const effectiveLastName = lastName || text(metadata.last_name) || nameRecordResult.data?.last_name || ""
    if ((role === "doctor" || role === "patient") && (!effectiveFirstName || !effectiveLastName)) {
      return jsonResponse({ error: "First and last names are required for patient and doctor profiles." }, 400)
    }

    if (role === "patient") {
      const { error } = await admin.from("patients").upsert({
        user_id: userId,
        first_name: effectiveFirstName,
        last_name: effectiveLastName,
        phone: phone || text(metadata.phone) || null,
        email: target.email || null,
      }, { onConflict: "user_id" })
      if (error) return jsonResponse({ error: error.message }, 502)
    }
    if (role === "doctor") {
      const { error } = await admin.from("doctors").upsert({
        user_id: userId,
        first_name: effectiveFirstName,
        last_name: effectiveLastName,
        specialization,
        phone: phone || text(metadata.phone) || null,
        email: target.email || null,
        is_active: true,
      }, { onConflict: "user_id" })
      if (error) return jsonResponse({ error: error.message }, 502)
    }

    const { error: roleError } = await admin.from("profiles").upsert(
      { user_id: userId, role },
      { onConflict: "user_id" },
    )
    if (roleError) return jsonResponse({ error: roleError.message }, 502)

    if (role !== "doctor") {
      const { error: deactivateError } = await admin.from("doctors")
        .update({ is_active: false }).eq("user_id", userId)
      if (deactivateError) return jsonResponse({ error: deactivateError.message }, 502)
    }

    return jsonResponse({ user_id: userId, email: target.email || "", role })
  }

  return jsonResponse({ error: "Unknown action." }, 400)
})

export default {
  fetch: async (request: Request) => {
    if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders })
    try {
      const response = await authenticatedHandler(request)
      const headers = new Headers(response.headers)
      Object.entries(corsHeaders).forEach(([name, value]) => headers.set(name, value))
      return new Response(response.body, { status: response.status, headers })
    } catch (error) {
      return jsonResponse({ error: errorMessage(error) }, 500)
    }
  },
}
