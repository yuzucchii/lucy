/** Cuts the bytes of server-sent events into lines, however the network cut them. */
export class LineReader {
  private readonly decoder = new TextDecoder();
  private begun = '';

  /**
   * Takes the next bytes.
   *
   * @param bytes They may end anywhere, also within a character.
   * @returns The lines that are whole now, without their line breaks.
   */
  read(bytes: Uint8Array): string[] {
    // A break of two characters that was cut between them gives an empty line more, which says nothing in a stream.
    const lines = (this.begun + this.decoder.decode(bytes, { stream: true })).split(/\r\n|\n|\r/);
    this.begun = lines.pop() ?? '';
    return lines;
  }

  /**
   * Ends the reading.
   *
   * @returns The last line, when the bytes ended without a line break; otherwise an empty one.
   */
  end(): string {
    const last = this.begun + this.decoder.decode();
    this.begun = '';
    return last;
  }
}

const DATA_FIELD = 'data:';

/**
 * Reads the field that carries something.
 *
 * @param line A line of server-sent events.
 * @returns Its data; nothing for comments, which only keep the connection alive, empty lines and other fields.
 */
export function eventData(line: string): string | undefined {
  return line.startsWith(DATA_FIELD) ? line.slice(DATA_FIELD.length).trim() || undefined : undefined;
}
