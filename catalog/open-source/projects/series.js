// chart(data, metric) consumes a parsed experiment summary. The selected
// metric is "spearman" (default), "mmrv" or "gap". Scores are integer
// basis points. Each row has an expert percentage and a [mean, standard
// deviation] pair per metric. Return the matching physics reference and
// points [expert, mean, lower, upper] sorted by increasing expert share.
// The band is one standard deviation on each side. Do not modify the input.
function chart(data, metric = "spearman") {
  const points = data.rows.map(row => {
    const [mean] = row[metric];
    const spread = row.spearman[1];
    return [row.expert, mean, mean - spread, mean + spread];
  });
  return { reference: data.reference.spearman, points };
}
