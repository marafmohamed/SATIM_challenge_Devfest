/**
 * Saved Ask AI conversations, kept in the browser (localStorage) per signed-in account.
 * Nothing is sent to the server: the agent only receives the open chat's recent turns.
 */

const STORAGE_KEY = "satim.assistant.chats.v1";
const CHAT_LIMIT = 30;
const MESSAGES_PER_CHAT = 80;
const TITLE_LENGTH = 60;

export interface StoredChat<M> {
  id: string;
  title: string;
  updatedAt: number;
  messages: M[];
}

interface ChatText {
  role: string;
  text: string;
}

function storageKey(owner: string) {
  return `${STORAGE_KEY}:${owner.toLowerCase()}`;
}

export function newChatId() {
  return `chat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function loadChats<M>(owner: string): StoredChat<M>[] {
  try {
    const raw = window.localStorage.getItem(storageKey(owner));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (chat): chat is StoredChat<M> =>
        typeof chat?.id === "string" &&
        typeof chat?.title === "string" &&
        typeof chat?.updatedAt === "number" &&
        Array.isArray(chat?.messages)
    );
  } catch {
    return [];
  }
}

export function saveChats<M>(owner: string, chats: StoredChat<M>[]) {
  try {
    window.localStorage.setItem(storageKey(owner), JSON.stringify(chats));
  } catch {
    // Storage full or blocked: chats simply stay for this session.
  }
}

/** The first question names the chat, like any chat app. */
export function chatTitle(messages: ChatText[]) {
  const first = messages.find((msg) => msg.role === "user")?.text ?? messages[0]?.text ?? "";
  const line = first.replace(/\s+/g, " ").trim();
  return line.length > TITLE_LENGTH ? `${line.slice(0, TITLE_LENGTH - 1)}…` : line;
}

/** Puts the chat first (most recent), keeping the list and each chat bounded. */
export function upsertChat<M>(chats: StoredChat<M>[], chat: StoredChat<M>) {
  const next = { ...chat, messages: chat.messages.slice(-MESSAGES_PER_CHAT) };
  return [next, ...chats.filter((item) => item.id !== chat.id)].slice(0, CHAT_LIMIT);
}

/** Lowercase, accents removed: "évènement" matches "evenement". */
function fold(text: string) {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

export interface ChatMatch<M> {
  chat: StoredChat<M>;
  /** A short excerpt of the matching message, when the title itself does not match. */
  snippet?: string;
}

export function searchChats<M extends ChatText>(chats: StoredChat<M>[], query: string): ChatMatch<M>[] {
  const needle = fold(query.trim());
  if (!needle) return chats.map((chat) => ({ chat }));

  return chats.flatMap((chat) => {
    if (fold(chat.title).includes(needle)) return [{ chat }];
    for (const msg of chat.messages) {
      const text = msg.text.replace(/\s+/g, " ");
      const at = fold(text).indexOf(needle);
      if (at < 0) continue;
      const start = Math.max(0, at - 30);
      const end = Math.min(text.length, at + needle.length + 50);
      const snippet = `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
      return [{ chat, snippet }];
    }
    return [];
  });
}
