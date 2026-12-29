import { lookup } from "node:dns";
import { request } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import webpush, { type PushSubscription, type RequestOptions } from "web-push";
import { hostOf, isPublicAddress } from "./addresses";

/**
 * For all of it together: looking up the name, connecting, sending and the first line of the answer.
 * A host that stops a server often gives it ten seconds, and this has to fit in there.
 */
const LIMIT = 8_000;

/**
 * Hands a push to its push service and resolves with the status of the answer. Anyone can sign up
 * any address as their device, so it only connects to places on the internet, follows no redirects
 * and never reads what else is in the answer. Only tests have another rule for where it may connect.
 */
export async function deliver(
  subscription: PushSubscription,
  payload: string,
  options: RequestOptions,
  mayConnect: (address: string) => boolean = isPublicAddress,
): Promise<number> {
  const { endpoint, method, headers, body } = webpush.generateRequestDetails(subscription, payload, options);
  const refused = () => new Error("That is not an address on the internet");
  const host = hostOf(endpoint);
  if (isIP(host) && !mayConnect(host)) throw refused(); // There is no name to look up, so the check below never runs.

  // Connects to exactly what was checked, however often the name changes what it leads to.
  const lookupChecked: LookupFunction = (name, how, done) =>
    lookup(name, { ...how, all: true }, (error, found = []) => {
      const allowed = found.filter(({ address }) => mayConnect(address));
      if (error || allowed.length === 0) return done(error ?? refused(), []);
      if (how.all) done(null, allowed);
      else done(null, allowed[0].address, allowed[0].family);
    });

  return new Promise((resolve, reject) => {
    const sending = request(endpoint, { method, headers, agent: false, lookup: lookupChecked, signal: AbortSignal.timeout(LIMIT) });
    sending.on("response", (answer) => {
      resolve(answer.statusCode!);
      answer.on("error", () => {});
      answer.destroy();
    });
    sending.on("error", reject);
    sending.on("close", () => reject(new Error("The connection closed without an answer")));
    sending.end(body);
  });
}
