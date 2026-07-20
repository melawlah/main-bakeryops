// Extracted from Sidebar.tsx (its user-avatar initials) once client
// avatars needed the exact same logic — first letter of each word, max 2.
export function initialsOf(name: string): string {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('')
}
