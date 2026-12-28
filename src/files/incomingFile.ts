/** A file somebody sent, as Discord describes it. Its name and its type are what the sender says it is. */
export interface IncomingFile {
  /** Its file name. */
  readonly name: string;
  /** Where it can be fetched for a while. */
  readonly url: string;
  /** Its size in bytes. */
  readonly size: number;
  /** Its media type, such as `image/png`. */
  readonly contentType?: string;
  /** How long it is to listen to, in seconds: only a voice message says so. */
  readonly seconds?: number;
  /** Its width in pixels, for a picture or a video. */
  readonly width?: number;
  /** Its height in pixels, for a picture or a video. */
  readonly height?: number;
}

/** What is read of an attachment, whether it came with a message or was given to a command. */
export interface AttachmentSource {
  /** Its file name. */
  readonly filename: string;
  /** Where it can be fetched. */
  readonly url: string;
  /** Its size in bytes. */
  readonly size: number;
  /** Its media type. */
  readonly contentType?: string;
  /** How long a voice message is, in seconds. */
  readonly durationSecs?: number;
  /** Its width in pixels. */
  readonly width?: number | null;
  /** Its height in pixels. */
  readonly height?: number | null;
}

/**
 * Describes the files of a message or a command.
 *
 * @param attachments The attachments, as Seyfert gives them: `message.attachments`, or the attachments a command was
 *   given in its options.
 * @returns The files, in the same order.
 */
export function incomingFiles(attachments: readonly AttachmentSource[]): IncomingFile[] {
  return attachments.map(
    ({ filename, url, size, contentType, durationSecs, width, height }: AttachmentSource): IncomingFile => ({
      name: filename,
      url,
      size,
      contentType,
      seconds: durationSecs,
      width: width ?? undefined,
      height: height ?? undefined,
    }),
  );
}
