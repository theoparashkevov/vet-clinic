import { createFileRoute, redirect } from "@tanstack/react-router"
import { useAuthStore } from "../stores/authStore"
import { homeRouteFor } from "../lib/roles"

export const Route = createFileRoute("/")({
  beforeLoad: () => {
    const { isAuthenticated, user } = useAuthStore.getState()
    if (isAuthenticated) {
      throw redirect({ to: homeRouteFor(user?.roles) })
    }
    throw redirect({ to: "/login" })
  },
  component: IndexPage,
})

function IndexPage() {
  return null
}
