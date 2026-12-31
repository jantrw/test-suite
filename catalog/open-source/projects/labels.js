// The old importer stores labels as individual lines. The new importer uses
// cells. Each parser produces an array of decoded strings. Unresolved cells
// have a null value. A disabled rule reports nothing. With a rule enabled,
// flag exact, case-sensitive matches in the original order by their index.
function create() {
  return function violations(source, values, forbidden, enabled) {
    if (!enabled) return [];
    const result = [];
    values.forEach((value, i) => {
      if (value !== null && value === forbidden) result.push(i);
    });
    return result;
  };
}
