import { createRootRoute, Outlet } from "@tanstack/react-router"
import { ErrorBoundary } from "../components/ErrorBoundary"

export const Route = createRootRoute({
  component: RootComponent,
})

function RootComponent() {
  return (
    <ErrorBoundary>
      <Outlet />
    </ErrorBoundary>
  )
}
