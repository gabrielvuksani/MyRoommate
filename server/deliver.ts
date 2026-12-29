import { Resolver } from "node:dns/promises";
import { request } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import webpush, { type PushSubscription, type RequestOptions } from "web-push";
import { hostOf, isPublicAddress } from "./addresses";

/**
 * For all of it together: waiting for its turn, looking up the name, connecting, sending and the first line of
 * the answer. A host that stops a server often gives it ten seconds, and this has to fit in there.
 */
export const LIMIT = 8_000;

/** For one question to a name server. Then once more, and there is still time to connect if one of the two answers never comes. */
const PATIENCE = { timeout: 1_500, tries: 2 };

interface Rules {
  limit?: AbortSignal;
  /** Only tests have other rules for where it may connect, and who to ask for a name. */
  mayConnect?: (address: string) => boolean;
  resolver?: Resolver;
}

/**
 * Hands a push to its push service and resolves with the status of the answer. Anyone can sign up
 * any address as their device, so it only connects to places on the internet, follows no redirects
 * and never reads what else is in the answer. Nothing it waits for is shared with the rest of the
 * server: the usual way to look up a name takes one of a few threads that everything needs, and
 * keeps it after the time limit, so names are asked for on a line of its own that ends with it.
 */
export async function deliver(
  subscription: PushSubscription,
  payload: string,
  options: RequestOptions,
  { limit = AbortSignal.timeout(LIMIT), mayConnect = isPublicAddress, resolver = new Resolver(PATIENCE) }: Rules = {},
): Promise<number> {
  const { endpoint, method, headers, body } = webpush.generateRequestDetails(subscription, payload, options);
  const refused = () => new Error("That is not an address on the internet");
  const host = hostOf(endpoint);
  if (isIP(host) && !mayConnect(host)) throw refused(); // There is no name to look up, so the check below never runs.

  // Connects to exactly what was checked, however often the name changes what it leads to.
  const lookupChecked: LookupFunction = async (name, how, done) => {
    // Many names have only one of the two kinds, and then the other question fails.
    const answers = await Promise.allSettled([resolver.resolve4(name), resolver.resolve6(name)]);
    const found = answers.flatMap((answer) => (answer.status === "fulfilled" ? answer.value : []));
    const allowed = found.filter(mayConnect).map((address) => ({ address, family: isIP(address) }));
    if (allowed.length === 0) done(found.length > 0 ? refused() : new Error(`There is no address for ${name}`), []);
    else if (how.all) done(null, allowed);
    else done(null, allowed[0].address, allowed[0].family);
  };

  return new Promise((resolve, reject) => {
    const sending = request(endpoint, { method, headers, agent: false, lookup: lookupChecked, signal: limit });
    sending.on("response", (answer) => {
      resolve(answer.statusCode!);
      answer.on("error", () => {});
      answer.destroy();
    });
    sending.on("error", reject);
    sending.on("close", () => {
      resolver.cancel();
      reject(new Error("The connection closed without an answer"));
    });
    sending.end(body);
  });
}
