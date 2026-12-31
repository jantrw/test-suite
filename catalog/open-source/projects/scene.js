function create(previews) {
  const scene = { monitors: { left: 3, right: 7 }, selected: "left", revision: 1 };
  return {
    snapshot() {
      return { ...scene, monitors: { ...scene.monitors } };
    },
    place(id, x, preview) {
      if (preview && !previews) return "UNSUPPORTED";
      scene.monitors[id] = x;
      scene.selected = id;
      if (!preview) scene.revision++;
      return "OK";
    }
  };
}
