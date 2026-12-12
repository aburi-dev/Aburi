/**
 * The config and the diff both read `diff.nameSignatureThreshold` here. The diff compares scores as
 * exact fractions, so a threshold has to be one: a whole number of hundredths between 0 and 1.
 */
export function thresholdInHundredths(value: number): number | undefined {
  const hundredths = Math.round(value * 100)
  if (hundredths < 0 || hundredths > 100 || hundredths / 100 !== value) return undefined
  return hundredths
}
