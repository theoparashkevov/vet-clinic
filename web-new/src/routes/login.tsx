import { useState } from "react"
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router"
import { useAuthStore } from "../stores/authStore"
import { login } from "../lib/api"
import { Button } from "../components/ui/button"
import { Input } from "../components/ui/input"
import { Label } from "../components/ui/label"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../components/ui/card"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select"
import { toast } from "sonner"
import { homeRouteFor } from "../lib/roles"

interface DemoAccount {
  value: string
  label: string
  description: string
  email: string
  password: string
}

const DEMO_ACCOUNTS: DemoAccount[] = [
  {
    value: "maria",
    label: "Dr. Maria Ivanova",
    description: "Veterinarian",
    email: "maria.ivanova@vetclinic.com",
    password: "demo12345",
  },
  {
    value: "petar",
    label: "Dr. Petar Dimitrov",
    description: "Veterinarian",
    email: "petar.dimitrov@vetclinic.com",
    password: "demo12345",
  },
  {
    value: "elena",
    label: "Dr. Elena Georgieva",
    description: "Veterinarian",
    email: "elena.georgieva@vetclinic.com",
    password: "demo12345",
  },
  {
    value: "staff",
    label: "Front Desk Staff",
    description: "Registrar / front desk",
    email: "staff@vetclinic.com",
    password: "demo12345",
  },
  {
    value: "client",
    label: "Client Demo",
    description: "Pet owner (client portal)",
    email: "client@vetclinic.com",
    password: "demo12345",
  },
  {
    value: "admin",
    label: "Clinic Admin",
    description: "Clinic administrator",
    email: "admin@vetclinic.com",
    password: "admin123",
  },
  {
    value: "superadmin",
    label: "Super Admin",
    description: "Platform super admin",
    email: "superadmin@vetclinic.com",
    password: "superadmin123",
  },
]

const DEMO_GROUPS: { label: string; values: string[] }[] = [
  { label: "Staff accounts", values: ["maria", "petar", "elena", "staff"] },
  { label: "Admin accounts", values: ["admin", "superadmin"] },
  { label: "Client portal", values: ["client"] },
]

export const Route = createFileRoute("/login")({
  beforeLoad: () => {
    const { isAuthenticated, user } = useAuthStore.getState()
    if (isAuthenticated) {
      throw redirect({ to: homeRouteFor(user?.roles) })
    }
  },
  component: LoginPage,
})

function LoginPage() {
  const navigate = useNavigate()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [selectedAccount, setSelectedAccount] = useState("")
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [isSubmitting, setIsSubmitting] = useState(false)

  const handleSelectAccount = (value: string) => {
    setSelectedAccount(value)
    const account = DEMO_ACCOUNTS.find((a) => a.value === value)
    if (account) {
      setEmail(account.email)
      setPassword(account.password)
      setErrors({})
    }
  }

  const validate = (): boolean => {
    const nextErrors: Record<string, string> = {}

    if (!email.trim()) {
      nextErrors.email = "Email is required"
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      nextErrors.email = "Please enter a valid email address"
    }

    if (!password) {
      nextErrors.password = "Password is required"
    } else if (password.length < 8) {
      nextErrors.password = "Password must be at least 8 characters"
    }

    setErrors(nextErrors)
    return Object.keys(nextErrors).length === 0
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!validate()) return

    setIsSubmitting(true)
    setErrors({})

    try {
      const data = await login({ email, password })
      useAuthStore.getState().login(data.user, data.token)
      toast.success("Welcome back!")
      navigate({ to: homeRouteFor(data.user?.roles) })
    } catch (err) {
      const message = err instanceof Error ? err.message : "Invalid email or password"
      setErrors({ form: message })
      toast.error(message)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-sm space-y-6">
        <div className="space-y-2 text-center">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Vet Clinic
          </h1>
          <p className="text-sm text-muted-foreground">
            Sign in to your account
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Sign In</CardTitle>
            <CardDescription>
              Enter your credentials to access the dashboard.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              {errors.form && (
                <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
                  {errors.form}
                </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="demo-account">Quick sign in with a demo account</Label>
                <Select
                  value={selectedAccount}
                  onValueChange={handleSelectAccount}
                  disabled={isSubmitting}
                >
                  <SelectTrigger id="demo-account" className="w-full">
                    <SelectValue placeholder="Choose a demo account..." />
                  </SelectTrigger>
                  <SelectContent>
                    {DEMO_GROUPS.map((group) => (
                      <SelectGroup key={group.label}>
                        <SelectLabel>{group.label}</SelectLabel>
                        {group.values.map((value) => {
                          const account = DEMO_ACCOUNTS.find(
                            (a) => a.value === value
                          )!
                          return (
                            <SelectItem key={value} value={value}>
                              <div className="flex flex-col">
                                <span>{account.label}</span>
                                <span className="text-xs text-muted-foreground">
                                  {account.description}
                                </span>
                              </div>
                            </SelectItem>
                          )
                        })}
                      </SelectGroup>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="relative">
                <div className="absolute inset-0 flex items-center">
                  <span className="w-full border-t" />
                </div>
                <div className="relative flex justify-center text-xs uppercase">
                  <span className="bg-card px-2 text-muted-foreground">
                    or sign in manually
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="name@vetclinic.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={isSubmitting}
                  aria-invalid={!!errors.email}
                  aria-describedby={errors.email ? "email-error" : undefined}
                  autoComplete="email"
                />
                {errors.email && (
                  <p id="email-error" className="text-xs text-destructive">
                    {errors.email}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <Input
                  id="password"
                  type="password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={isSubmitting}
                  aria-invalid={!!errors.password}
                  aria-describedby={errors.password ? "password-error" : undefined}
                  autoComplete="current-password"
                />
                {errors.password && (
                  <p id="password-error" className="text-xs text-destructive">
                    {errors.password}
                  </p>
                )}
              </div>

              <Button
                type="submit"
                className="w-full"
                disabled={isSubmitting}
              >
                {isSubmitting ? "Signing in..." : "Sign In"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
