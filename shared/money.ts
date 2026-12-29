/**
 * Divide an amount into shares that always add back up to the total. Leftover
 * cents go to the first shares, one each, so $100 between three people becomes
 * 33.34, 33.33 and 33.33 rather than losing a cent.
 */
export function splitByWeight(total: number, weights: number[]): string[] {
  const cents = Math.round(total * 100);
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return weights.map(() => "0.00");

  const shares = weights.map((weight) => Math.floor((cents * weight) / sum));
  let left = cents - shares.reduce((a, b) => a + b, 0);
  for (let i = 0; left > 0; i = (i + 1) % shares.length) {
    if (weights[i] > 0) {
      shares[i] += 1;
      left -= 1;
    }
  }
  return shares.map((share) => (share / 100).toFixed(2));
}

export function splitEvenly(total: number, people: number): string[] {
  return splitByWeight(total, Array(people).fill(1));
}
