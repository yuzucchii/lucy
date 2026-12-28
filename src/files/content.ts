/** What a kind of picture begins with: bytes, and the place at which they stand. */
interface Signature {
  /** The media type of the pictures that begin so. */
  readonly mediaType: string;
  /** What stands where, each as one character per byte. */
  readonly marks: readonly (readonly [offset: number, mark: string])[];
}

/** The pictures that models take. */
const PICTURES: readonly Signature[] = [
  { mediaType: 'image/png', marks: [[0, '\x89PNG\r\n\x1a\n']] },
  { mediaType: 'image/jpeg', marks: [[0, '\xff\xd8\xff']] },
  { mediaType: 'image/gif', marks: [[0, 'GIF87a']] },
  { mediaType: 'image/gif', marks: [[0, 'GIF89a']] },
  {
    mediaType: 'image/webp',
    marks: [
      [0, 'RIFF'],
      [8, 'WEBP'],
    ],
  },
];

/** What an Ogg file begins with. Discord records voice messages in it. */
const OGG_MARK = 'OggS';

/** A PDF can begin with nothing but letters, and yet its text cannot be read from it. */
const PDF_MARK = '%PDF-';

/** The characters no text has. A log can hold a backspace, and the escape character that begins a colour. */
const NOT_IN_TEXT = /[\x00-\x07\x0e-\x1a\x1c-\x1f]/;

/** The text encodings a file can be in: those of UTF-16 are told by what the file begins with. */
const UTF_16_MARKS: readonly (readonly [encoding: string, mark: string])[] = [
  ['utf-16le', '\xff\xfe'],
  ['utf-16be', '\xfe\xff'],
];

/** Whether these bytes stand at a place. */
function has(head: Uint8Array, offset: number, mark: string): boolean {
  return Buffer.from(head.subarray(offset, offset + mark.length)).toString('latin1') === mark;
}

/**
 * Finds out from its first bytes whether a file is a picture.
 *
 * @param head The beginning of the file.
 * @returns Its media type, or nothing when it is none that a model can see.
 */
export function pictureType(head: Uint8Array): string | undefined {
  return PICTURES.find(({ marks }: Signature): boolean =>
    marks.every(([offset, mark]: readonly [number, string]): boolean => has(head, offset, mark)),
  )?.mediaType;
}

/**
 * Finds out from its first bytes whether a file is a recording as Discord makes it.
 *
 * @param head The beginning of the file.
 * @returns Whether it is.
 */
export function isRecording(head: Uint8Array): boolean {
  return has(head, 0, OGG_MARK);
}

/**
 * Finds out from its first bytes whether a file is text.
 *
 * @param head The beginning of the file. It may end within a character.
 * @returns The encoding of the text, or nothing when it is none, or in an encoding that cannot be told.
 */
export function textEncoding(head: Uint8Array): string | undefined {
  if (has(head, 0, PDF_MARK)) return undefined;
  const [encoding] = UTF_16_MARKS.find(([, mark]: readonly [string, string]): boolean => has(head, 0, mark)) ?? ['utf-8'];
  try {
    const text = new TextDecoder(encoding, { fatal: true }).decode(head, { stream: true });
    return NOT_IN_TEXT.test(text) ? undefined : encoding;
  } catch (error) {
    // This is how the decoder says that the bytes are no text.
    if (error instanceof TypeError) return undefined;
    throw error;
  }
}

/** What stands in the place of what was left out. */
const GAP = '\n\n[… the middle of this file was left out …]\n\n';

/**
 * Shortens a text to its beginning and its end.
 *
 * @param text The text.
 * @param max The most characters it may have, more than a few dozen.
 * @returns The text as it is when it is short enough; otherwise as much of its start as of its end, with a mark between.
 */
export function withoutMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  const half = Math.floor((max - GAP.length) / 2);
  // A character of two halves, such as an emoji, is left out when the cut goes through it.
  const start = text.slice(0, half).replace(/[\uD800-\uDBFF]$/, '');
  const end = text.slice(-half).replace(/^[\uDC00-\uDFFF]/, '');
  return `${start}${GAP}${end}`;
}
