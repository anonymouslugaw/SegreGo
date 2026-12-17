// Every crew UI string (PRD §9). Keys match the PRD table exactly.
export const strings = {
  "login.title": "Mag-login",
  "login.code": "Code ng truck",
  "login.pin": "PIN",
  "login.submit": "Pasok",
  "login.wrongPin": "Mali ang PIN",
  "login.offline": "Kailangan ng signal para mag-login",
  // Not in PRD §9 yet: screen-reader labels for the PIN keypad's icon keys (team decision, E2 P2)
  "login.clear": "Burahin lahat",
  "login.backspace": "Burahin",
  logout: "Mag-logout",
  "today.collected": "Nakolekta",
  "today.refused": "Hindi",
  "today.recheck": "RE-CHECK",
  "today.pending": "{n} naghihintay ipadala",
  "today.allSynced": "Lahat naipadala na",
  "today.thanks": "{n} salamat ngayong linggo",
  "today.bagRule": "Basa: {wet} · Tuyo: {dry}",
  "today.noRoute": "Walang ruta ngayon",
  "today.staleRoute": "I-download muna ang ruta habang may signal",
  "today.undo": "I-undo",
  "today.showMore": "Ipakita pa",
  "today.collectionDays": "Kolekta tuwing: {days}",
  // Not in PRD §9 yet: heading over recorded stops on the Today list (team decision, E3 P2)
  "today.done": "Tapos na",
  // ARCHITECTURE.md §4 (puroks.name is "shown as Purok {name}")
  "today.purok": "Purok {name}",
  "reason.title": "Bakit hindi nakolekta?",
  "reason.photo": "Kunan ng litrato",
  "reason.photoNote": "Litrato ng basura lang po",
  // Not in PRD §9 yet: shown when a photo can't be read or compressed (team decision, E7 P2)
  "reason.photoError": "Hindi nakuha ang litrato. Subukan ulit.",
  "reason.save": "I-save",
  "reason.cancel": "Kanselahin",
  "sync.now": "I-sync ngayon",
  "sync.receipt": "Naka-sync • {reason} • SMS naka-queue (isang beses lang)",
  "sync.error": "Hindi naipadala: {message}. Susubukan ulit.",
  "auth.relogin": "Mag-login ulit",
  // Not in PRD §9 yet: the {message} of sync.error, never the English detail (team decision, E5 P3)
  "sync.noSignal": "walang signal",
  "sync.serverProblem": "may problema sa server",
  // Not in PRD §9 yet: Sync log rows, the developer-detail fold and the back button (team decision, E6 P1)
  "sync.queued": "Naghihintay: {stop}",
  "sync.synced": "Naka-sync: {stop}",
  "sync.photo": "Na-upload ang litrato: {stop}",
  "sync.detail": "Detalye",
  back: "Bumalik",
  "colors.black": "itim",
  "colors.white": "puti",
  "colors.green": "berde",
} as const;

export type StringKey = keyof typeof strings;

// Pulls the {placeholder} names out of a string so t() can require exactly those.
type Placeholders<S extends string> = S extends `${string}{${infer P}}${infer Rest}`
  ? P | Placeholders<Rest>
  : never;

type Vars<K extends StringKey> = [Placeholders<(typeof strings)[K]>] extends [never]
  ? []
  : [vars: Record<Placeholders<(typeof strings)[K]>, string | number>];

export function t<K extends StringKey>(key: K, ...args: Vars<K>): string {
  const vars: Record<string, string | number> = args[0] ?? {};
  return strings[key].replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}
