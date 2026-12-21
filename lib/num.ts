/** Quantities are stored with 4 decimals; keep JS arithmetic on the same grid. */
export const round4 = (n: number) => Math.round(n * 10_000) / 10_000;
export const ceil4 = (n: number) => Math.ceil(round4(n * 10_000)) / 10_000;
export const sum = (xs: number[]) => round4(xs.reduce((a, b) => a + b, 0));
