import en from "@/messages/en.json";
import zhCN from "@/messages/zh-CN.json";
import type { Locale } from "./config";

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

const messages = { en, "zh-CN": mergeMessages(en, zhCN) };

export function getMessagesForLocale(locale: Locale) {
  return messages[locale];
}
