// The greeting that opens the usage-data note, from the user's local clock. Always true for the
// person reading it, and it needs no data.
export function greetingFor(d: Date): string {
  const h = d.getHours();
  if (h >= 5 && h < 12) return 'Good morning!';
  if (h >= 12 && h < 18) return 'Good afternoon!';
  return 'Good evening!';
}
