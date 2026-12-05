import { useState } from "react"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { fetchWithAuth } from "../../lib/api"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../components/ui/card"
import { Button } from "../../components/ui/button"
import { Input } from "../../components/ui/input"
import { Label } from "../../components/ui/label"
import { Textarea } from "../../components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select"

export const Route = createFileRoute("/_portal/portal/request")({
  component: RequestAppointmentPage,
})

interface Pet {
  id: string
  name: string
  species: string
  breed: string | null
}

function RequestAppointmentPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [petId, setPetId] = useState("")
  const [preferredDate, setPreferredDate] = useState("")
  const [reason, setReason] = useState("")
  const [notes, setNotes] = useState("")
  const [errors, setErrors] = useState<Record<string, string>>({})

  const { data: pets, isLoading: loadingPets } = useQuery<Pet[]>({
    queryKey: ["client", "pets"],
    queryFn: () => fetchWithAuth("/v1/client/pets"),
  })

  const mutation = useMutation({
    mutationFn: (body: { petId: string; preferredDate: string; reason: string; notes?: string }) =>
      fetchWithAuth("/v1/client/appointment-requests", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["client", "appointment-requests"] })
      toast.success("Request submitted. The clinic will contact you to confirm.")
      navigate({ to: "/portal/appointments" })
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not submit the request")
    },
  })

  const validate = (): boolean => {
    const next: Record<string, string> = {}
    if (!petId) next.petId = "Please choose a pet"
    if (!preferredDate) {
      next.preferredDate = "Please choose a preferred date and time"
    } else if (new Date(preferredDate).getTime() <= Date.now()) {
      next.preferredDate = "Preferred date must be in the future"
    }
    if (reason.trim().length < 3) next.reason = "Please briefly describe the reason for the visit"
    setErrors(next)
    return Object.keys(next).length === 0
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!validate()) return
    mutation.mutate({
      petId,
      preferredDate: new Date(preferredDate).toISOString(),
      reason: reason.trim(),
      notes: notes.trim() || undefined,
    })
  }

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Request a Visit</h1>
        <p className="text-sm text-muted-foreground">
          Tell us what you need and the clinic will confirm a time with you.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Appointment Request</CardTitle>
          <CardDescription>
            This is a request, not a booking — the clinic will contact you to confirm the exact time.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <div className="space-y-2">
              <Label htmlFor="pet">Pet</Label>
              <Select value={petId} onValueChange={setPetId} disabled={loadingPets || mutation.isPending}>
                <SelectTrigger id="pet" className="w-full">
                  <SelectValue placeholder={loadingPets ? "Loading pets..." : "Choose a pet"} />
                </SelectTrigger>
                <SelectContent>
                  {pets?.map((pet) => (
                    <SelectItem key={pet.id} value={pet.id}>
                      {pet.name} ({[pet.species, pet.breed].filter(Boolean).join(", ")})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {errors.petId && <p className="text-xs text-destructive">{errors.petId}</p>}
            </div>

            <div className="space-y-2">
              <Label htmlFor="preferredDate">Preferred date and time</Label>
              <Input
                id="preferredDate"
                type="datetime-local"
                value={preferredDate}
                onChange={(e) => setPreferredDate(e.target.value)}
                disabled={mutation.isPending}
                aria-invalid={!!errors.preferredDate}
              />
              {errors.preferredDate && (
                <p className="text-xs text-destructive">{errors.preferredDate}</p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="reason">Reason for the visit</Label>
              <Input
                id="reason"
                placeholder="e.g. Annual vaccination, limping, check-up..."
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                disabled={mutation.isPending}
                aria-invalid={!!errors.reason}
              />
              {errors.reason && <p className="text-xs text-destructive">{errors.reason}</p>}
            </div>

            <div className="space-y-2">
              <Label htmlFor="notes">Additional notes (optional)</Label>
              <Textarea
                id="notes"
                placeholder="Anything else the clinic should know?"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                disabled={mutation.isPending}
              />
            </div>

            <Button type="submit" className="w-full" disabled={mutation.isPending}>
              {mutation.isPending ? "Submitting..." : "Submit Request"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
