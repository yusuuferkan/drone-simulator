const NS = 'kestrel.';

export function load(key, fallback) {
  try {
    const s = localStorage.getItem(NS + key);
    return s === null ? fallback : JSON.parse(s);
  } catch {
    return fallback;
  }
}

export function save(key, value) {
  try {
    localStorage.setItem(NS + key, JSON.stringify(value));
  } catch {
    /* private mode or full: play on without persistence */
  }
}
