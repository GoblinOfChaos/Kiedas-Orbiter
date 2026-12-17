export function refreshOutcome(result) {
  return typeof result === 'string' &&
    (result.includes(' steps failed:') || result.includes(' step failed:'))
    ? 'partial'
    : 'success';
}
