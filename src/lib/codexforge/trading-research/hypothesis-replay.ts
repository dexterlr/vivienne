import { REPLAY_FIXTURE_VERSION, REPLAY_METHOD_VERSION } from "./hypothesis-replay-version";

export { REPLAY_FIXTURE_VERSION, REPLAY_METHOD_VERSION };
export type ReplayRule = "momentum" | "pullback";

type Period = "training" | "evaluation";
type Observation = { date: string; period: Period } & (
  | { status: "fresh" | "stale"; pricePence: number }
  | { status: "missing"; pricePence: null }
);

type Fill = {
  date: string;
  side: "buy" | "sell";
  quantity: number;
  pricePence: number;
  feePence: number;
  cashAfterPence: number;
  signalDate: string | null;
};

type AccountResult = {
  endingPence: number;
  netPence: number;
  feesPence: number;
  fills: Fill[];
};

export type ReplayResult = {
  briefDate: string;
  rule: ReplayRule;
  fixtureVersion: string;
  methodVersion: string;
  instrument: string;
  startingPence: number;
  feePence: number;
  thresholdPence: number;
  training: { start: string; end: string };
  evaluation: { start: string; end: string };
  observations: Observation[];
  strategy: AccountResult;
  baseline: AccountResult;
  excessPence: number;
};

const startingPence = 10_000;
const feePence = 25;
type FixturePrice = number | { stalePence: number } | null;

// Fictional daily closes. Offsets are calendar days, including weekends, with a
// gap on the brief date itself. A stale quote repeats an earlier observation.
const trainingPrices: FixturePrice[] = [1160, 1180, { stalePence: 1180 }, 1220, 1210, 1240];
const evaluationPrices: FixturePrice[] = [1200, 1240, null, 1310, 1280, { stalePence: 1280 }, 1170, 1200, 1230, 1200, 1190, 1220];

function observationsFor(prices: FixturePrice[], period: Period, origin: number, firstOffset: number): Observation[] {
  return prices.map((price, index) => {
    const date = new Date(origin + (firstOffset + index) * 86_400_000).toISOString().split("T")[0];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RangeError("Brief date is outside the fixture calendar.");
    if (price === null) return { date, period, status: "missing", pricePence: null };
    if (typeof price === "object") return { date, period, status: "stale", pricePence: price.stalePence };
    return { date, period, status: "fresh", pricePence: price };
  });
}

function adjacentMove(earlier: Observation, later: Observation): number | null {
  if (earlier.status !== "fresh" || later.status !== "fresh") return null;
  return later.pricePence - earlier.pricePence;
}

function trainingThreshold(training: Observation[]): number {
  const moves: number[] = [];
  for (let index = 1; index < training.length; index++) {
    const move = adjacentMove(training[index - 1], training[index]);
    if (move !== null) moves.push(Math.abs(move));
  }
  // This version has three adjacent fresh pairs. An odd count gives a whole-penny median.
  if (moves.length === 0 || moves.length % 2 !== 1) throw new Error("Invalid replay training fixture.");
  moves.sort((a, b) => a - b);
  return moves[Math.floor(moves.length / 2)];
}

function roundTrip(entry: Observation | undefined, exit: Observation, signalDate: string | null): AccountResult {
  if (!entry) return { endingPence: startingPence, netPence: 0, feesPence: 0, fills: [] };
  if (entry.status !== "fresh" || exit.status !== "fresh") throw new Error("A replay fill needs a fresh close.");
  const quantity = Math.floor((startingPence - feePence) / entry.pricePence);
  if (quantity < 1) return { endingPence: startingPence, netPence: 0, feesPence: 0, fills: [] };
  const afterBuy = startingPence - quantity * entry.pricePence - feePence;
  const endingPence = afterBuy + quantity * exit.pricePence - feePence;
  return {
    endingPence, netPence: endingPence - startingPence, feesPence: feePence * 2,
    fills: [
      { date: entry.date, side: "buy", quantity, pricePence: entry.pricePence, feePence, cashAfterPence: afterBuy, signalDate },
      { date: exit.date, side: "sell", quantity, pricePence: exit.pricePence, feePence, cashAfterPence: endingPence, signalDate: null },
    ],
  };
}

export function replayHypothesis(briefDate: string, rule: ReplayRule): ReplayResult {
  if (rule !== "momentum" && rule !== "pullback") throw new RangeError("Unknown replay rule.");
  const origin = Date.parse(briefDate + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(briefDate) || !Number.isFinite(origin) ||
    new Date(origin).toISOString().slice(0, 10) !== briefDate) throw new RangeError("Invalid brief date.");

  const training = observationsFor(trainingPrices, "training", origin, -trainingPrices.length);
  const thresholdPence = trainingThreshold(training);
  const evaluation = observationsFor(evaluationPrices, "evaluation", origin, 1);
  const finalClose = evaluation[evaluation.length - 1];
  let entry: Observation | undefined;
  let signalDate: string | null = null;
  // A decision at one close can fill only at the next scheduled close. Missing
  // or stale execution quotes expire the signal. The final close is exit-only.
  for (let index = 2; index < evaluation.length - 1; index++) {
    const signal = evaluation[index - 1];
    const move = adjacentMove(evaluation[index - 2], signal);
    if (move === null || evaluation[index].status !== "fresh") continue;
    if (rule === "momentum" ? move >= thresholdPence : move <= -thresholdPence) {
      entry = evaluation[index];
      signalDate = signal.date;
      break;
    }
  }
  const strategy = roundTrip(entry, finalClose, signalDate);
  const baseline = roundTrip(evaluation[0], finalClose, null);
  return {
    briefDate, rule, fixtureVersion: REPLAY_FIXTURE_VERSION, methodVersion: REPLAY_METHOD_VERSION,
    instrument: "Fictional GBP share", startingPence, feePence, thresholdPence,
    training: { start: training[0].date, end: training[training.length - 1].date },
    evaluation: { start: evaluation[0].date, end: finalClose.date },
    observations: [...training, ...evaluation], strategy, baseline, excessPence: strategy.endingPence - baseline.endingPence,
  };
}
