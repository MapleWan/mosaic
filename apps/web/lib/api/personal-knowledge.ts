import type {
  LinkCounts, PersonalLinks,
  PersonalQuery, PersonalRef, PersonalResults, PersonalType,
} from "@maple/shared";
import { api } from "./client";

const base = "/personal-knowledge";
export const LINKS_UPDATED = "mosaic:links-updated";
export const linksUpdated = () => window.dispatchEvent(new Event(LINKS_UPDATED));

// 不把当前摘录、地址或授权状态回传给后端。所有操作都按当前会话重新解析来源。
export const asRef = ({ type, id }: PersonalRef): PersonalRef => ({ type, id });

export function searchRecords(input: PersonalQuery, signal: AbortSignal) {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(input)) if (value) query.set(name, String(value));
  return api.get<PersonalResults>(base + "/records?" + query, { signal });
}

export function getLinks(source: PersonalRef, signal?: AbortSignal) {
  const query = new URLSearchParams({ type: source.type, id: source.id });
  return api.get<PersonalLinks>(base + "/links?" + query, { signal });
}

export function getLinkCounts(type: PersonalType, signal: AbortSignal) {
  return api.get<LinkCounts>(base + "/counts?type=" + type, { signal });
}

export function addLinks(source: PersonalRef, targets: PersonalRef[]) {
  return api.post<PersonalLinks>(base + "/links", { source: asRef(source), targets: targets.map(asRef) });
}

export function unlink(id: string) {
  return api.delete(base + "/links/" + encodeURIComponent(id));
}
