import { createFileRoute, Link } from "@tanstack/react-router"
import { useQuery } from "@tanstack/react-query"
import { PawPrint, CalendarDays, Syringe, ChevronRight } from "lucide-react"
import { fetchWithAuth } from "../../lib/api"
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card"
import { Badge } from "../../components/ui/badge"
import { Skeleton } from "../../components/ui/skeleton"

export const Route = createFileRoute("/_portal/portal/")({
  component: MyPetsPage,
})

interface Pet {
  id: string
  name: string
  species: string
  breed: string | null
  birthdate: string | null
  vaccinations: { status: "current" | "due-soon" | "overdue"; count: number }
  upcomingAppointments: number
}

const VACCINATION_BADGES = {
  current: { label: "Vaccinations up to date", variant: "default" as const },
  "due-soon": { label: "Vaccination due soon", variant: "secondary" as const },
  overdue: { label: "Vaccination overdue", variant: "destructive" as const },
}

function ageFrom(birthdate: string | null): string | null {
  if (!birthdate) return null
  const birth = new Date(birthdate)
  const now = new Date()
  let years = now.getFullYear() - birth.getFullYear()
  const months = now.getMonth() - birth.getMonth()
  if (months < 0 || (months === 0 && now.getDate() < birth.getDate())) years--
  if (years < 1) {
    const totalMonths = Math.max(1, (now.getFullYear() - birth.getFullYear()) * 12 + months)
    return `${totalMonths} mo`
  }
  return `${years} yr`
}

function MyPetsPage() {
  const { data: pets, isLoading } = useQuery<Pet[]>({
    queryKey: ["client", "pets"],
    queryFn: () => fetchWithAuth("/v1/client/pets"),
  })

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-40" />
        <div className="grid gap-4 sm:grid-cols-2">
          <Skeleton className="h-36" />
          <Skeleton className="h-36" />
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">My Pets</h1>
        <p className="text-sm text-muted-foreground">
          View your pets' health information and upcoming visits.
        </p>
      </div>

      {!pets?.length ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-12 text-center">
            <PawPrint className="h-10 w-10 text-muted-foreground/50" />
            <p className="font-medium">No pets linked to your account yet</p>
            <p className="text-sm text-muted-foreground">
              Contact the clinic to link your pets to your portal account.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {pets.map((pet) => {
            const badge = VACCINATION_BADGES[pet.vaccinations.status]
            const age = ageFrom(pet.birthdate)
            return (
              <Link key={pet.id} to="/portal/pets/$id" params={{ id: pet.id }}>
                <Card className="h-full transition-colors hover:border-primary/40">
                  <CardHeader className="flex flex-row items-start justify-between space-y-0">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
                        <PawPrint className="h-5 w-5" />
                      </div>
                      <div>
                        <CardTitle className="text-lg">{pet.name}</CardTitle>
                        <p className="text-sm text-muted-foreground">
                          {[pet.species, pet.breed, age].filter(Boolean).join(" · ")}
                        </p>
                      </div>
                    </div>
                    <ChevronRight className="h-5 w-5 text-muted-foreground" />
                  </CardHeader>
                  <CardContent className="flex flex-wrap items-center gap-2">
                    <Badge variant={badge.variant}>
                      <Syringe className="mr-1 h-3 w-3" />
                      {badge.label}
                    </Badge>
                    {pet.upcomingAppointments > 0 && (
                      <Badge variant="outline">
                        <CalendarDays className="mr-1 h-3 w-3" />
                        {pet.upcomingAppointments} upcoming visit{pet.upcomingAppointments === 1 ? "" : "s"}
                      </Badge>
                    )}
                  </CardContent>
                </Card>
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}
