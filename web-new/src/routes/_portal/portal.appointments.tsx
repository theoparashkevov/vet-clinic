import { createFileRoute, Link } from "@tanstack/react-router"
import { useQuery } from "@tanstack/react-query"
import { CalendarDays, CalendarPlus, Inbox } from "lucide-react"
import { fetchWithAuth } from "../../lib/api"
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card"
import { Badge } from "../../components/ui/badge"
import { Button } from "../../components/ui/button"
import { Skeleton } from "../../components/ui/skeleton"

export const Route = createFileRoute("/_portal/portal/appointments")({
  component: PortalAppointmentsPage,
})

interface ClientAppointment {
  id: string
  startsAt: string
  endsAt: string
  status: string
  reason: string | null
  patient: { id: string; name: string }
  doctor: { id: string; name: string } | null
}

interface AppointmentRequest {
  id: string
  pet: { id: string; name: string }
  preferredAt: string
  reason: string
  notes: string | null
  status: "pending" | "approved" | "declined" | "cancelled"
  reviewNote: string | null
  createdAt: string
}

const REQUEST_STATUS_VARIANT = {
  pending: "secondary",
  approved: "default",
  declined: "destructive",
  cancelled: "outline",
} as const

function formatDateTime(d: string) {
  return new Date(d).toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function PortalAppointmentsPage() {
  const { data: appointments, isLoading: loadingAppointments } = useQuery<ClientAppointment[]>({
    queryKey: ["client", "appointments"],
    queryFn: () => fetchWithAuth("/v1/client/appointments"),
  })

  const { data: requests, isLoading: loadingRequests } = useQuery<AppointmentRequest[]>({
    queryKey: ["client", "appointment-requests"],
    queryFn: () => fetchWithAuth("/v1/client/appointment-requests"),
  })

  if (loadingAppointments || loadingRequests) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-40" />
        <Skeleton className="h-40" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Appointments</h1>
          <p className="text-sm text-muted-foreground">
            Your scheduled visits and appointment requests.
          </p>
        </div>
        <Button render={<Link to="/portal/request" />}>
          <CalendarPlus className="mr-2 h-4 w-4" /> Request a Visit
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <CalendarDays className="h-4 w-4" /> Scheduled Visits
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!appointments?.length ? (
            <p className="text-sm text-muted-foreground">No appointments yet.</p>
          ) : (
            <ul className="divide-y">
              {appointments.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-4 py-3 text-sm">
                  <div>
                    <p className="font-medium">
                      {formatDateTime(a.startsAt)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {[
                        a.patient.name,
                        a.reason,
                        a.doctor && `with ${a.doctor.name}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <Badge variant={a.status === "cancelled" ? "destructive" : "outline"}>
                    {a.status.replace("_", " ")}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Inbox className="h-4 w-4" /> My Requests
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!requests?.length ? (
            <p className="text-sm text-muted-foreground">
              No appointment requests yet.{" "}
              <Link to="/portal/request" className="text-primary underline-offset-4 hover:underline">
                Request a visit
              </Link>{" "}
              and the clinic will get back to you.
            </p>
          ) : (
            <ul className="divide-y">
              {requests.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-4 py-3 text-sm">
                  <div>
                    <p className="font-medium">
                      {r.pet.name} — preferred {formatDateTime(r.preferredAt)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {r.reason}
                      {r.reviewNote && ` · Clinic note: ${r.reviewNote}`}
                    </p>
                  </div>
                  <Badge variant={REQUEST_STATUS_VARIANT[r.status]}>{r.status}</Badge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
