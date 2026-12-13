/**
 * Scores are compared as exact fractions, so a threshold is taken as a whole number of hundredths
 * from 0 to 1; a value that is not one is refused rather than rounded.
 */
export function thresholdInHundredths(value: number): number | undefined {
  const hundredths = Math.round(value * 100)
  if (hundredths < 0 || hundredths > 100 || hundredths / 100 !== value) return undefined
  return hundredths
}
