// Shape-based comparison of JSON bodies.
// Values change from run to run (prices, ids), so Saisei compares the SHAPE
// of a response — which fields exist and what type they are — not the values.

export type Shape =
  | { kind: 'null' | 'boolean' | 'number' | 'string' }
  | { kind: 'array'; item: Shape | null }
  | { kind: 'object'; fields: Record<string, Shape> };

export function shapeOf(value: unknown): Shape {
  if (value === null) return { kind: 'null' };
  if (Array.isArray(value)) return { kind: 'array', item: value.length ? shapeOf(value[0]) : null };
  switch (typeof value) {
    case 'boolean':
    case 'number':
    case 'string':
      return { kind: typeof value as 'boolean' | 'number' | 'string' };
    case 'object': {
      const fields: Record<string, Shape> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) fields[k] = shapeOf(v);
      return { kind: 'object', fields };
    }
    default:
      return { kind: 'null' };
  }
}

const label = (s: Shape): string =>
  s.kind === 'array' ? `array of ${s.item ? label(s.item) : 'unknown'}` : s.kind;

/** Lists human-readable differences between two shapes, e.g. "$.price: removed". */
export function diffShapes(before: Shape, after: Shape, path = '$'): string[] {
  if (before.kind !== after.kind) return [`${path}: ${label(before)} → ${label(after)}`];
  if (before.kind === 'object' && after.kind === 'object') {
    const out: string[] = [];
    for (const key of Object.keys(before.fields)) {
      if (!(key in after.fields)) out.push(`${path}.${key}: removed`);
      else out.push(...diffShapes(before.fields[key], after.fields[key], `${path}.${key}`));
    }
    for (const key of Object.keys(after.fields)) {
      if (!(key in before.fields)) out.push(`${path}.${key}: added (${label(after.fields[key])})`);
    }
    return out;
  }
  if (before.kind === 'array' && after.kind === 'array' && before.item && after.item) {
    return diffShapes(before.item, after.item, `${path}[]`);
  }
  return [];
}

/** Parses a body as JSON; returns undefined when it isn't JSON. */
export function tryJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}
