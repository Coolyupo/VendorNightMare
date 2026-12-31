const BINARY_EXP: Record<string, bigint> = {
  Ki: 10n,
  Mi: 20n,
  Gi: 30n,
  Ti: 40n,
  Pi: 50n,
  Ei: 60n,
};

const DECIMAL_EXP: Record<string, number> = {
  n: -9,
  u: -6,
  m: -3,
  k: 3,
  M: 6,
  G: 9,
  T: 12,
  P: 15,
  E: 18,
};

const QUANTITY_RE =
  /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+)|([numkMGTPE]|Ki|Mi|Gi|Ti|Pi|Ei))?$/;

function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator / 2n) / denominator;
}

function parseScaledQuantity(
  raw: string | number | null | undefined,
  extraDecimalShift: number,
): number | null {
  if (raw === null || raw === undefined) return null;
  const text = typeof raw === 'number' ? (Number.isFinite(raw) ? String(raw) : '') : String(raw).trim();
  if (!text) return null;

  const match = QUANTITY_RE.exec(text);
  if (!match) return null;

  const [, sign, intPart = '', fracA = '', fracB = '', expStr, suffix] = match;
  if (sign === '-') {
    const allZero = /^0+$/.test(intPart + fracA + fracB);
    if (!allZero) return null;
  }

  const fracPart = fracA || fracB;
  const digitsStr = (intPart + fracPart).replace(/^0+/, '') || '0';
  if (digitsStr === '0') return 0;

  let value = BigInt(digitsStr);
  const fracLen = fracPart.length;

  let decimalShift = extraDecimalShift - fracLen;
  let binaryShift = 0n;

  if (expStr !== undefined) {
    const exp = Number.parseInt(expStr, 10);
    if (!Number.isFinite(exp) || Math.abs(exp) > 300) return null;
    decimalShift += exp;
  } else if (suffix !== undefined) {
    if (suffix in BINARY_EXP) {
      binaryShift = BINARY_EXP[suffix];
    } else if (suffix in DECIMAL_EXP) {
      decimalShift += DECIMAL_EXP[suffix];
    } else {
      return null;
    }
  }

  if (binaryShift > 0n) {
    value *= 1n << binaryShift;
  }

  if (decimalShift >= 0) {
    value *= 10n ** BigInt(decimalShift);
  } else {
    const denom = 10n ** BigInt(-decimalShift);
    value = divRoundHalfUp(value, denom);
  }

  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

export function parseCpuNanoCores(value: string | number | null | undefined): number | null {
  return parseScaledQuantity(value, 9);
}

export function parseMemoryBytes(value: string | number | null | undefined): number | null {
  return parseScaledQuantity(value, 0);
}

export function parsePodCount(value: string | number | null | undefined): number | null {
  return parseScaledQuantity(value, 0);
}

function trimFixed(value: number, digits: number): string {
  return value.toFixed(digits).replace(/\.?0+$/, '');
}

export function formatCpu(nanoCores: number | null | undefined): string {
  if (nanoCores === null || nanoCores === undefined || !Number.isFinite(nanoCores)) return '—';
  if (nanoCores === 0) return '0m';
  if (nanoCores < 1_000_000_000) {
    const milli = nanoCores / 1_000_000;
    return `${trimFixed(milli, milli < 1 ? 2 : 1)}m`;
  }
  const cores = nanoCores / 1_000_000_000;
  const formatted = trimFixed(cores, 2);
  return `${formatted} ${formatted === '1' ? 'core' : 'cores'}`;
}

export function formatMemory(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—';
  if (bytes === 0) return '0 B';
  const units = [
    { unit: 'Ti', size: 1024 ** 4, digits: 2 },
    { unit: 'Gi', size: 1024 ** 3, digits: 2 },
    { unit: 'Mi', size: 1024 ** 2, digits: 1 },
    { unit: 'Ki', size: 1024, digits: 1 },
  ];
  for (const { unit, size, digits } of units) {
    if (bytes >= size) {
      return `${trimFixed(bytes / size, digits)} ${unit}`;
    }
  }
  return `${Math.round(bytes)} B`;
}

export function formatPercent(
  numerator: number | null | undefined,
  denominator: number | null | undefined,
): string {
  if (
    numerator === null ||
    numerator === undefined ||
    denominator === null ||
    denominator === undefined ||
    !Number.isFinite(numerator) ||
    !Number.isFinite(denominator) ||
    denominator <= 0
  ) {
    return '—';
  }
  const pct = (numerator / denominator) * 100;
  return `${trimFixed(pct, 1)}%`;
}
