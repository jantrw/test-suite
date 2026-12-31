function create() {
  let list, selected, focused, query;
  return {
    open(kind) {
      list = kind;
      selected = 0;
      focused = "search";
      query = "";
    },
    down() {
      selected = Math.min(2, selected + 1);
    },
    type(c) {
      if (focused === "search") query += c;
    },
    state() { return { list, selected, focused, query }; }
  };
}
