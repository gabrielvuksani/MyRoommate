import { BlockList, isIP } from "node:net";

// Everything IANA keeps for private networks, this machine, documentation and other special uses.
const reserved = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24],
  ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) reserved.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) reserved.addSubnet(network, prefix, "ipv6");
// The only part of IPv6 that is handed out. IPv4 written as IPv6 is outside it.
const worldwide = new BlockList();
worldwide.addSubnet("2000::", 3, "ipv6");

/** Whether an IP address is somewhere on the internet, as opposed to this machine or a network it is in. */
export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) return !reserved.check(address, "ipv4");
  return isIP(address) === 6 && worldwide.check(address, "ipv6") && !reserved.check(address, "ipv6");
}

/** The host in a web address, without the brackets around IPv6. */
export const hostOf = (address: string): string => new URL(address).hostname.replace(/^\[|\]$/g, "");

/** For saying no early. What a name leads to can change, so that is checked when connecting. */
export function isPlainlyPrivate(address: string): boolean {
  const host = hostOf(address).replace(/\.$/, "");
  return isIP(host) ? !isPublicAddress(host) : !host.includes(".") || /\.(localhost|local|internal)$/.test(host);
}
