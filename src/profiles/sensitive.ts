/**
 * Words that mark the subjects nothing is noted about: health, sexuality, religion, politics, finances and
 * credentials. A word list cannot catch every way of saying something, and knows English only; it backs up what
 * the model is told and the fixed set of categories. It errs towards noting less.
 */
const SUBJECTS: readonly RegExp[] = [
  // Health.
  /\b(health\w*|ill|illness\w*|sick\w*|disease\w*|diagnos\w*|therap\w*|depress\w*|anxiety|anxious|adhd|autis\w*|bipolar|cancer\w*|diabet\w*|asthma\w*|allerg\w*|migraine\w*|medic\w*|doctor'?s? (visit|appointment)|hospital\w*|surger\w*|pregnan\w*|disab\w*|mental\w*|hiv|covid|vaccin\w*|addict\w*|rehab)\b/i,
  // Sexuality.
  /\b(gay|lesbian|bisexual|pansexual|asexual|transgender|trans|non-?binary|queer|lgbt\w*|sex|sexual\w*|porn\w*|kink\w*)\b/i,
  // Religion.
  /\b(religio\w*|christian\w*|catholic\w*|protestant\w*|muslim\w*|islam\w*|jew|jews|jewish|judaism|hindu\w*|buddh\w*|sikh\w*|atheis\w*|agnostic\w*|church\w*|mosque\w*|synagogue\w*|temple\w*|god|pray\w*|bible|quran|ramadan)\b/i,
  // Politics.
  /\b(politic\w*|election\w*|vote[sdr]?|voting|democrats?|republicans?|liberal\w*|conservative\w*|socialis\w*|communis\w*|libertarian\w*|fascis\w*|activis\w*|protest\w*|trade union\w*)\b/i,
  // Finances.
  /\b(salar\w*|income\w*|wages?|debts?|loans?|mortgage\w*|bankrupt\w*|bank|banking|banks|credit (card|score)\w*|money|rent|paid|payday|pay(ing)? (rise|raise)|invest\w*|crypto\w*|savings|tax|taxes|broke|afford\w*)\b/i,
  // Credentials.
  /\b(password\w*|passcode\w*|passphrase\w*|api[ -]?keys?|tokens?|secrets?|credentials?|(ssh|private) keys?|pin (code|number)|2fa|recovery codes?)\b/i,
];

/**
 * Says whether a text touches a subject that must not be noted about anybody.
 *
 * @param text The text.
 * @returns Whether it does.
 */
export function isSensitive(text: string): boolean {
  return SUBJECTS.some((subject: RegExp): boolean => subject.test(text));
}
