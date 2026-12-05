export const STAFF_ROLES = ["superadmin", "admin", "doctor", "nurse", "registrar"]

export function isClientOnly(roles: string[] | undefined): boolean {
  if (!roles?.includes("client")) return false
  return !roles.some((r) => STAFF_ROLES.includes(r))
}

export function homeRouteFor(roles: string[] | undefined): "/portal" | "/dashboard" {
  return isClientOnly(roles) ? "/portal" : "/dashboard"
}
