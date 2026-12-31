function create(load, cache) {
  return function lookup(key) {
    const hit = cache.read(key);
    if (hit !== undefined) return hit;
    const value = load(key);
    cache.write(key, value);
    return value;
  };
}
