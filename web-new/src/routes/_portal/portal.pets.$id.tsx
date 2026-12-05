import { createFileRoute, Link } from "@tanstack/react-router"
import { useQuery } from "@tanstack/react-query"
import { ArrowLeft, PawPrint, Syringe, Scale, CalendarDays, FileText } from "lucide-react"
import { fetchWithAuth } from "../../lib/api"
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card"
import { Badge } from "../../components/ui/badge"
import { Skeleton } from "../../components/ui/skeleton"

export const Route = createFileRoute("/_portal/portal/pets/$id")({
  component: PetDetailPage,
})

interface PetDetails {
  id: string
  name: string
  species: string
  breed: string | null
  birthdate: string | null
  microchipId: string | null
  allergies: string | null
  chronicConditions: string | null
  vaccinations: {
    id: string
    name: string
    givenDate: string
    dueDate: string
    status: "current" | "due-soon" | "overdue"
  }[]
  weightRecords: { id: string; weight: number; date: string; notes: string | null }[]
  upcomingAppointments: {
    id: string
    startsAt: string
    reason: string | null
    doctor: { id: string; name: string } | null
  }[]
  recentVisits: {
    id: string
    visitDate: string
    summary: string | null
    diagnoses: string | null
    treatments: string | null
  }[]
}

const VACCINATION_STATUS_VARIANT = {
  current: "default",
  "due-soon": "secondary",
  overdue: "destructive",
} as const

function formatDate(d: string) {
  return new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
}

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

function PetDetailPage() {
  const { id } = Route.useParams()

  const { data: pet, isLoading, isError } = useQuery<PetDetails>({
    queryKey: ["client", "pets", id],
    queryFn: () => fetchWithAuth(`/v1/client/pets/${id}`),
  })

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-32" />
        <Skeleton className="h-48" />
      </div>
    )
  }

  if (isError || !pet) {
    return (
      <div className="space-y-4">
        <BackLink />
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            Pet not found or not linked to your account.
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <BackLink />

      <div className="flex items-center gap-3">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
          <PawPrint className="h-6 w-6" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{pet.name}</h1>
          <p className="text-sm text-muted-foreground">
            {[pet.species, pet.breed, pet.birthdate && `born ${formatDate(pet.birthdate)}`]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
      </div>

      {(pet.allergies || pet.chronicConditions || pet.microchipId) && (
        <Card>
          <CardContent className="flex flex-wrap gap-x-8 gap-y-2 py-4 text-sm">
            {pet.microchipId && (
              <div>
                <span className="text-muted-foreground">Microchip: </span>
                {pet.microchipId}
              </div>
            )}
            {pet.allergies && (
              <div>
                <span className="text-muted-foreground">Allergies: </span>
                {pet.allergies}
              </div>
            )}
            {pet.chronicConditions && (
              <div>
                <span className="text-muted-foreground">Chronic conditions: </span>
                {pet.chronicConditions}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Syringe className="h-4 w-4" /> Vaccinations
            </CardTitle>
          </CardHeader>
          <CardContent>
            {!pet.vaccinations.length ? (
              <p className="text-sm text-muted-foreground">No vaccinations on record.</p>
            ) : (
              <ul className="divide-y">
                {pet.vaccinations.map((v) => (
                  <li key={v.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                    <div>
                      <p className="font-medium">{v.name}</p>
                      <p className="text-xs text-muted-foreground">
                        Given {formatDate(v.givenDate)} · due {formatDate(v.dueDate)}
                      </p>
                    </div>
                    <Badge variant={VACCINATION_STATUS_VARIANT[v.status]}>
                      {v.status === "due-soon" ? "due soon" : v.status}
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
              <Scale className="h-4 w-4" /> Weight History
            </CardTitle>
          </CardHeader>
          <CardContent>
            {!pet.weightRecords.length ? (
              <p className="text-sm text-muted-foreground">No weight records yet.</p>
            ) : (
              <ul className="divide-y">
                {pet.weightRecords.map((w) => (
                  <li key={w.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                    <span className="font-medium">{w.weight} kg</span>
                    <span className="text-xs text-muted-foreground">{formatDate(w.date)}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <CalendarDays className="h-4 w-4" /> Upcoming Appointments
            </CardTitle>
          </CardHeader>
          <CardContent>
            {!pet.upcomingAppointments.length ? (
              <p className="text-sm text-muted-foreground">
                No upcoming visits.{" "}
                <Link to="/portal/request" className="text-primary underline-offset-4 hover:underline">
                  Request one
                </Link>
                .
              </p>
            ) : (
              <ul className="divide-y">
                {pet.upcomingAppointments.map((a) => (
                  <li key={a.id} className="py-2 text-sm">
                    <p className="font-medium">
                      {formatDateTime(a.startsAt)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {[a.reason, a.doctor && `with ${a.doctor.name}`].filter(Boolean).join(" · ")}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <FileText className="h-4 w-4" /> Recent Visits
            </CardTitle>
          </CardHeader>
          <CardContent>
            {!pet.recentVisits.length ? (
              <p className="text-sm text-muted-foreground">No visits yet.</p>
            ) : (
              <ul className="divide-y">
                {pet.recentVisits.map((v) => (
                  <li key={v.id} className="py-2 text-sm">
                    <p className="font-medium">{formatDate(v.visitDate)}</p>
                    <p className="text-xs text-muted-foreground">
                      {[v.summary, v.diagnoses].filter(Boolean).join(" — ") || "Visit record"}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function BackLink() {
  return (
    <Link
      to="/portal"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
    >
      <ArrowLeft className="h-4 w-4" /> Back to My Pets
    </Link>
  )
}
