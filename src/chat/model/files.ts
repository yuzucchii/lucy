import { FILES_STATUS_MS } from '../../config';
import type { ReadFiles } from '../../files';
import type { ChatDependencies } from '../dependencies';
import type { Invocation } from '../invocation';
import { type Part, part, type ReadPart } from './part';

/** What there is to see and to read in files. */
export type FileContents = Pick<ReadFiles, 'pictures' | 'texts'>;

const NOTHING: FileContents = { pictures: [], texts: [] };

/**
 * Reads the files sent with a question and those of the message it replies to, if the person asking may have the bot
 * look at files. When that takes long, they are told that it is what takes the time.
 *
 * @param dependencies What reads the files, and who may have it done.
 * @param invocation The question.
 * @param read Reads a part that only helps.
 * @returns What the files hold.
 */
export async function questionFiles(
  { access, files }: Pick<ChatDependencies, 'access' | 'files'>,
  { asker, files: own = [], repliedFiles = [], onStatus, signal }: Invocation,
  read: ReadPart,
): Promise<Part<FileContents>> {
  const sent = [...own, ...repliedFiles];
  if (!sent.length) return part(NOTHING);
  if (!access.can(asker, 'files')) {
    return part(NOTHING, 'The question came with files. The asker may not have you look at files.');
  }
  const timer = setTimeout((): void => onStatus?.('reading the files'), FILES_STATUS_MS);
  const contents = await read(
    'the files sent with a question',
    async (): Promise<Part<FileContents>> => {
      const { pictures, texts, notes } = await files.read(sent, signal);
      return part({ pictures, texts }, ...notes);
    },
    part(NOTHING, 'The question came with files, but they could not be read.'),
  );
  clearTimeout(timer);
  return contents;
}
