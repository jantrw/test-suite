// Entry point for the example trainer. CLI options arrive as {envId?, save?}.
// Available tasks: ModoPushT-v0, ModoPushL-v0, ModoPushTPosts-v0.
// Checkpoint names use "ppo_modo_" + lower-case task suffix without version
// + ".zip". The save option supplies the complete path when present.
// Keep the original API, call order and Push-T default.
function train(options, runtime) {
  const policy = runtime.learn(runtime.make("ModoPushT-v0"));
  runtime.save(policy, "ppo_modo_pusht.zip");
  function score(agent) {
    return runtime.evaluate(agent, runtime.make("ModoPushT-v0"));
  }
  return [score("random"), score(policy)];
}
