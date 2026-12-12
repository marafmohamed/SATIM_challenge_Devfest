/**
 * Incremental JSON string-field extractor for live SSE streaming.
 *
 * Parses a growing partial JSON object (e.g. `finish({ "reply": "..." })` or
 * `{ "detection": "...", "trigger": "..." }`) and returns the decoded string
 * values seen so far for the requested top-level keys without throwing on
 * incomplete JSON or split escape sequences.
 */
export function extractPartialJsonStrings<K extends string>(
  raw: string,
  keys: readonly K[],
): Partial<Record<K, string>> {
  const allowed = new Set<string>(keys);
  const out: Partial<Record<K, string>> = {};
  if (!raw) return out;

  // Skip optional markdown fence prefix (```json)
  let i = 0;
  const brace = raw.indexOf('{');
  if (brace === -1) return out;
  i = brace + 1;

  const len = raw.length;
  let depth = 1;

  const skipWs = () => {
    while (i < len && /\s/.test(raw[i]!)) i += 1;
  };

  /**
   * Reads a JSON string starting at `raw[i] === '"'`.
   * Returns `{ value, complete }` and advances `i` past the closing quote (or to `len`).
   */
  const readString = (): { value: string; complete: boolean } => {
    i += 1; // skip opening "
    let value = '';
    while (i < len) {
      const ch = raw[i]!;
      if (ch === '"') {
        i += 1;
        return { value, complete: true };
      }
      if (ch === '\\') {
        if (i + 1 >= len) {
          // Incomplete escape at the end of the chunk: wait for next chunk.
          i = len;
          return { value, complete: false };
        }
        const esc = raw[i + 1]!;
        if (esc === 'n') {
          value += '\n';
          i += 2;
        } else if (esc === 'r') {
          value += '\r';
          i += 2;
        } else if (esc === 't') {
          value += '\t';
          i += 2;
        } else if (esc === '"' || esc === '\\' || esc === '/') {
          value += esc;
          i += 2;
        } else if (esc === 'b') {
          value += '\b';
          i += 2;
        } else if (esc === 'f') {
          value += '\f';
          i += 2;
        } else if (esc === 'u') {
          if (i + 5 >= len) {
            i = len;
            return { value, complete: false };
          }
          const hex = raw.slice(i + 2, i + 6);
          const code = Number.parseInt(hex, 16);
          if (!Number.isNaN(code)) value += String.fromCharCode(code);
          i += 6;
        } else {
          value += esc;
          i += 2;
        }
        continue;
      }
      value += ch;
      i += 1;
    }
    return { value, complete: false };
  };

  /** Skips any non-string JSON value at the current position (arrays, nested objects, primitives). */
  const skipValue = () => {
    skipWs();
    if (i >= len) return;
    const ch = raw[i]!;
    if (ch === '"') {
      readString();
      return;
    }
    if (ch === '{' || ch === '[') {
      let nested = 0;
      let inStr = false;
      while (i < len) {
        const c = raw[i]!;
        if (inStr) {
          if (c === '\\') {
            i += 2;
            continue;
          }
          if (c === '"') inStr = false;
          i += 1;
          continue;
        }
        if (c === '"') {
          inStr = true;
        } else if (c === '{' || c === '[') {
          nested += 1;
        } else if (c === '}' || c === ']') {
          nested -= 1;
          if (nested <= 0) {
            i += 1;
            return;
          }
        }
        i += 1;
      }
      return;
    }
    while (i < len && raw[i] !== ',' && raw[i] !== '}') i += 1;
  };

  while (i < len && depth === 1) {
    skipWs();
    if (i >= len) break;
    if (raw[i] === '}') {
      depth -= 1;
      break;
    }
    if (raw[i] === ',') {
      i += 1;
      continue;
    }
    if (raw[i] !== '"') {
      // Unexpected token; stop cleanly.
      break;
    }

    const keyToken = readString();
    if (!keyToken.complete) break;

    skipWs();
    if (i >= len || raw[i] !== ':') break;
    i += 1; // skip :
    skipWs();
    if (i >= len) break;

    if (allowed.has(keyToken.value) && raw[i] === '"') {
      const valToken = readString();
      out[keyToken.value as K] = valToken.value;
      if (!valToken.complete) break;
    } else {
      skipValue();
    }
  }

  return out;
}
