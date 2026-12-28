import { BlockList, isIPv4 } from 'node:net';

/** The IPv4 ranges that are not on the public web, from IANA's registry of special addresses. */
const RESERVED_IPV4: readonly (readonly [string, number])[] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];
/**
 * The one IPv6 range public addresses are given out from. All others are left out with it, also those that carry an
 * IPv4 address in them, such as `::ffff:127.0.0.1`.
 */
const PUBLIC_IPV6: readonly [string, number] = ['2000::', 3];
/** What is reserved within that range: protocols such as Teredo, examples, and 6to4, which carries IPv4 addresses. */
const RESERVED_IPV6: readonly (readonly [string, number])[] = [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
];

const reserved = new BlockList();
for (const [net, prefix] of RESERVED_IPV4) reserved.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of RESERVED_IPV6) reserved.addSubnet(net, prefix, 'ipv6');
const publicIpv6 = new BlockList();
publicIpv6.addSubnet(...PUBLIC_IPV6, 'ipv6');

/** Last parts of names that belong to a machine, a private network, a test or another network than the web. */
const PRIVATE_ENDINGS: ReadonlySet<string> = new Set([
  'alt',
  'arpa',
  'corp',
  'example',
  'home',
  'internal',
  'intranet',
  'invalid',
  'lan',
  'local',
  'localdomain',
  'localhost',
  'mail',
  'onion',
  'private',
  'test',
]);

const LABEL = /^[a-z0-9_-]{1,63}$/;
/** The last part of a public name: letters, or the ASCII form of other scripts. */
const PUBLIC_ENDING = /^(?:[a-z]{2,63}|xn--[a-z0-9-]+)$/;
/**
 * Services in which every name leads to the IP address it holds, such as `10.0.0.1.nip.io`, also when that is written in
 * hexadecimal or as an IPv6 address. Nobody's own pages are there.
 */
const ADDRESS_SERVICES = /\.(?:nip|sslip)\.io$/;
/** An IPv4 address within a name: other such services lead `app.10.0.0.1.example.com` or `10-0-0-1.example.com` there. */
const IPV4_IN_NAME = /(?<![a-z0-9_])\d{1,3}([.-])\d{1,3}\1\d{1,3}\1\d{1,3}(?![a-z0-9_])/g;

/** Discord's file servers: what they hold was sent in a chat. */
const DISCORD_FILES = /(?:^|\.)discordapp\.(?:com|net)$/;
const DISCORD = /(?:^|\.)discord\.com$/;
/** Discord's pages for its members, and its API, whose addresses can hold a key. */
const DISCORD_INSIDE = /^\/(?:channels|api)(?:\/|$)/;

const isReservedIpv4 = (address: string): boolean => reserved.check(address, 'ipv4');

/** Whether a host, as the URL parser writes it, is on the public web as far as its name or number says. */
function isPublicHost(host: string): boolean {
  if (host.startsWith('[')) {
    const address = host.slice(1, -1);
    return publicIpv6.check(address, 'ipv6') && !reserved.check(address, 'ipv6');
  }
  if (isIPv4(host)) return !isReservedIpv4(host);
  // One dot at the end says that the name is complete, and changes nothing about where it leads.
  const name = host.replace(/\.$/, '');
  const labels = name.split('.');
  const ending = labels.at(-1) ?? '';
  if (labels.length < 2 || !labels.every((label: string): boolean => LABEL.test(label))) return false;
  if (!PUBLIC_ENDING.test(ending) || PRIVATE_ENDINGS.has(ending) || ADDRESS_SERVICES.test(name)) return false;
  const within = [...name.matchAll(IPV4_IN_NAME)].map(([found]: RegExpExecArray): string => found.replaceAll('-', '.'));
  return !within.some((address: string): boolean => isIPv4(address) && isReservedIpv4(address));
}

/** Whether an address leads to what was written or sent in a Discord server. */
function isInsideDiscord({ hostname, pathname }: URL): boolean {
  const host = hostname.replace(/\.$/, '');
  return DISCORD_FILES.test(host) || (DISCORD.test(host) && DISCORD_INSIDE.test(pathname));
}

/**
 * Reads the address of a page on the public web. The address is judged as it is written; where a name leads is not
 * looked up, because the page is fetched from the network of the gateway's provider and not from here.
 *
 * @param text The address, as the model wrote it.
 * @returns The address in its normal form, which is the one that was judged, or what to tell the model when it is none.
 */
export function readWebAddress(text: string): { url: URL } | { problem: string } {
  const url = URL.parse(text);
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) {
    return { problem: 'Not read: that is no web address. Give the whole address, beginning with https:// or http://.' };
  }
  if (url.username || url.password) {
    return { problem: 'Not read: the address holds a user name or a password. Give it without them.' };
  }
  if (!isPublicHost(url.hostname)) {
    return { problem: 'Not read: that address is not on the public web, and only public pages can be read.' };
  }
  if (isInsideDiscord(url)) {
    return { problem: 'Not read: that address leads into Discord, and what is in there does not go to the web.' };
  }
  return { url };
}
