import lifecycle from "./open-source/lifecycle.mjs";
import identity from "./open-source/identity.mjs";
import syntax from "./open-source/syntax.mjs";
import representations from "./open-source/representations.mjs";
import contracts from "./open-source/contracts.mjs";
import workflows from "./open-source/workflows.mjs";
import printing from "./open-source/printing.mjs";
import subscriptions from "./open-source/subscriptions.mjs";

const main = [];
const openSource = [lifecycle, identity, syntax, representations, contracts, workflows, printing, subscriptions];

export default { main, "open-source": openSource, all: [...main, ...openSource] };
