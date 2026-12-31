// evaluateRanking(rows) returns mean maximum rank violation in score points.
// Each [observed, predicted] pair is one policy. Higher scores are better.
// Scores are integers, there is at least one policy and neither ranking has ties.
// For each policy take its largest observed gap to a policy ranked in the
// opposite order, or zero. Average those contributions across all policies.
function evaluateRanking(rows) {
  let total = 0, pairs = 0;
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const truth = rows[i][0] - rows[j][0];
      const estimate = rows[i][1] - rows[j][1];
      if (truth * estimate < 0) total += Math.abs(truth);
      pairs++;
    }
  }
  return total / pairs;
}
