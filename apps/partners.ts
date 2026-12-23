import { sites } from "./publication";
export const partners = [
  { origin: sites.venue, label: "Northbridge", access: "editor" },
] as const;
export type Partner = (typeof partners)[number];
export const primary = partners[0];
export function networkFor(partner: Partner) {
  if (!partners.includes(partner)) throw Error();
  return `${partner.origin}/${sites.network}`;
}
export function registered(origin: string) {
  return partners.some((p) => p.origin === origin);
}
