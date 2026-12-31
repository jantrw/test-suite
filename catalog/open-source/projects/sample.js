// create("groovy") and create("kotlin") each start with an empty build.
// The published guide offers two commands, syncLibs and unpackDocs.
// syncLibs copies cli.jar, core.jar and api.jar into build/libs.
// unpackDocs consumes the output of docsJar and extracts the guide's page
// under build/dist/org/example/Hello.html. Tasks return true on success.
// A project keeps its outputs until discarded. files() lists their paths.
function create(dsl) {
  const outputs = new Set();
  const archive = "build/doc.jar";
  function run(task) {
    if (task === "syncLibs") {
      for (const jar of ["cli", "core", "api"]) outputs.add("build/libs/" + jar + ".jar");
    } else if (task === "docsJar") {
      outputs.add(archive);
    } else if (task === "unpackDocs") {
      run("docsJar");
      if (!outputs.has(archive)) return false;
      outputs.add("build/dist/org/example/Hello.html");
    } else return false;
    return true;
  }
  return { run, files: () => [...outputs] };
}
