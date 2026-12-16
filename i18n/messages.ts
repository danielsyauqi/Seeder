import en from "@/messages/en.json";
import zhCN from "@/messages/zh-CN.json";
import es from "@/messages/es.json";
import fr from "@/messages/fr.json";
import ar from "@/messages/ar.json";
import { locales, type Locale } from "./config";

type MessageTree = { [key: string]: string | MessageTree };

// Merge recursively so an incomplete namespace still inherits English keys.
// Only keys from the English source are accepted; dictionaries are bundled.
export function mergeMessages<T extends MessageTree>(base: T, translated: MessageTree): T {
  return Object.fromEntries(Object.entries(base).map(([key, value]) => {
    const override = translated[key];
    if (typeof value === "string") {
      return [key, typeof override === "string" && override.trim() ? override : value];
    }
    return [key, mergeMessages(value, typeof override === "object" ? override : {})];
  })) as T;
}

export const dictionaries = { en, "zh-CN": zhCN, es, fr, ar } satisfies Record<Locale, MessageTree>;
const messages = Object.fromEntries(
  locales.map((locale) => [locale, mergeMessages(en, dictionaries[locale])]),
) as Record<Locale, typeof en>;

export function getMessagesForLocale(locale: Locale) {
  return messages[locale];
}
